/**
 * RFC-0052 §8's Chrome tier: the runner's Chrome over the DevTools protocol, with the DevTools
 * client `render_page` uses (`@cloudhal/mcp-server/render`'s `Cdp`) and the Chrome `render_page`
 * finds (`findChrome`: `CHROME_PATH`, else the usual install paths). No browser library.
 *
 * A `Tab` is one page at one direction and colour scheme: key presses as real input events,
 * the probe's functions (`call`), the browser's accessibility tree for one element (`ax`), and
 * PNG screenshots of a region (`shot`).
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { findChrome } from "../../packages/cli/src/render-chrome.ts";
import { Cdp } from "../../packages/mcp-server/src/render/cdp.ts";
import { CSP_LISTENER } from "../../packages/mcp-server/src/render/checks/scripts.ts";
import type { CdpSocket } from "../../packages/mcp-server/src/render/types.ts";
import { type KeyName, keyEvents } from "./keys.ts";
import { PROBE } from "./probe.ts";

export interface Browser {
  readonly cdp: Cdp;
  readonly contextId: string;
  close(): Promise<void>;
}

/** What Chrome's accessibility tree says about one element. */
export interface AxInfo {
  readonly ignored: boolean;
  readonly role: string;
  readonly name: string;
  readonly description: string;
  readonly properties: Readonly<Record<string, unknown>>;
}

export interface Clip {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Tab {
  /** Calls `window.__a11y.<fn>(...args)` in the page; arguments and result as JSON. */
  call<T>(fn: string, ...args: unknown[]): Promise<T>;
  /** Evaluates a script in the page, awaiting a promise; the result as JSON. */
  evaluate<T>(expression: string): Promise<T>;
  key(name: KeyName): Promise<void>;
  /** Types text into the focused field, as an input method commits it (`input` events). */
  type(text: string): Promise<void>;
  /** Two animation frames (or 120 ms), for what a key or a focus schedules. */
  settle(): Promise<void>;
  ax(handle: number): Promise<AxInfo | null>;
  shot(clip: Clip): Promise<Uint8Array>;
  close(): Promise<void>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Starts headless Chrome on a fresh profile and resolves its DevTools endpoint. */
function launch(
  executable: string,
  dir: string,
): { child: ChildProcess; endpoint: Promise<string> } {
  const child = spawn(
    executable,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${dir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--hide-scrollbars",
      "--mute-audio",
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  const endpoint = new Promise<string>((resolve, reject) => {
    let err = "";
    // A cold start on a busy runner can take most of a minute (#207).
    const timer = setTimeout(() => reject(new Error("Chrome did not start within 60 s")), 60_000);
    child.stderr?.on("data", (chunk: Buffer) => {
      err += chunk.toString();
      const at = err.indexOf("DevTools listening on ");
      const end = at < 0 ? -1 : err.indexOf("\n", at);
      if (end > at) {
        clearTimeout(timer);
        resolve(err.slice(at + "DevTools listening on ".length, end).trim());
      }
    });
    child.once("exit", () => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited: ${err.slice(-400)}`));
    });
  });
  return { child, endpoint };
}

/** Launches the runner's Chrome and opens one isolated browser context. */
export async function launchBrowser(): Promise<Browser> {
  const executable = findChrome();
  if (!executable) throw new Error("no Chrome found (set CHROME_PATH)");
  const dir = mkdtempSync(path.join(tmpdir(), "cloudhal-a11y-"));
  const { child, endpoint } = launch(executable, dir);
  const ws = new WebSocket(await endpoint);
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener("open", () => resolve(), { once: true });
    ws.addEventListener("error", () => reject(new Error("could not reach Chrome")), { once: true });
  });
  const socket: CdpSocket = {
    send: (m) => ws.send(m),
    onMessage: (l) => ws.addEventListener("message", (e) => l(String(e.data))),
    onClose: (l) => ws.addEventListener("close", () => l()),
    close: () => ws.close(),
  };
  const cdp = new Cdp(socket);
  const { browserContextId } = await cdp.send<{ browserContextId: string }>(
    "Target.createBrowserContext",
    { disposeOnDetach: true },
  );
  return {
    cdp,
    contextId: browserContextId,
    async close() {
      await cdp.send("Browser.close").catch(() => {});
      cdp.close();
      child.kill();
      await sleep(300);
      if (child.exitCode === null) child.kill("SIGKILL");
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    },
  };
}

export interface View {
  readonly scheme: "light" | "dark";
  readonly width?: number;
  readonly height?: number;
}

type Evaluated = {
  result?: { value?: unknown; objectId?: string };
  exceptionDetails?: { exception?: { description?: string }; text?: string };
};

/** Opens `url` in a new page of the browser's context, at a fixed size, scheme and reduced motion. */
export async function openTab(browser: Browser, url: string, view: View): Promise<Tab> {
  const { cdp } = browser;
  const { targetId } = await cdp.send<{ targetId: string }>("Target.createTarget", {
    url: "about:blank",
    browserContextId: browser.contextId,
  });
  const { sessionId } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", {
    targetId,
    flatten: true,
  });
  const s = <T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}) =>
    cdp.send<T>(method, params, sessionId);
  await s("Page.enable");
  await s("DOM.enable");
  await s("Accessibility.enable");
  // Focus events and :focus-visible need a page that believes it has focus (#249).
  await s("Emulation.setFocusEmulationEnabled", { enabled: true });
  await s("Page.bringToFront");
  await s("Emulation.setDeviceMetricsOverride", {
    width: view.width ?? 1024,
    height: view.height ?? 768,
    deviceScaleFactor: 1,
    mobile: false,
  });
  // Reduced motion: no autoplay or transition moves the page between a key and its check.
  await s("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value: view.scheme },
      { name: "prefers-reduced-motion", value: "reduce" },
    ],
  });
  await s("Page.addScriptToEvaluateOnNewDocument", { source: `${CSP_LISTENER}\n${PROBE}` });
  const loaded = cdp.waitFor("Page.loadEventFired", sessionId, 15_000);
  const nav = await s<{ errorText?: string }>("Page.navigate", { url });
  if (nav.errorText) throw new Error(`could not open ${url}: ${nav.errorText}`);
  await loaded;
  const evaluate = async (expression: string, byValue: boolean) => {
    const r = await s<Evaluated>("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: byValue,
    });
    if (r.exceptionDetails)
      throw new Error(
        r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? "script failed",
      );
    return r.result;
  };
  const tab: Tab = {
    async call<T>(fn: string, ...args: unknown[]) {
      const list = args.map((a) => JSON.stringify(a ?? null)).join(",");
      return (await evaluate(`window.__a11y.${fn}(${list})`, true))?.value as T;
    },
    async evaluate<T>(expression: string) {
      return (await evaluate(expression, true))?.value as T;
    },
    async key(name) {
      for (const event of keyEvents(name)) await s("Input.dispatchKeyEvent", event);
    },
    async type(text) {
      await s("Input.insertText", { text });
    },
    async settle() {
      await tab.call("frames");
    },
    async ax(handle) {
      const objectId = (await evaluate(`window.__a11y.element(${handle})`, false))?.objectId;
      if (!objectId) return null;
      type Ax = { value?: unknown };
      const tree = await s<{
        nodes?: {
          ignored?: boolean;
          role?: Ax;
          name?: Ax;
          description?: Ax;
          properties?: { name: string; value?: Ax }[];
        }[];
      }>("Accessibility.getPartialAXTree", { objectId, fetchRelatives: false });
      await s("Runtime.releaseObject", { objectId }).catch(() => {});
      const node = tree.nodes?.[0];
      if (!node) return null;
      return {
        ignored: node.ignored === true,
        role: String(node.role?.value ?? ""),
        name: String(node.name?.value ?? ""),
        description: String(node.description?.value ?? ""),
        properties: Object.fromEntries(
          (node.properties ?? []).map((p) => [p.name, p.value?.value]),
        ),
      };
    },
    async shot(clip) {
      const r = await s<{ data: string }>("Page.captureScreenshot", {
        format: "png",
        clip: { ...clip, scale: 1 },
        captureBeyondViewport: false,
      });
      return Buffer.from(r.data, "base64");
    },
    async close() {
      await cdp.send("Target.closeTarget", { targetId }).catch(() => {});
    },
  };
  return tab;
}

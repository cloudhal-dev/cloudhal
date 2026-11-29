/** RFC-0047 §6, #292: render_page through a Chrome of one's own (the self-host sidecar). */
import { describe, expect, it } from "vitest";
import {
  adminRender,
  browserSocketPath,
  type DevtoolsBinding,
  devtoolsRenderer,
} from "../src/browser-cdp.ts";

/** A DevTools browser socket that answers every command; records what it was sent. */
function fakeBrowser() {
  const sent: { method: string; params?: Record<string, unknown> }[] = [];
  const requests: { url: string; upgrade: string | null }[] = [];
  const listeners: Record<string, ((e: { data?: unknown }) => void)[]> = {};
  const ws = {
    accepted: false,
    accept() {
      this.accepted = true;
    },
    send(m: string) {
      const msg = JSON.parse(m) as { id: number; method: string; params?: Record<string, unknown> };
      sent.push({ method: msg.method, ...(msg.params ? { params: msg.params } : {}) });
      const result =
        msg.method === "Target.createBrowserContext" ? { browserContextId: "ctx1" } : {};
      queueMicrotask(() => {
        for (const l of listeners.message ?? [])
          l({ data: JSON.stringify({ id: msg.id, result }) });
      });
    },
    close() {
      for (const l of listeners.close ?? []) l({});
    },
    addEventListener(type: string, l: (e: { data?: unknown }) => void) {
      listeners[type] = [...(listeners[type] ?? []), l];
    },
  };
  const binding: DevtoolsBinding = {
    async fetch(url, init) {
      const upgrade = new Headers(init?.headers).get("upgrade");
      requests.push({ url, upgrade });
      if (url.endsWith("/json/version"))
        return Response.json({
          Browser: "HeadlessChrome/140",
          webSocketDebuggerUrl: "ws://localhost/devtools/browser/abc-123",
        });
      const res = new Response(null);
      Object.defineProperty(res, "webSocket", { value: ws });
      return res;
    },
  };
  return { binding, ws, sent, requests };
}

describe("the sidecar renderer", () => {
  it("opens one browser context per session over Host: localhost, and never closes the browser", async () => {
    const b = fakeBrowser();
    const session = await devtoolsRenderer(b.binding).session();
    expect(b.requests).toEqual([
      { url: "http://localhost/json/version", upgrade: null },
      { url: "http://localhost/devtools/browser/abc-123", upgrade: "websocket" },
    ]);
    expect(b.ws.accepted).toBe(true);
    expect(b.sent[0]).toEqual({
      method: "Target.createBrowserContext",
      params: { disposeOnDetach: true },
    });
    await session.close();
    expect(b.sent.map((s) => s.method)).toEqual([
      "Target.createBrowserContext",
      "Target.disposeBrowserContext",
    ]);
  });

  it("accepts only a browser target's socket path", () => {
    expect(
      browserSocketPath({ webSocketDebuggerUrl: "ws://0.0.0.0:9222/devtools/browser/x" }),
    ).toBe("/devtools/browser/x");
    expect(() => browserSocketPath({ webSocketDebuggerUrl: "ws://h/devtools/page/x" })).toThrow(
      /not a browser target/,
    );
    expect(() => browserSocketPath({})).toThrow(/no DevTools socket/);
  });

  it("is chosen when there is no Browser Rendering, with the render origin", () => {
    const b = fakeBrowser();
    const rendering = { fetch: b.binding.fetch };
    expect(adminRender({})).toEqual({});
    expect(adminRender({ BROWSER_CDP: b.binding, CLOUDHAL_RENDER: "off" })).toEqual({});
    expect(
      adminRender({ BROWSER_CDP: b.binding, CLOUDHAL_RENDER_ORIGIN: "http://cloudhal:8788" }).render
        ?.origin,
    ).toBe("http://cloudhal:8788");
    const both = adminRender({ BROWSER: rendering, BROWSER_CDP: b.binding });
    expect(both.render?.origin).toBeUndefined();
    expect(both.render?.renderer).toBeDefined();
  });
});

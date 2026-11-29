/**
 * `render_page` with a Chrome of one's own (RFC-0047 §6, #292): the self-host image's Chrome
 * sidecar, reached through the admin Worker's `BROWSER_CDP` service binding (an `ExternalServer`
 * to its DevTools port). Each session opens one DevTools socket to the running browser and one
 * browser context in it (`cdpSession`), and closes both; the browser itself is shared and never
 * closed. Chrome answers its DevTools HTTP only for `Host: localhost` or an address, so every
 * request names `localhost`; the binding delivers it to the sidecar whatever the URL says.
 */
import {
  type CdpSocket,
  cdpSession,
  type PageRenderer,
  RenderError,
} from "@cloudhal/mcp-server/render";
import type { RenderDeps } from "@cloudhal/mcp-server/tools";
import { type BrowserBinding, browserRenderingRenderer } from "./browser-render.ts";

/** A service binding to the browser's DevTools HTTP port. */
export interface DevtoolsBinding {
  fetch(input: string, init?: RequestInit): Promise<Response>;
}

const HOST = "http://localhost";

/** The path of the browser's own DevTools socket, from `/json/version`. */
export function browserSocketPath(version: unknown): string {
  const url = (version as { webSocketDebuggerUrl?: unknown } | null)?.webSocketDebuggerUrl;
  if (typeof url !== "string") throw new RenderError("the browser named no DevTools socket");
  const path = new URL(url).pathname;
  if (!path.startsWith("/devtools/browser/"))
    throw new RenderError("the browser's DevTools socket is not a browser target");
  return path;
}

/** A Workers WebSocket as a `CdpSocket` (DevTools sends text frames). */
export function devtoolsSocket(ws: WebSocket): CdpSocket {
  return {
    send: (m) => ws.send(m),
    onMessage: (l) =>
      ws.addEventListener("message", (e) => {
        if (typeof e.data === "string") l(e.data);
      }),
    onClose: (l) => ws.addEventListener("close", () => l()),
    close: () => {
      try {
        ws.close();
      } catch {
        // already closed
      }
    },
  };
}

export function devtoolsRenderer(binding: DevtoolsBinding): PageRenderer {
  return {
    async session() {
      const version = await binding
        .fetch(`${HOST}/json/version`, { signal: AbortSignal.timeout(10_000) })
        .catch((e: Error) => {
          throw new RenderError(`could not reach the browser: ${e.message}`);
        });
      if (version.status !== 200)
        throw new RenderError(`the browser answered ${version.status} for /json/version`);
      const path = browserSocketPath(await version.json());
      const upgraded = await binding.fetch(`${HOST}${path}`, { headers: { Upgrade: "websocket" } });
      const ws = (upgraded as Response & { webSocket?: WebSocket | null }).webSocket;
      if (!ws) throw new RenderError(`the browser did not open a socket (${upgraded.status})`);
      (ws as WebSocket & { accept(): void }).accept();
      return cdpSession(devtoolsSocket(ws));
    },
  };
}

/** The bindings `render_page` can use (RFC-0021 §4; RFC-0047 §6). */
export interface RenderEnv {
  /** Cloudflare Browser Rendering. */
  BROWSER?: BrowserBinding;
  /** A Chrome of one's own over its DevTools port (the self-host sidecar). */
  BROWSER_CDP?: DevtoolsBinding;
  /** Where that Chrome reaches the site (`http://cloudhal:8788`). */
  CLOUDHAL_RENDER_ORIGIN?: string;
  /** `off` keeps `render_page` unavailable whatever the bindings. */
  CLOUDHAL_RENDER?: string;
}

/** `render_page`'s deps for the admin Worker: Browser Rendering first, else the sidecar. */
export function adminRender(env: RenderEnv): { render?: RenderDeps } {
  if (env.CLOUDHAL_RENDER === "off") return {};
  if (env.BROWSER) return { render: { renderer: browserRenderingRenderer(env.BROWSER) } };
  if (env.BROWSER_CDP)
    return {
      render: {
        renderer: devtoolsRenderer(env.BROWSER_CDP),
        ...(env.CLOUDHAL_RENDER_ORIGIN ? { origin: env.CLOUDHAL_RENDER_ORIGIN } : {}),
      },
    };
  return {};
}

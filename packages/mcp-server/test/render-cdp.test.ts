/**
 * #249: `render_page`'s tab must not run as a background page. A tab behind another one (a
 * browser's own first page, a second render in the same browser) is hidden, and Chrome throttles
 * its frames: IntersectionObserver runs late or never (a Scrolly stayed on its first step) and the
 * render ran out of time. Each tab is focused and brought to the front before the page loads.
 */
import { describe, expect, it } from "vitest";
import { cdpSession } from "../src/render/cdp.ts";
import type { CdpSocket } from "../src/render/types.ts";

/** A DevTools socket that answers every command and fires the load event after a navigation. */
function fakeBrowser() {
  const sent: { method: string; params: Record<string, unknown>; sessionId?: string }[] = [];
  let listener: (m: string) => void = () => {};
  const answers: Record<string, unknown> = {
    "Target.createBrowserContext": { browserContextId: "ctx-1" },
    "Target.createTarget": { targetId: "target-1" },
    "Target.attachToTarget": { sessionId: "session-1" },
    "Page.navigate": { frameId: "frame-1" },
  };
  const socket: CdpSocket = {
    send(raw) {
      const m = JSON.parse(raw) as {
        id: number;
        method: string;
        params: Record<string, unknown>;
        sessionId?: string;
      };
      sent.push({
        method: m.method,
        params: m.params,
        ...(m.sessionId ? { sessionId: m.sessionId } : {}),
      });
      queueMicrotask(() => {
        listener(JSON.stringify({ id: m.id, result: answers[m.method] ?? {} }));
        if (m.method === "Page.navigate")
          listener(
            JSON.stringify({ method: "Page.loadEventFired", sessionId: m.sessionId, params: {} }),
          );
      });
    },
    onMessage: (l) => {
      listener = l;
    },
    onClose: () => {},
    close: () => {},
  };
  return { socket, sent };
}

describe("render_page's tab (#249)", () => {
  it("is focused and in front before the page loads, at every width", async () => {
    for (const width of [1440, 390]) {
      const { socket, sent } = fakeBrowser();
      const session = await cdpSession(socket);
      await session.open("https://site.example/story", { width, height: 900 });
      const methods = sent.map((m) => m.method);
      const focus = sent.find((m) => m.method === "Emulation.setFocusEmulationEnabled");
      expect(focus).toEqual({
        method: "Emulation.setFocusEmulationEnabled",
        params: { enabled: true },
        sessionId: "session-1",
      });
      expect(sent.find((m) => m.method === "Page.bringToFront")?.sessionId).toBe("session-1");
      const navigate = methods.indexOf("Page.navigate");
      expect(methods.indexOf("Emulation.setFocusEmulationEnabled")).toBeLessThan(navigate);
      expect(methods.indexOf("Page.bringToFront")).toBeLessThan(navigate);
      expect(methods.indexOf("Page.enable")).toBeLessThan(methods.indexOf("Page.bringToFront"));
    }
  });
});

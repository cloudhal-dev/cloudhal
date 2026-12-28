/**
 * RFC-0058 phase 0's swarm errors (#698, `bench/live/swarm-errors.ts`): what an agent call's
 * status counts as, what a report keeps of each error, and how `problems()` (`bench/live/
 * driver.ts`) judges them. The real runs are `.github/workflows/live-spike.yml`'s.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { problems } from "../bench/live/driver.ts";
import {
  CallErrors,
  classifyStatus,
  describeError,
  MAX_ERROR_MESSAGES,
  MAX_MESSAGE_CHARS,
} from "../bench/live/swarm-errors.ts";
import { SocketWatch } from "../bench/live/swarm-sockets.ts";

const row = (extra: Record<string, unknown>) => ({
  agents: 500,
  converged: "10/10",
  slowDowns: 0,
  errors: 0,
  errorStatuses: {},
  ...extra,
});

describe("an agent call's status", () => {
  it("is ok for 2xx, a slow-down for 429 and an error for anything else", () => {
    expect(classifyStatus(200)).toBe("ok");
    expect(classifyStatus(429)).toBe("slowDown");
    for (const status of [400, 404, 409, 500, 502, 503])
      expect(classifyStatus(status)).toBe("error");
  });
});

describe("CallErrors", () => {
  it("keeps a histogram by status, with `thrown` for a fetch that threw", () => {
    const e = new CallErrors();
    e.status(500, "Error: boom\n    at SpikeRoom.fetch");
    e.status(500, "Error: boom\n    at SpikeRoom.fetch");
    e.status(503, "Service Unavailable");
    e.thrown(new TypeError("fetch failed"));
    expect(e.report()).toEqual({
      errors: 4,
      errorStatuses: { 500: 2, 503: 1, thrown: 1 },
      errorMessages: [
        "500: Error: boom at SpikeRoom.fetch",
        "503: Service Unavailable",
        "TypeError: fetch failed",
      ],
    });
  });

  it("reports no messages when nothing failed", () => {
    expect(new CallErrors().report()).toEqual({ errors: 0, errorStatuses: {} });
  });

  it("keeps a few distinct messages, each cut short", () => {
    const e = new CallErrors();
    for (let i = 0; i < 20; i++) e.status(500, `Error ${i}: ${"x".repeat(1_000)}`);
    const { errors, errorMessages = [] } = e.report();
    expect(errors).toBe(20);
    expect(errorMessages).toHaveLength(MAX_ERROR_MESSAGES);
    for (const m of errorMessages) expect(m.length).toBeLessThanOrEqual(MAX_MESSAGE_CHARS);
    expect(errorMessages[0]?.startsWith("500: Error 0: x")).toBe(true);
  });

  it("names a thrown fetch's socket cause", () => {
    const socket = Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" });
    const failed = new TypeError("fetch failed", { cause: socket });
    expect(describeError(failed)).toBe(
      "TypeError: fetch failed <- Error UND_ERR_SOCKET: other side closed",
    );
    expect(describeError("plain")).toBe("plain");
  });
});

describe("problems() on a swarm's errors", () => {
  it("passes a swarm whose only non-2xx answers were slow-downs", () => {
    expect(problems({ swarm500: row({ slowDowns: 40 }) })).toEqual([]);
  });

  it("fails a swarm with a 500 and names the histogram", () => {
    const failed = problems({
      swarm500: row({ errors: 15, errorStatuses: { 500: 12, thrown: 3 } }),
    });
    expect(failed).toEqual(["swarm500: 15 errors (500 ×12, thrown ×3)"]);
  });

  it("fails a swarm with a 503 or a thrown fetch: the probe has no overload answer by design", () => {
    expect(problems({ swarm200: row({ errors: 1, errorStatuses: { 503: 1 } }) })).toEqual([
      "swarm200: 1 errors (503 ×1)",
    ]);
    expect(problems({ swarm50: row({ errors: 2, errorStatuses: { thrown: 2 } }) })).toEqual([
      "swarm50: 2 errors (thrown ×2)",
    ]);
  });

  it("still fails a report from before the histogram", () => {
    expect(problems({ swarm500: { agents: 500, converged: "10/10", errors: 15 } })).toEqual([
      "swarm500: 15 errors",
    ]);
  });
});

describe("SocketWatch (#870)", () => {
  it("tells a failure on a reused socket from one on a fresh socket and one never sent", async () => {
    // Answers `/ok`, and closes the socket under any other call.
    const server = createServer((req, res) => {
      if (req.url === "/ok") res.end("ok");
      else req.socket.destroy();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const call = (path: string) => fetch(`${url}${path}`, { method: "POST" }).then((r) => r.text());
    try {
      const quiet = new SocketWatch(() => true);
      await call("/ok");
      expect(quiet.stop()).toBeUndefined();

      // The first call takes the socket `/ok` left open, the second needs a new one.
      const watch = new SocketWatch((path) => path === "/agent");
      await expect(call("/agent")).rejects.toThrow("fetch failed");
      await expect(call("/agent")).rejects.toThrow("fetch failed");
      await expect(call("/other")).rejects.toThrow("fetch failed");
      server.close();
      await expect(call("/agent")).rejects.toThrow("fetch failed");
      const failed = watch.stop();
      expect(failed).toMatchObject({ unsent: 1, fresh: 1, reused: 1 });
      expect(failed?.sinceLastAnswerMs?.min).toBeGreaterThanOrEqual(0);
    } finally {
      server.close();
    }
  });
});

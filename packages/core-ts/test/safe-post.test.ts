/**
 * RFC-0057 invariant 4: a form delivery is one checked POST that never follows a redirect.
 */
import { describe, expect, it } from "vitest";
import { type FetchTransport, safePost, type TransportRequest } from "../src/media/index.ts";

function transport(addresses: string[], status = 200) {
  const calls: { url: string; init: TransportRequest }[] = [];
  const t: FetchTransport = {
    name: "test",
    pins: true,
    resolve: async () => addresses,
    request: async (url, init) => {
      calls.push({ url: url.toString(), init });
      return {
        status,
        headers: new Headers({ location: "https://elsewhere.example.net/" }),
        body: null,
      };
    },
  };
  return { t, calls };
}

const base = {
  headers: { "content-type": "application/json" },
  body: "{}",
  signal: AbortSignal.timeout(1000),
};

describe("safePost", () => {
  it("posts the body once to the vetted address and returns a redirect as it is", async () => {
    const { t, calls } = transport(["93.184.216.34"], 302);
    const res = await safePost("https://hooks.example.com/in", { ...base, transport: t });
    expect(res.status).toBe(302);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.init).toMatchObject({ method: "POST", body: "{}", address: "93.184.216.34" });
  });

  it("refuses private addresses, IP literals, http and the deployment's own hosts", async () => {
    const priv = transport(["10.0.0.1"]);
    await expect(
      safePost("https://hooks.example.com/in", { ...base, transport: priv.t }),
    ).rejects.toThrow("private or reserved");
    const pub = transport(["93.184.216.34"]);
    for (const url of [
      "https://127.0.0.1/x",
      "http://hooks.example.com/x",
      "https://site.example.com/x",
    ])
      await expect(
        safePost(url, { ...base, transport: pub.t, blockedHosts: ["site.example.com"] }),
      ).rejects.toThrow();
    expect(pub.calls).toHaveLength(0);
    expect(priv.calls).toHaveLength(0);
  });
});

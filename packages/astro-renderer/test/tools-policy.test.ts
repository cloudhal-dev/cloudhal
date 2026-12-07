/**
 * RFC-0056 §5 (phase A): every visitor HTML response says `Permissions-Policy: tools=()`, added to
 * a policy already there rather than sent as a second header; non-HTML answers are left alone.
 * Phase B: a published page of a site with `agents.webmcp` on says `tools=(self)`.
 */
import { describe, expect, it } from "vitest";
import {
  addToolsPolicy,
  TOOLS_HEADER,
  TOOLS_POLICY,
  TOOLS_SELF_POLICY,
  withToolsPolicy,
} from "../src/csp.ts";
import { parseWebmcpVar, webmcpOn, webmcpVar } from "../src/webmcp.ts";

describe("withToolsPolicy", () => {
  it("is tools=() alone when there is no policy", () => {
    expect(TOOLS_POLICY).toBe("tools=()");
    expect(withToolsPolicy(null)).toBe("tools=()");
    expect(withToolsPolicy(undefined)).toBe("tools=()");
    expect(withToolsPolicy("  ")).toBe("tools=()");
  });

  it("joins a policy already there, once", () => {
    expect(withToolsPolicy("camera=(), geolocation=(self)")).toBe(
      "camera=(), geolocation=(self), tools=()",
    );
    expect(withToolsPolicy(withToolsPolicy("camera=()"))).toBe("camera=(), tools=()");
  });

  it("keeps a tools directive the policy already names", () => {
    expect(withToolsPolicy("tools=(self)")).toBe("tools=(self)");
    expect(withToolsPolicy("camera=(), Tools=(self)")).toBe("camera=(), Tools=(self)");
    // a feature whose name only starts with "tools" is another feature
    expect(withToolsPolicy("toolsx=()")).toBe("toolsx=(), tools=()");
  });
});

describe("addToolsPolicy", () => {
  it("sets the header on HTML only, as one header", () => {
    const html = new Headers({
      "content-type": "text/html; charset=utf-8",
      "permissions-policy": "camera=()",
    });
    addToolsPolicy(html);
    expect(html.get("permissions-policy")).toBe("camera=(), tools=()");
    const json = new Headers({ "content-type": "application/json" });
    addToolsPolicy(json);
    expect(json.has("permissions-policy")).toBe(false);
  });
});

describe("tools=(self) (RFC-0056 §3, §5)", () => {
  const html = (extra: Record<string, string>) =>
    new Headers({ "content-type": "text/html; charset=utf-8", ...extra });

  it("goes on a published page the view marked, and the mark never leaves", () => {
    const h = html({ [TOOLS_HEADER]: "self", "x-cloudhal-mode": "published" });
    addToolsPolicy(h);
    expect(h.get("permissions-policy")).toBe(TOOLS_SELF_POLICY);
    expect(h.has(TOOLS_HEADER)).toBe(false);
  });

  it("never on a preview, an unpublished page or an unmarked one", () => {
    for (const extra of [
      { [TOOLS_HEADER]: "self", "x-cloudhal-mode": "preview" },
      { [TOOLS_HEADER]: "self", "x-cloudhal-mode": "unpublished" },
      { [TOOLS_HEADER]: "self" },
      { "x-cloudhal-mode": "published" },
    ]) {
      const h = html(extra);
      addToolsPolicy(h);
      expect(h.get("permissions-policy"), JSON.stringify(extra)).toBe(TOOLS_POLICY);
      expect(h.has(TOOLS_HEADER)).toBe(false);
    }
    const json = new Headers({ "content-type": "application/json", [TOOLS_HEADER]: "self" });
    addToolsPolicy(json);
    expect(json.has(TOOLS_HEADER)).toBe(false);
    expect(json.has("permissions-policy")).toBe(false);
  });

  it("the site's setting decides, else the deployment's; previews never", () => {
    const on = { agents: { webmcp: true } };
    const off = { agents: { webmcp: false } };
    expect(webmcpOn(on, { fallback: false, preview: false })).toBe(true);
    expect(webmcpOn(off, { fallback: true, preview: false })).toBe(false);
    expect(webmcpOn({}, { fallback: true, preview: false })).toBe(true);
    expect(webmcpOn({}, { fallback: false, preview: false })).toBe(false);
    expect(webmcpOn(on, { fallback: true, preview: true })).toBe(false);
    expect([parseWebmcpVar("on"), parseWebmcpVar(" on "), parseWebmcpVar("off")]).toEqual([
      true,
      true,
      false,
    ]);
    expect([parseWebmcpVar(undefined), parseWebmcpVar("true")]).toEqual([false, false]);
    expect([webmcpVar(true), webmcpVar(false), webmcpVar(undefined)]).toEqual([
      "on",
      "off",
      undefined,
    ]);
  });
});

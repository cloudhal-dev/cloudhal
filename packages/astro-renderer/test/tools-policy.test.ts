/**
 * RFC-0056 §5 (phase A): every visitor HTML response says `Permissions-Policy: tools=()`, added to
 * a policy already there rather than sent as a second header; non-HTML answers are left alone.
 */
import { describe, expect, it } from "vitest";
import { addToolsPolicy, TOOLS_POLICY, withToolsPolicy } from "../src/csp.ts";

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

/** #813: Studio's security headers, one definition for the admin Worker and `cloudhal studio`. */
import { describe, expect, it } from "vitest";
import { STUDIO_SECURITY_HEADERS, setStudioHeaders } from "../src/studio-headers.ts";

describe("setStudioHeaders", () => {
  it("sends every header over https and merges the Permissions-Policy already there", () => {
    const headers = new Headers({ "permissions-policy": "camera=(), tools=(self)" });
    setStudioHeaders(headers, { https: true });
    for (const [name, value] of Object.entries(STUDIO_SECURITY_HEADERS))
      if (name !== "permissions-policy") expect(headers.get(name), name).toBe(value);
    expect(headers.get("permissions-policy")).toBe("camera=(), tools=()");
  });

  it("leaves HSTS out over plain http", () => {
    const headers = new Headers();
    setStudioHeaders(headers, { https: false });
    expect(headers.get("strict-transport-security")).toBeNull();
    expect(headers.get("x-frame-options")).toBe("DENY");
    expect(headers.get("permissions-policy")).toBe("tools=()");
  });
});

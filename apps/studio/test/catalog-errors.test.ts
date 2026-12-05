/**
 * RFC-0051 phase D2: the catalog refusals a Studio write can meet (`unknown_component`, 422, and
 * `catalog_unsupported`, 409) are worded in the Studio language, not shown as the API's English.
 */
import { describe, expect, it } from "vitest";
import { en } from "../src/i18n/en.ts";
import { ApiRequestError } from "../src/lib/api/http.ts";
import { apiErrorText, isWordedCode } from "../src/lib/api-errors.ts";

const t = ((key: string) => key) as Parameters<typeof apiErrorText>[0];

describe("catalog refusals in Studio", () => {
  it("words both codes from the catalog", () => {
    for (const code of ["unknown_component", "catalog_unsupported"] as const) {
      expect(en.errors.api[code]).toBeTruthy();
      expect(isWordedCode(code)).toBe(true);
      const error = new ApiRequestError(code === "unknown_component" ? 422 : 409, {
        error: code,
        message: '"pricing-table" is not a block type this site knows',
        details: { issues: [{ path: "/sections/1/type", alternatives: ["faq"] }] },
      });
      expect(apiErrorText(t, error)).toBe(`errors.api.${code}`);
    }
  });
});

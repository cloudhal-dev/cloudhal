/**
 * RFC-0059 3a-C (#767): the sweep's writer guard is a retryable 409 with `details.code`
 * `gc_in_progress`, whether the store mapped it (`GcInProgressError`) or the raw NOT NULL failure
 * reached the handler (an import); any other NOT NULL failure stays a 500.
 */
import { GcInProgressError } from "@cloudhal/core-ts";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { errorHandler } from "../src/errors.ts";

function app(error: () => Error) {
  return new Hono()
    .post("/api/sites/:siteId/x", () => {
      throw error();
    })
    .onError(errorHandler);
}

const post = (a: Hono) => a.request("/api/sites/site_abcdef/x", { method: "POST" });

describe("gc_in_progress over REST", () => {
  it("maps the store's error and the raw guard failure to 409 gc_in_progress", async () => {
    const raw = new Error(
      "D1_ERROR: NOT NULL constraint failed: gc_objects.state: SQLITE_CONSTRAINT",
    );
    for (const error of [() => new GcInProgressError("site_abcdef"), () => raw]) {
      const r = await post(app(error));
      expect(r.status).toBe(409);
      const body = (await r.json()) as { error: string; details: { code: string; id: string } };
      expect(body.error).toBe("conflict");
      expect(body.details).toMatchObject({ code: "gc_in_progress", id: "site_abcdef" });
    }
  });

  it("leaves other NOT NULL failures alone", async () => {
    const r = await post(app(() => new Error("NOT NULL constraint failed: nodes.body")));
    expect(r.status).toBe(500);
  });
});

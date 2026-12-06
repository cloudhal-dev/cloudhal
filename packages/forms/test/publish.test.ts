/** RFC-0057 §6: a Form goes live only where its posts can go. */
import type { FormRef } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { type FormDestination, formsPublishProblem } from "../src/index.ts";

const form = (componentId: string): FormRef =>
  ({ nodeId: "page_contact0001", surfaceId: "sec_contact0001", componentId }) as FormRef;

const hook = (forms: FormDestination["forms"]): FormDestination => ({
  id: "dst_0123456789AB",
  provider: "webhook",
  label: "Automation",
  forms,
  url: "https://hooks.example.net/forms",
});

describe("formsPublishProblem", () => {
  it("refuses while the site's forms are off", () => {
    expect(
      formsPublishProblem({ enabled: false, destinations: [hook("all")] }, [form("f")]),
    ).toEqual({ code: "forms_off", forms: [form("f")] });
  });

  it("names the Forms no destination sends anywhere", () => {
    const settings = { enabled: true, destinations: [hook([form("f")])] };
    expect(formsPublishProblem(settings, [form("f")])).toBeUndefined();
    expect(formsPublishProblem(settings, [form("f"), form("g")])).toEqual({
      code: "forms_no_destination",
      forms: [form("g")],
    });
    expect(formsPublishProblem({ enabled: true, destinations: [] }, [form("f")])?.code).toBe(
      "forms_no_destination",
    );
  });

  it("asks nothing of a publish without Forms", () => {
    expect(formsPublishProblem({ enabled: false, destinations: [] }, [])).toBeUndefined();
  });
});

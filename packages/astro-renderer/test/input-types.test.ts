/**
 * RFC-0053 §1: field kinds are a closed set. Every primitive is drawn from its catalog example and
 * once more per value of each of its enum props and with each boolean prop on; the form controls it
 * emits (`input` types, `textarea`, `select`) must equal this golden list. No renderer may ever emit
 * a password, file or hidden input (or a one-time-code or card-number field): a new type is a
 * reviewed change to this file.
 */
import type { PropSchema } from "@cloudhal/core-ts/blocks";
import { SPECS } from "@cloudhal/core-ts/surfaces";
import { describe, expect, it } from "vitest";
import { primitiveHtml } from "../src/surfaces/primitives/index.ts";
import { GALLERY_MEDIA } from "./gallery/primitive-gallery.ts";

const GOLDEN: Readonly<Record<string, readonly string[]>> = {
  Checkbox: ["input:checkbox"],
  CheckboxGroup: ["input:checkbox"],
  DateField: ["input:date"],
  // RFC-0053 §3: the trap field (`website`), out of sight; the ref rides on the send button.
  Form: ["input:checkbox", "input:text"],
  NumberField: ["input:number"],
  RadioGroup: ["input:radio"],
  Select: ["select"],
  Slider: ["input:range"],
  Switch: ["input:checkbox"],
  TextArea: ["textarea"],
  TextField: ["input:email", "input:tel", "input:text", "input:url"],
  Toggle: ["input:radio"],
};
const NEVER = ["password", "file", "hidden"];

/** The example's props, then one change per enum value and per boolean prop. */
function variants(props: Readonly<Record<string, unknown>>, schema: Record<string, PropSchema>) {
  const out: Record<string, unknown>[] = [{ ...props }];
  for (const [k, s] of Object.entries(schema)) {
    if (s.type === "string" && s.enum) for (const v of s.enum) out.push({ ...props, [k]: v });
    if (s.type === "boolean") out.push({ ...props, [k]: true });
  }
  return out;
}

/** The form controls in some markup: `input:<type>`, `textarea`, `select`. */
function controls(html: string): string[] {
  const found = new Set<string>();
  for (const m of html.matchAll(/<(input|textarea|select)\b[^>]{0,2000}>/g)) {
    const tag = m[1] ?? "";
    found.add(tag === "input" ? `input:${/\stype="([^"]*)"/.exec(m[0])?.[1] ?? "text"}` : tag);
  }
  return [...found].sort();
}

describe("the input types each renderer can emit (RFC-0053 §1)", () => {
  const emitted: Record<string, string[]> = {};
  for (const s of SPECS) {
    const schema = (s.props.properties ?? {}) as Record<string, PropSchema>;
    const all = new Set<string>();
    for (const props of variants(s.example.props, schema))
      for (const c of controls(
        primitiveHtml(
          { id: "x", component: s.name, props, children: [] },
          "ch-sec_types0001",
          GALLERY_MEDIA,
        ),
      ))
        all.add(c);
    if (all.size) emitted[s.name] = [...all].sort();
  }

  it("equal the golden list", () => {
    expect(emitted).toEqual(GOLDEN);
  });

  it("never include a password, file or hidden input", () => {
    for (const types of Object.values(emitted))
      for (const t of types) expect(NEVER.map((n) => `input:${n}`)).not.toContain(t);
  });
});

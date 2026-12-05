/** How the catalog prompt writes a component's props (RFC-0020 §2). Pure, Worker-safe. */
import { propDeprecation } from "../../block-meta.ts";
import { BLOCK_LIMITS, type PropSchema } from "../../blocks.ts";
import type { CatalogEntry } from "../catalog/index.ts";

/** Props that are not deprecated (RFC-0051 §1): agents never see a deprecated one as an option. */
export const liveProps = (props: Readonly<Record<string, PropSchema>>) =>
  Object.entries(props).filter(([, v]) => !propDeprecation(v));

/** `Name.prop → replacement` for every deprecated prop of an entry, nested ones too. */
export function deprecatedProps(e: CatalogEntry): string[] {
  const out: string[] = [];
  const walk = (props: Readonly<Record<string, PropSchema>>, at: string) => {
    for (const [k, v] of Object.entries(props)) {
      const d = propDeprecation(v);
      if (d) out.push(`${at}.${k}${d.replacement ? ` → ${d.replacement}` : ""}`);
      else if (v.type === "object") walk(v.properties, `${at}.${k}`);
      else if (v.type === "array" && v.items.type === "object")
        walk(v.items.properties, `${at}.${k}[]`);
    }
  };
  walk(e.schema.properties, e.name);
  return out;
}

export function describeProp(name: string, s: PropSchema, required: boolean): string {
  const req = required ? " (required)" : "";
  switch (s.type) {
    case "string": {
      const parts = s.enum ? s.enum.join("|") : s.format ? `${s.format}` : "text";
      const max = s.maxLength ? `, ≤${s.maxLength}` : "";
      return `${name}: ${parts}${s.enum ? "" : max}${req}`;
    }
    case "integer":
    case "number": {
      const range =
        s.minimum !== undefined || s.maximum !== undefined
          ? ` ${s.minimum ?? ""}..${s.maximum ?? ""}`
          : "";
      return `${name}: ${s.type}${range}${req}`;
    }
    case "boolean":
      return `${name}: true|false${req}`;
    case "array": {
      const item =
        s.items.type === "object"
          ? `{ ${liveProps(s.items.properties)
              .map(([k, v]) =>
                describeProp(
                  k,
                  v,
                  (s.items as { required?: readonly string[] }).required?.includes(k) ?? false,
                ),
              )
              .join("; ")} }`
          : describeProp("item", s.items, false).replace(/^item: /, "");
      return `${name}: list of ${item}, ≤${s.maxItems ?? BLOCK_LIMITS.arrayItems}${req}`;
    }
    case "object":
      return `${name}: { ${liveProps(s.properties)
        .map(([k, v]) => describeProp(k, v, s.required?.includes(k) ?? false))
        .join("; ")} }${req}`;
  }
}

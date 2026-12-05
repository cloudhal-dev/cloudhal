/**
 * RFC-0054 §1 and invariant 1: every primitive has an intent, docs and a described, exemplified
 * props schema, because the prompt tiers, `get_catalog`, `docs/catalog` and the skill's
 * `components.md` are all generated from them.
 */
import { describe, expect, it } from "vitest";
import { localized } from "../src/blocks.ts";
import {
  CATALOG_DOCS_DIR,
  COMPONENTS_MD,
  catalogDocFiles,
  JOBS,
  NEED_MAX,
  type PrimitiveSpec,
  SPECS,
  TOPIC_IDS,
} from "../src/surfaces.ts";

/** What a spec is missing for its docs, as readable lines. */
function gaps(s: PrimitiveSpec): string[] {
  const out: string[] = [];
  const i = s.intent;
  if (!i) out.push("intent");
  else {
    if (!JOBS.includes(i.job)) out.push(`intent.job ${i.job}`);
    if (i.needs.length < 1 || i.needs.length > 3) out.push("intent.needs: 1–3");
    if ((i.needs[0]?.length ?? 0) > NEED_MAX) out.push(`intent.needs[0] > ${NEED_MAX}`);
    if (i.needs.some((n) => !n.trim())) out.push("intent.needs: empty");
    if (i.cues?.some((c) => c !== c.toLowerCase())) out.push("intent.cues: lowercase");
  }
  const d = s.docs;
  if (!d) out.push("docs");
  else {
    for (const k of ["summary", "a11y", "noJs"] as const) if (!d[k]?.trim()) out.push(`docs.${k}`);
    for (const t of d.topics ?? []) if (!TOPIC_IDS.includes(t)) out.push(`docs.topics ${t}`);
  }
  for (const [k, v] of Object.entries(s.props.properties))
    if (!localized(v.description, "en").trim()) out.push(`props.${k}.description`);
  if (!s.example?.props) out.push("example");
  return out;
}

describe("catalog docs (RFC-0054 §1)", () => {
  it("every primitive has an intent, docs, described props and an example", () => {
    const missing = SPECS.map((s) => [s.name, gaps(s)] as const).filter(([, g]) => g.length);
    expect(Object.fromEntries(missing)).toEqual({});
  });

  it("the core tier holds the layout and content entries", () => {
    const core = SPECS.filter((s) => s.docs?.tier === "core").map((s) => s.category);
    expect(new Set(core)).toEqual(new Set(["layout", "content"]));
  });

  it("aliases and suggestions never name a primitive", () => {
    const names = new Set(SPECS.map((s) => s.name.toLowerCase()));
    const other = SPECS.flatMap((s) => [
      ...(s.intent?.aliases ?? []),
      ...(s.intent?.suggestFor ?? []),
    ]);
    expect(other.filter((n) => names.has(n.toLowerCase()))).toEqual([]);
  });

  it("writes one page per primitive, llms.txt, the manifest and components.md", async () => {
    const files = await catalogDocFiles();
    for (const s of SPECS) {
      const page = files[`${CATALOG_DOCS_DIR}/components/${s.name}.md`] ?? "";
      expect(page.startsWith(`# ${s.name}\n`)).toBe(true);
      expect(page).toContain("## Accessibility");
      expect(files[`${CATALOG_DOCS_DIR}/llms.txt`]).toContain(`(components/${s.name}.md)`);
      expect(files[COMPONENTS_MD]).toContain(`**${s.name}**`);
    }
    const manifest = JSON.parse(files[`${CATALOG_DOCS_DIR}/catalog-manifest.json`] ?? "{}");
    expect(manifest.primitives).toEqual(SPECS.map((s) => s.name));
    expect(manifest.blocks).toEqual([]);
  });

  it("names no package version, so a release never makes --check fail", async () => {
    const text = Object.values(await catalogDocFiles()).join("\n");
    expect(text).not.toMatch(/@cloudhal\/[a-z-]+@\d/);
  });
});

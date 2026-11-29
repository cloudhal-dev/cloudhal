// The `i18n` branch merge (scripts/i18n-branch.ts, #112): main → Weblate and back never drops
// the other side's unmerged edit. And the glossary files Weblate imports match the guide.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { LOCALE_LIST } from "../../../apps/studio/src/i18n/locales.ts";
import { mergeCatalog } from "../../../scripts/i18n-branch/merge.ts";
import { summaryOf } from "../../../scripts/i18n-branch.ts";
import { glossaryFiles, glossaryRows } from "../../../scripts/i18n-glossary.ts";

const english = { a: "Save", b: "Cancel", nested: { c: "Close" } };
const base = { a: "Speichern", b: "Abbrechen", nested: { c: "Schließen" } };

describe("mergeCatalog", () => {
  it("takes a reviewer's edit when main did not touch the key", () => {
    const r = mergeCatalog({ english, base, ours: base, theirs: { ...base, a: "Sichern" } });
    expect(r.tree).toEqual({ ...base, a: "Sichern" });
    expect(r.fromBranch).toEqual(["a"]);
    expect(r.conflicts).toEqual([]);
  });

  it("keeps main's change when the branch did not touch the key", () => {
    const ours = { ...base, nested: { c: "Zumachen" } };
    const r = mergeCatalog({ english, base, ours, theirs: base });
    expect(r.tree).toEqual(ours);
    expect(r.fromBranch).toEqual([]);
  });

  it("lets the branch win a key both changed, and reports it", () => {
    const r = mergeCatalog({
      english,
      base,
      ours: { ...base, b: "Abbruch" },
      theirs: { ...base, b: "Verwerfen" },
    });
    expect(r.tree.b).toBe("Verwerfen");
    expect(r.conflicts).toEqual(["b"]);
  });

  it("follows English: new keys come from main, removed keys drop, order is English's", () => {
    const en = { z: "New", a: "Save" };
    const r = mergeCatalog({
      english: en,
      base: { a: "Speichern", gone: "Weg" },
      ours: { z: "Neu", a: "Speichern" },
      theirs: { gone: "Weg!", a: "Speichern" },
    });
    expect(r.tree).toEqual({ z: "Neu", a: "Speichern" });
    expect(Object.keys(r.tree)).toEqual(["z", "a"]);
  });

  it("keeps main's draft where Weblate wrote nothing, and trusts main without a base", () => {
    expect(mergeCatalog({ english, base, ours: base, theirs: { ...base, a: "" } }).tree).toEqual(
      base,
    );
    const noBase = mergeCatalog({ english, base: undefined, ours: base, theirs: { a: "X" } });
    expect(noBase.tree).toEqual(base);
    expect(mergeCatalog({ english, base, ours: base, theirs: undefined }).tree).toEqual(base);
  });
});

describe("summaryOf", () => {
  it("counts keys per language and lists conflicts", () => {
    const body = summaryOf(
      { fromBranch: ["de:core:a", "de:core:b", "fr:status:x"], conflicts: ["de:core:c"] },
      "origin/i18n",
    );
    expect(body).toContain("| `de` | 2 |");
    expect(body).toContain("| `fr` | 1 |");
    expect(body).toContain("- `de:core:c`");
    expect(body).toContain("no language's `reviewed` flag");
  });
});

describe("glossary export", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  const guide = readFileSync(path.join(root, "docs/guides/translations-weblate.md"), "utf8");

  it("is current with the guide's §6 (node scripts/i18n-glossary.ts)", () => {
    for (const [rel, text] of glossaryFiles(guide))
      expect(readFileSync(path.join(root, "docs/i18n-review", rel), "utf8"), rel).toBe(text);
  });

  it("has every term in every registered language but English", () => {
    const rows = glossaryRows(guide);
    expect(rows.find((r) => r.term === "is on or before")?.values.de).toBe("liegt am oder vor");
    for (const row of rows)
      expect(Object.keys(row.values).sort(), row.term).toEqual(
        LOCALE_LIST.filter((l) => l !== "en").sort(),
      );
  });
});

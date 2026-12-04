// The `i18n` branch merge (scripts/i18n-branch.ts, #112): main → Weblate and back never drops
// the other side's unmerged edit. And the glossary files Weblate imports match the guide.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { LOCALE_LIST } from "../../../apps/studio/src/i18n/locales.ts";
import { mergeCatalog } from "../../../scripts/i18n-branch/merge.ts";
import {
  changeProblems,
  importedCatalog,
  importProblems,
  jsonProblem,
  parseRawDiff,
} from "../../../scripts/i18n-branch/pr-check.ts";
import { isSecurityKey, securitySection } from "../../../scripts/i18n-branch/summary.ts";
import {
  pickSync,
  SYNC_COMMITTERS,
  summaryOf,
  unregisteredOn,
} from "../../../scripts/i18n-branch.ts";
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
    expect(body).not.toContain("Security wording");
  });

  it("shows every changed security key with English, before and after, fenced", () => {
    const body = summaryOf(
      {
        fromBranch: ["de:core:auth.signIn"],
        conflicts: [],
        unregistered: ["xx"],
        security: [
          {
            locale: "de",
            file: "core",
            key: "auth.signIn",
            english: "Sign in",
            before: "Anmelden",
            after: "Melde dich an @someone [here](https://x)",
          },
        ],
      },
      "origin/i18n",
    );
    expect(body).toContain("### Security wording");
    expect(body).toContain("- `de` · `core` · `auth.signIn`");
    expect(body).toContain(
      "~~~text\nEnglish: Sign in\nBefore:  Anmelden\nAfter:   Melde dich an @someone [here](https://x)\n~~~",
    );
    expect(body).toContain("no registered language");
    expect(body).toContain("~~~text\nxx\n~~~");
  });

  it("caps the security section and counts the rest", () => {
    const change = (i: number) => ({
      locale: "de",
      file: "oauthConsent",
      key: `k${i}`,
      english: "x".repeat(1000),
      before: "y".repeat(1000),
      after: "z".repeat(1000),
    });
    const lines = securitySection(Array.from({ length: 100 }, (_, i) => change(i)));
    expect(lines.join("\n").length).toBeLessThan(45_000);
    expect(lines.at(-1)).toMatch(/^… and \d+ more changed security keys/);
  });

  it("knows the security namespaces", () => {
    expect(isSecurityKey("oauthConsent", "title")).toBe(true);
    expect(isSecurityKey("connectedAgents", "a.b")).toBe(true);
    for (const key of [
      "agents.x",
      "approvals.y",
      "auth.z",
      "invites.a",
      "inviteAccept.b",
      "members.c",
    ])
      expect(isSecurityKey("core", key), key).toBe(true);
    expect(isSecurityKey("core", "authors.x")).toBe(false);
    expect(isSecurityKey("core", "common.save")).toBe(false);
    expect(isSecurityKey("status", "auth.x")).toBe(false);
  });
});

describe("lastSync", () => {
  const bot = SYNC_COMMITTERS[0] as string;

  it("takes the newest sync commit a trusted committer made", () => {
    const log = ["aaa noreply@weblate.org", `bbb ${bot}`, `ccc ${bot}`].join("\n");
    expect(pickSync(log, SYNC_COMMITTERS)).toBe("bbb");
  });

  it("trusts no translator's I18n-Source line", () => {
    expect(pickSync("aaa evil@example.com\nbbb noreply@github.com", SYNC_COMMITTERS)).toBe(
      undefined,
    );
    expect(pickSync(`aaa ${bot}.evil.example`, SYNC_COMMITTERS)).toBe(undefined);
    expect(pickSync("", SYNC_COMMITTERS)).toBe(undefined);
    expect(pickSync("aaa app@x", [...SYNC_COMMITTERS, "app@x"])).toBe("aaa");
  });

  it("reports branch folders that are no registered language", () => {
    const files = new Map([
      ["de/core.json", {}],
      ["en/core.json", {}],
      ["xx/core.json", {}],
    ]);
    expect(unregisteredOn(files)).toEqual(["xx"]);
    expect(unregisteredOn(undefined)).toEqual([]);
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

describe("Weblate pull request check", () => {
  const locales = ["en", "tr", "de", "pt-BR", "zh-Hans"];
  const m = (path: string, status = "M", mode = "100644") => ({
    srcMode: status === "A" ? "000000" : mode,
    dstMode: mode,
    status,
    path,
  });

  it("parses git diff --raw -z", () => {
    const raw =
      ":100644 100644 aaaa bbbb M\0i18n/de/core.json\0:000000 100644 0000 cccc A\0.github/x.yml\0";
    expect(parseRawDiff(raw)).toEqual([
      { srcMode: "100644", dstMode: "100644", status: "M", path: "i18n/de/core.json" },
      { srcMode: "000000", dstMode: "100644", status: "A", path: ".github/x.yml" },
    ]);
  });

  it("allows changed translation files of registered languages", () => {
    expect(
      changeProblems(
        [m("i18n/de/core.json"), m("i18n/pt-BR/fields.json"), m("i18n/zh-Hans/status.json")],
        locales,
      ),
    ).toEqual([]);
  });

  it("refuses English, descriptions, new or deleted files, other paths and symlinks", () => {
    const problems = changeProblems(
      [
        m("i18n/en/core.json"),
        m("i18n/descriptions.json"),
        m("i18n/xx/core.json"),
        m("i18n/de/new.json", "A"),
        m("i18n/de/core.json", "D"),
        m(".github/workflows/x.yml", "A"),
        m("i18n/de/../../x.json"),
        m("i18n/fr/core.json", "M", "120000"),
      ],
      [...locales, "fr"],
    );
    expect(problems.join("\n")).toMatch(/i18n\/en\/core.json: English/);
    expect(problems.join("\n")).toMatch(/descriptions.json: outside/);
    expect(problems.join("\n")).toMatch(/xx is not registered/);
    expect(problems.join("\n")).toMatch(/new.json: status A/);
    expect(problems.join("\n")).toMatch(/core.json: status D/);
    expect(problems.join("\n")).toMatch(/x.yml: outside/);
    expect(problems.join("\n")).toMatch(/\.\.\/\.\.\/x.json: outside/);
    expect(problems.join("\n")).toMatch(/120000/);
    expect(changeProblems([], locales)).toEqual(["the pull request changes nothing"]);
  });

  it("lets an import change only existing non-English catalogs of registered languages", () => {
    expect(importedCatalog("apps/studio/src/i18n/de.ts")).toBe("de");
    expect(importedCatalog("apps/studio/src/i18n/lazy/oauthConsent.pt-BR.ts")).toBe("pt-BR");
    expect(importedCatalog("packages/astro-renderer/src/status-strings/zh-Hans.ts")).toBe(
      "zh-Hans",
    );
    expect(importedCatalog("packages/astro-renderer/src/kit-strings/ar.ts")).toBe("ar");
    for (const p of [
      "apps/studio/src/i18n/en.ts",
      "apps/studio/src/i18n/locales.ts",
      "apps/studio/src/i18n/namespaces.ts",
      "apps/studio/src/i18n/index.tsx",
      "apps/studio/src/i18n/loaders/de.ts",
      "apps/studio/src/i18n/generated/params.ts",
      "apps/studio/src/i18n/lazy/media.en.ts",
      "apps/studio/src/i18n/lazy/x/y.de.ts",
      "packages/astro-renderer/src/status-strings/catalog.ts",
      "packages/astro-renderer/src/status-strings/en.ts",
      "packages/astro-renderer/src/kit-strings/catalog.ts",
      "packages/astro-renderer/src/kit-strings/en.ts",
      "scripts/i18n-exchange.ts",
    ])
      expect(importedCatalog(p), p).toBeUndefined();
    expect(
      importProblems(
        [m("apps/studio/src/i18n/de.ts"), m("apps/studio/src/i18n/lazy/media.tr.ts")],
        locales,
      ),
    ).toEqual([]);
    const problems = importProblems(
      [
        m("apps/studio/src/i18n/fr.ts"),
        m("apps/studio/src/i18n/locales.ts"),
        m("apps/studio/src/i18n/de.ts", "A"),
        m("apps/studio/src/i18n/tr.ts", "M", "100755"),
      ],
      locales,
    ).join("\n");
    expect(problems).toMatch(/fr is not registered/);
    expect(problems).toMatch(/locales.ts: not a generated non-English catalog/);
    expect(problems).toMatch(/de.ts: status A/);
    expect(problems).toMatch(/100755/);
    expect(importProblems([], locales)).toEqual(["the import changes nothing"]);
  });

  it("accepts only nested JSON with string values", () => {
    expect(jsonProblem("a", '{"x":{"y":"z"}}')).toBeUndefined();
    expect(jsonProblem("a", '{"x":1}')).toMatch(/string values/);
    expect(jsonProblem("a", '["x"]')).toMatch(/string values/);
    expect(jsonProblem("a", "{")).toMatch(/not JSON/);
    expect(jsonProblem("a", "x".repeat(5 * 1024 * 1024))).toMatch(/larger/);
  });
});

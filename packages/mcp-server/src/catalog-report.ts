/**
 * RFC-0051 §3: what a write tells the agent about the catalog. The store's `checkCatalog` judges
 * the write against the site's own registry (the site Worker's manifest on an admin Worker) and
 * reports through `onCatalog`; the tools pass it on as `unknownBlocks` (names kept, not drawn) and
 * `warnings` (experimental or deprecated entries saved).
 */
import type { CatalogReport, CatalogWriteOptions } from "@cloudhal/core-ts";
import { type JsonSchema, obj } from "./common.ts";

/** Reported when a write keeps blocks of types this site does not know (RFC-0015 §7). */
export const unknownBlocks: JsonSchema = {
  type: "array",
  items: { type: "string" },
  description:
    "Block types used here that this site does not know (another theme's?): kept as written, not shown on the site. list_block_types shows the known ones.",
};

/** Experimental or deprecated catalog entries the write used: saved, and said so. */
export const catalogWarnings: JsonSchema = {
  type: "array",
  description:
    "Experimental or deprecated components and block types this write added: saved, but prefer a stable one (replacement, when there is one).",
  items: obj(
    {
      path: { type: "string" },
      name: { type: "string" },
      stability: { type: "string", enum: ["experimental", "deprecated"] },
      replacement: { type: "string" },
      message: { type: "string" },
    },
    ["path", "name", "stability", "message"],
  ),
};

/** The fields a tool result spreads in: present only when there is something to say. */
export interface CatalogOutput {
  unknownBlocks?: readonly string[];
  warnings?: CatalogReport["warnings"];
}

export const catalogOutput = (report: CatalogReport | undefined): CatalogOutput => ({
  ...(report?.unknownBlocks.length ? { unknownBlocks: report.unknownBlocks } : {}),
  ...(report?.warnings.length ? { warnings: report.warnings } : {}),
});

/**
 * Collects one write's report: pass `options` to the store's writer, then spread `output()` into
 * the tool's result. `carryOver` marks a writer that brings content from elsewhere (RFC-0034
 * copies, translations, a foreign A2UI import): unknown names are kept and reported, not refused.
 */
export function catalogReport(carryOver = false): {
  options: CatalogWriteOptions;
  output: () => CatalogOutput;
} {
  let last: CatalogReport | undefined;
  return {
    options: {
      ...(carryOver ? { carryOver: true } : {}),
      onCatalog: (r) => {
        last = r;
      },
    },
    output: () => catalogOutput(last),
  };
}

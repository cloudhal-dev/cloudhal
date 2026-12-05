/**
 * RFC-0051 §3: the catalog manifest, both ends of the handshake.
 *
 * - `buildCatalogManifest` is the site Worker's: `CATALOG_VERSION`, the primitives this renderer
 *   draws, the theme's `omit` list and its block types as full `BlockType` data, with a stable
 *   SHA-256 `hash` over the canonical JSON of everything else (`canonicalJson`: keys sorted, array
 *   order kept). The same inputs give the same hash in any key order; `/__cloudhal/features`
 *   reports it so the admin knows when its copy is stale.
 * - `manifestBlockTypes` is the admin's arrival check: the manifest must fit its contract, and
 *   each block must pass `checkBlockType`; a block that does not is left out and reported.
 *
 * A theme type named like a built-in is not listed: the built-in wins at run time (RFC-0051 §2),
 * so it is not what the site draws. Words arrive as per-locale maps (a plain string as `{ en }`).
 * Worker-safe: WebCrypto and the precompiled validators, never `new Ajv()`.
 */
import {
  assertValid,
  type CatalogManifest,
  type CatalogManifestBlock,
  type CatalogText,
  isValid,
  validationErrors,
} from "@cloudhal/core-contracts";
import { isBuiltInBlock } from "../../block-names.ts";
import { type BlockType, checkBlockType, type Localized } from "../../blocks.ts";
import { canonicalJson, sha256Hex } from "../../hash.ts";
import { PRIMITIVES } from "./index.ts";
import { CATALOG_VERSION } from "./version.ts";

export type { CatalogManifest, CatalogManifestBlock } from "@cloudhal/core-contracts";

export interface CatalogManifestInput {
  /** The theme's block types (`src/blocks.ts` → `blockTypes`); none: built-ins only. */
  readonly blockTypes?: readonly BlockType[] | undefined;
  /** Primitives the theme does not render (RFC-0018 `catalog`). */
  readonly omit?: readonly string[] | undefined;
  /** The theme's name, when the renderer knows it. */
  readonly theme?: string | undefined;
}

const text = (v: Localized): CatalogText => (typeof v === "string" ? { en: v } : { ...v });

/** One block type as manifest data: every key it declares, `stability` made explicit. */
export function manifestBlock(t: BlockType): CatalogManifestBlock {
  return {
    name: t.name,
    title: text(t.title),
    ...(t.description !== undefined ? { description: text(t.description) } : {}),
    ...(t.icon !== undefined ? { icon: t.icon } : {}),
    ...(t.category !== undefined ? { category: t.category } : {}),
    where: [...t.where] as CatalogManifestBlock["where"],
    stability: t.stability ?? "stable",
    ...(t.content !== undefined ? { content: t.content } : {}),
    props: t.props as unknown as CatalogManifestBlock["props"],
    example: { ...t.example },
    ...(t.overlaysHeader !== undefined ? { overlaysHeader: t.overlaysHeader } : {}),
  };
}

/** The manifest's hash: SHA-256 over the canonical JSON of every key but `hash`. */
export function catalogManifestHash(body: Omit<CatalogManifest, "hash">): Promise<string> {
  const { hash: _ignored, ...rest } = body as CatalogManifest;
  return sha256Hex(canonicalJson(rest));
}

/** The site Worker's manifest; throws when the result does not fit the contract. */
export async function buildCatalogManifest(
  input: CatalogManifestInput = {},
): Promise<CatalogManifest> {
  const body: Omit<CatalogManifest, "hash"> = {
    schemaVersion: 1,
    catalogVersion: CATALOG_VERSION,
    ...(input.theme ? { theme: { name: input.theme } } : {}),
    primitives: PRIMITIVES.map((p) => p.name),
    omit: [...(input.omit ?? [])],
    blocks: (input.blockTypes ?? []).filter((t) => !isBuiltInBlock(t.name)).map(manifestBlock),
  };
  const manifest = { ...body, hash: await catalogManifestHash(body) };
  assertValid("catalog-manifest", manifest);
  return manifest;
}

/** What the admin keeps of a manifest that arrived: its block types and why any were left out. */
export interface ArrivedManifest {
  readonly manifest: CatalogManifest;
  /** The blocks that passed `checkBlockType`, as block types (`createBlockRegistry` input). */
  readonly blockTypes: readonly BlockType[];
  /** One line per block left out (or a duplicate name). */
  readonly issues: readonly string[];
}

/**
 * The admin's check of a manifest from a site Worker: `undefined` when it does not fit the
 * contract (the message says where), else its usable block types. A block named twice keeps its
 * first definition; a built-in's name is left to `createBlockRegistry` (the built-in wins).
 */
export function manifestBlockTypes(data: unknown): ArrivedManifest | { error: string } {
  if (!isValid("catalog-manifest", data)) {
    const first = validationErrors("catalog-manifest", data)[0];
    return {
      error:
        `catalog manifest does not fit its contract: ${first?.instancePath || "/"} ${first?.message ?? ""}`.trim(),
    };
  }
  const issues: string[] = [];
  const seen = new Set<string>();
  const blockTypes: BlockType[] = [];
  for (const b of data.blocks ?? []) {
    const problems = checkBlockType(b);
    if (problems.length) {
      issues.push(...problems);
      continue;
    }
    if (seen.has(b.name)) {
      issues.push(`${b.name}: defined twice`);
      continue;
    }
    seen.add(b.name);
    blockTypes.push(b as unknown as BlockType);
  }
  return { manifest: data, blockTypes, issues };
}

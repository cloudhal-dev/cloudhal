/** Frozen with `plan.ts` (see there): `checkBundle` as it read every row's `nodes`. */
import { assertValid, type NodeRef } from "@cloudhal/core-contracts";
import {
  checkAvailability,
  EXPIRY_GATES_VERSION,
  type GateSupport,
} from "../../src/availability.ts";
import { InvariantError } from "../../src/errors.ts";
import { nodeHash } from "../../src/hash.ts";
import { validateMenuTree } from "../../src/menu.ts";
import { isNodeKind, NODE_SPEC, type NodeKind, type NodeTypes } from "../../src/nodes.ts";
import type { FieldTypeSupport } from "../../src/references/definitions.ts";
import type { CatalogHolder } from "../../src/surfaces/catalog/support.ts";
import {
  type NodeRow,
  SITE_BUNDLE_FORMAT,
  type SiteBundleV1,
  type SnapshotRow,
} from "../../src/sync-bundle.ts";
import { assertCatalog } from "../../src/sync-catalog.ts";
import { assertFieldTypes } from "../../src/sync-checks.ts";

const _SHA256 = /^[0-9a-f]{64}$/;

/** A node kind's spec with its node type widened, for rows whose kind is only known at run time. */
type AnySpec = {
  schema: (typeof NODE_SPEC)[NodeKind]["schema"];
  key(n: NodeTypes[NodeKind]): string;
  siteId(n: NodeTypes[NodeKind]): string;
};
const specOf = (kind: NodeKind) => NODE_SPEC[kind] as AnySpec;

/** Gates in a bundle follow the write rules (§4.1) and the writer guard (S15). */
async function assertGates(
  siteId: string,
  bundle: SiteBundleV1,
  gates: GateSupport | undefined,
): Promise<void> {
  let gated = false;
  for (const row of bundle.nodes) {
    if (row.kind !== "page" && row.kind !== "contentEntry") continue;
    const availability = (JSON.parse(row.body) as { availability?: { from?: string } })
      .availability;
    if (!availability) continue;
    checkAvailability(availability);
    gated = true;
  }
  if (gated && gates && !(await gates.enforced(siteId)))
    throw new InvariantError(
      "gates_unsupported",
      "the bundle has time gates (availability) and this site's renderer has not confirmed it enforces them",
      { siteId },
    );
  // RFC-0042 §3.6: a collection's `expiry` needs a renderer with derived gates.
  const site = bundle.nodes.find((r) => r.kind === "site");
  const collections = site
    ? (JSON.parse(site.body) as { collections?: Record<string, { expiry?: unknown }> }).collections
    : undefined;
  const expiring = Object.values(collections ?? {}).some((c) => c?.expiry !== undefined);
  if (expiring && gates && !(await gates.enforced(siteId, EXPIRY_GATES_VERSION)))
    throw new InvariantError(
      "gates_unsupported",
      "the bundle has a collection expiry and this site's renderer has not confirmed it enforces derived gates",
      { siteId },
    );
}

/**
 * The project row is inserted as given when the target lacks it, so it must be the site node's
 * project (`projectId`), a valid Project whose `id` and `rev` agree with its columns. Its id is
 * echoed only once it equals the validated site node's.
 */
function assertProjectRow(siteId: string, bundle: SiteBundleV1): void {
  const p = bundle.project;
  if (!p) return;
  const siteRow = bundle.nodes.find((n) => n.kind === "site" && n.id === siteId);
  const projectId = siteRow
    ? (JSON.parse(siteRow.body) as { projectId?: unknown }).projectId
    : undefined;
  if (p.id !== projectId) throw new Error("the bundle's project is not its site's project");
  let body: { id?: unknown; rev?: unknown };
  try {
    body = JSON.parse(p.body) as { id?: unknown; rev?: unknown };
  } catch {
    throw new Error(`project ${p.id}: body is not JSON`);
  }
  try {
    assertValid("project", body);
  } catch {
    throw new Error(`project ${p.id}: not a valid project`);
  }
  if (body.id !== p.id || body.rev !== p.rev)
    throw new Error(`project ${p.id}: columns do not match its body`);
}

/**
 * A bundle is untrusted input (whoever holds the deployment token): every row must be a valid
 * contract document of the kind its `kind` column declares (RFC-0002 §4.1: the node schemas are
 * mutually exclusive, so a body cannot pass as another kind), whose columns agree with its body,
 * for this site only; the project row too (`assertProjectRow`).
 */
async function assertValidRows(siteId: string, bundle: SiteBundleV1): Promise<void> {
  for (const row of bundle.nodes) {
    if (!isNodeKind(row.kind)) throw new Error(`node ${row.id}: unknown kind ${row.kind}`);
    const kind: NodeKind = row.kind;
    const spec = specOf(kind);
    const schema = spec.schema;
    let body: NodeTypes[NodeKind];
    try {
      body = JSON.parse(row.body) as NodeTypes[NodeKind];
    } catch {
      throw new Error(`node ${row.id}: body is not JSON`);
    }
    try {
      assertValid(schema, body);
    } catch (e) {
      throw new Error(
        `node ${row.id}: not a valid ${schema} (${e instanceof Error ? e.message.slice(0, 200) : e})`,
      );
    }
    if (
      body.id !== row.id ||
      body.rev !== row.rev ||
      spec.siteId(body) !== row.site_id ||
      row.site_id !== siteId ||
      spec.key(body) !== row.key
    )
      throw new Error(`node ${row.id}: columns do not match its body`);
    if ((await nodeHash(body)) !== row.hash)
      throw new Error(`node ${row.id}: hash does not match its body`);
    if (kind === "menu") {
      // RFC-0003 §4.2: the tree rules the schema cannot express; targets are not checked (hidden
      // items are a legal state), and labels of a locale the site dropped are kept.
      const siteRow = bundle.nodes.find((n) => n.kind === "site" && n.id === siteId);
      const menu = body as NodeTypes["menu"];
      try {
        if (siteRow) validateMenuTree(menu, JSON.parse(siteRow.body), menu);
      } catch (e) {
        throw new Error(`node ${row.id}: ${e instanceof Error ? e.message : e}`);
      }
    }
  }
  for (const row of bundle.snapshots) assertSnapshotRow(siteId, row);
  assertProjectRow(siteId, bundle);
}

/**
 * A snapshot row: a valid version 1 Snapshot (a v2 header travels only with its tree, in `@2`,
 * and `bundleAsV1` reads it back as v1; RFC-0059) of this site, whose columns agree with it.
 */
function assertSnapshotRow(siteId: string, row: SnapshotRow): void {
  let body: { id?: string; siteId?: string; schemaVersion?: unknown };
  try {
    body = JSON.parse(row.body) as typeof body;
  } catch {
    throw new Error(`snapshot ${row.id}: body is not JSON`);
  }
  try {
    assertValid("snapshot", body);
  } catch {
    throw new Error(`snapshot ${row.id}: not a valid snapshot`);
  }
  if (body.schemaVersion !== 1)
    throw new Error(`snapshot ${row.id}: not a version 1 snapshot with its nodes`);
  if (body.id !== row.id || body.siteId !== siteId || row.site_id !== siteId)
    throw new Error(`snapshot ${row.id}: columns do not match its body`);
}

/** A page's or entry's translation group and locale, as `nodes_translation_locale` indexes them. */
function translationSlot(row: NodeRow): string | undefined {
  if (row.kind !== "page" && row.kind !== "contentEntry") return undefined;
  const body = JSON.parse(row.body) as { translation?: { group?: unknown }; locale?: unknown };
  const group = body.translation?.group;
  return typeof group === "string" && typeof body.locale === "string"
    ? `t\u0000${row.kind}\u0000${group}\u0000${body.locale}`
    : undefined;
}

/**
 * What the node batch's unique keys would refuse after the node bodies and snapshots landed,
 * checked on the validated rows first: each node and snapshot id once, one node per kind and key
 * (`nodes_site_kind_key`), one page or entry per translation group and locale
 * (`nodes_translation_locale`). Echoes only validated ids and kinds.
 */
function assertDistinctRows(bundle: SiteBundleV1): void {
  const ids = new Set<string>();
  const slots = new Set<string>();
  for (const row of bundle.nodes) {
    if (ids.has(row.id)) throw new Error(`node ${row.id} appears twice`);
    ids.add(row.id);
    const key = `k\u0000${row.kind}\u0000${row.key}`;
    if (slots.has(key)) throw new Error(`node ${row.id}: another ${row.kind} has its key`);
    slots.add(key);
    const translation = translationSlot(row);
    if (translation === undefined) continue;
    if (slots.has(translation))
      throw new Error(
        `node ${row.id}: another ${row.kind} of its translation group has its locale`,
      );
    slots.add(translation);
  }
  const snapshots = new Set<string>();
  for (const row of bundle.snapshots) {
    if (snapshots.has(row.id)) throw new Error(`snapshot ${row.id} appears twice`);
    snapshots.add(row.id);
  }
}

/**
 * The checks that need no target, in `importSite`'s order: the format, the site node, rows of this
 * site only, valid rows (`assertValidRows`), distinct rows (`assertDistinctRows`), gates and
 * field types (`assertFieldTypes`; no `fieldTypes` refuses the RFC-0045 types), and the catalog
 * (`assertCatalog`, RFC-0051 §3). Returns the validated site row and the block names the target's
 * catalog does not know (kept).
 */
export async function checkBundle(
  bundle: SiteBundleV1,
  options: {
    readonly gates?: GateSupport | undefined;
    readonly fieldTypes?: FieldTypeSupport | undefined;
    readonly catalog?: CatalogHolder | undefined;
  },
): Promise<{ siteRow: NodeRow; unknownBlocks: string[] }> {
  if (bundle.format !== SITE_BUNDLE_FORMAT)
    throw new Error(`unsupported bundle format ${bundle.format}`);
  const { siteId } = bundle;
  const siteRow = bundle.nodes.find((n) => n.kind === "site" && n.id === siteId);
  if (!siteRow) throw new Error(`bundle has no site node for ${siteId}`);
  if (
    bundle.nodes.some((n) => n.site_id !== siteId) ||
    bundle.snapshots.some((s) => s.site_id !== siteId)
  )
    throw new Error("bundle contains rows of another site");
  await assertValidRows(siteId, bundle);
  assertDistinctRows(bundle);
  await assertGates(siteId, bundle, options.gates);
  await assertFieldTypes(siteId, bundle, options.fieldTypes);
  const unknownBlocks = await assertCatalog(siteId, bundle, options.catalog);
  return { siteRow, unknownBlocks };
}

/** A snapshot row's node refs; its body was validated as a snapshot (`checkBundle`). */
export function snapshotRefs(row: SnapshotRow): NodeRef[] {
  return (JSON.parse(row.body) as { nodes: NodeRef[] }).nodes;
}

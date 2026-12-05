/**
 * RFC-0051 §4 "Deploy audit": after the Workers are deployed, `cloudhal deploy` asks the admin
 * Worker once per served site (`POST /api/admin/sites/:siteId/catalog/check`, the deployment
 * token) to wait until the site Worker reports the catalog this deploy built, then to count the
 * published blocks it no longer draws (an audit row `catalog.check`).
 *
 * The hash is the one the site Worker computes (`buildCatalogManifest({ blockTypes })` over the
 * theme's `src/blocks.ts`), so a match means the new Worker version is live. The admin waits a few
 * seconds at most; a mismatch, an older admin without the route, a timeout or any other failure is
 * a warning: the audit never fails a deploy.
 */
import { buildCatalogManifest } from "@cloudhal/core-ts/surfaces";
import { loadThemeBlockTypes } from "../../blocks.ts";

/** What the admin counted for one site (`checkPublishedBlocks`). */
export interface CatalogCheckCounts {
  readonly nodes: number;
  readonly checked: number;
  readonly complete: boolean;
  readonly broken: number;
  readonly nodesWithDrops: number;
  readonly migratable: number;
  readonly byReason: Readonly<Record<string, number>>;
  readonly unconfirmed: boolean;
}

/** One served site's audit, in `DeployResult.catalogCheck`. */
export type CatalogCheck =
  | { readonly siteId: string; readonly matched: true; readonly counts: CatalogCheckCounts }
  | { readonly siteId: string; readonly matched: false; readonly warning: string };

export interface CatalogAuditInput {
  readonly projectDir: string;
  readonly adminUrl: string;
  readonly token: string;
  readonly siteIds: readonly string[];
  readonly fetch?: typeof fetch;
  readonly log: (line: string) => void;
  /** Per site; the admin itself waits at most about 6 s. Default 30 s. */
  readonly timeoutMs?: number;
}

/** The manifest hash the deployed site Worker should report. */
export async function deployedCatalogHash(projectDir: string): Promise<string> {
  const blockTypes = await loadThemeBlockTypes(projectDir);
  return (await buildCatalogManifest(blockTypes ? { blockTypes } : {})).hash;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function checkSite(
  input: CatalogAuditInput,
  hash: string,
  siteId: string,
): Promise<CatalogCheck> {
  const url = new URL(
    `/api/admin/sites/${encodeURIComponent(siteId)}/catalog/check`,
    input.adminUrl,
  );
  try {
    const res = await (input.fetch ?? fetch)(url, {
      method: "POST",
      headers: { authorization: `Bearer ${input.token}`, "content-type": "application/json" },
      body: JSON.stringify({ hash }),
      signal: AbortSignal.timeout(input.timeoutMs ?? 30_000),
    });
    const body = (await res.json().catch(() => ({}))) as {
      counts?: CatalogCheckCounts;
      message?: string;
      error?: string;
    };
    if (res.ok && body.counts) return { siteId, matched: true, counts: body.counts };
    if (res.status === 404 && !body.error)
      return { siteId, matched: false, warning: "the admin Worker has no catalog check yet" };
    return {
      siteId,
      matched: false,
      warning: body.message ?? body.error ?? `the admin Worker answered ${res.status}`,
    };
  } catch (e) {
    return { siteId, matched: false, warning: message(e) };
  }
}

function report(check: CatalogCheck, log: (line: string) => void): void {
  if (!check.matched) {
    log(`warning: catalog check for ${check.siteId} skipped: ${check.warning}`);
    return;
  }
  const c = check.counts;
  const scope = c.complete ? "" : ` (the first ${c.checked} of ${c.nodes} published nodes)`;
  if (c.broken === 0) {
    log(`catalog check ${check.siteId}: every published block draws${scope}`);
    return;
  }
  log(
    `warning: catalog check ${check.siteId}: ${c.broken} published block(s) in ${c.nodesWithDrops} node(s) no longer draw${scope}; ${c.migratable} repair_blocks can fix. See Studio's block health, or list_broken_blocks`,
  );
}

/** Runs the audit for every served site; never throws. */
export async function catalogAudit(input: CatalogAuditInput): Promise<CatalogCheck[]> {
  let hash: string;
  try {
    hash = await deployedCatalogHash(input.projectDir);
  } catch (e) {
    input.log(`warning: catalog check skipped: ${message(e)}`);
    return [];
  }
  const checks: CatalogCheck[] = [];
  for (const siteId of new Set(input.siteIds)) {
    const check = await checkSite(input, hash, siteId);
    report(check, input.log);
    checks.push(check);
  }
  return checks;
}

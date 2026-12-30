/**
 * A site written in pages (RFC-0063 §3, #986), behind the deployment token: what `cloudhal push`
 * uses when `GET /api/admin/features` lists `sync.imports`. The rules are core-ts's `siteImports`;
 * this module reads the requests, each up to a fixed size before it is parsed.
 *
 * - `POST …/imports` ← `{mode, cancelSchedules?}` → 201 `{id, site}`: the hash of the site's node
 * - `POST …/imports/:id/missing` ← `{bodies?, buckets?, snapshots?}` → what the site lacks of them
 * - `PUT  …/imports/:id/objects` ← `{bodies?, buckets?, media?}`
 * - `PUT  …/imports/:id/nodes` ← `{total, nodes, project?, purged?}` → `{staged}`; the site's first
 * - `PUT  …/imports/:id/snapshots` ← rows of a `cloudhal.site-bundle@2`, oldest first
 * - `POST …/imports/:id/commit` ← `{nodes, cancelSchedules?}` → `{nodes: {inserted, deleted}}`
 *
 * Nothing shows on the site before the commit, which is one batch. An import that another one
 * replaced answers 409 `import_replaced`, one that paused for an hour 409 `import_expired`.
 */
import {
  type CommitRequest,
  type ImportMode,
  type ImportRequests,
  type NodesUpload,
  type ObjectsUpload,
  OpenReleasesError,
  type SnapshotTreeRow,
  siteImports,
  tellChangedNodes,
} from "@cloudhal/core-ts";
import { BlobIntegrityError, readAllBytes } from "@cloudhal/storage";
import { type Context, Hono } from "hono";
import type { Env } from "../../context.ts";
import { badRequest } from "../../errors.ts";
import { param } from "../../params.ts";
import { importGates, importRefusal } from "./import-gates.ts";
import { clearReleases } from "./open-releases.ts";
import { type AdminDeps, NO_STORE, OPERATOR_ACTOR } from "./shared.ts";

/**
 * A page is 1 MB, but one larger row goes alone: 2 MB of text at most (what D1 stores in a value),
 * whose quotes and backslashes JSON escapes, once in the row and again in the request.
 */
const MAX_BODY = 8 * 1024 * 1024;

async function json(c: Context<Env>): Promise<unknown> {
  try {
    const { body } = c.req.raw;
    const bytes = body ? await readAllBytes(body, MAX_BODY) : new Uint8Array(0);
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch (e) {
    throw badRequest(
      e instanceof BlobIntegrityError ? `at most ${MAX_BODY} bytes` : "the body must be JSON",
    );
  }
}

/** `siteImports` checks every field; only what this module reads itself is looked at here. */
const field = (body: unknown, name: string): unknown =>
  typeof body === "object" && body !== null ? (body as Record<string, unknown>)[name] : undefined;

export function importAdminRoutes(deps: AdminDeps): Hono<Env> {
  const { storage } = deps;

  const importsOf = (c: Context<Env>): ImportRequests => {
    const store = c.get("store");
    const siteId = param(c, "siteId");
    return siteImports(storage, siteId, {
      ...importGates(store),
      limits: deps.pageLimits,
      // RFC-0058 §5 (C5): the live rooms of what the import changed.
      landed: async (changed) => {
        await tellChangedNodes(store, {
          siteId,
          ...changed,
          actor: OPERATOR_ACTOR,
          via: "import",
        });
      },
    });
  };

  /** Answers with what `run` gives, or with why the import was refused. */
  const answer = async (
    c: Context<Env>,
    run: (imports: ImportRequests, body: unknown) => Promise<unknown>,
    status: 200 | 201 = 200,
  ): Promise<Response> => {
    const body = await json(c);
    try {
      const result = await run(importsOf(c), body);
      return result instanceof Response ? result : c.json(result ?? {}, status, NO_STORE);
    } catch (e) {
      return importRefusal(c, e);
    }
  };

  const id = (c: Context<Env>) => param(c, "importId");

  return new Hono<Env>()
    .post("/sites/:siteId/imports", (c) =>
      answer(
        c,
        async (imports, body) => {
          // Before anything is sent; the commit looks again, and only it cancels them.
          if (field(body, "cancelSchedules") !== true) {
            const refused = await clearReleases(c, deps, {
              siteId: param(c, "siteId"),
              cancel: false,
            });
            if (refused) return refused;
          }
          return imports.start(field(body, "mode") as ImportMode);
        },
        201,
      ),
    )
    .post("/sites/:siteId/imports/:importId/missing", (c) =>
      answer(c, (imports, body) => imports.missing(id(c), body as object)),
    )
    .put("/sites/:siteId/imports/:importId/objects", (c) =>
      answer(c, (imports, body) => imports.objects(id(c), body as ObjectsUpload)),
    )
    .put("/sites/:siteId/imports/:importId/nodes", (c) =>
      answer(c, (imports, body) => imports.nodes(id(c), body as NodesUpload)),
    )
    .put("/sites/:siteId/imports/:importId/snapshots", (c) =>
      answer(c, (imports, body) => imports.snapshots(id(c), body as SnapshotTreeRow[])),
    )
    .post("/sites/:siteId/imports/:importId/commit", (c) =>
      answer(c, async (imports, body) => {
        const store = c.get("store");
        const siteId = param(c, "siteId");
        const cancel = field(body, "cancelSchedules") === true;
        const before = (await store.getSite(siteId))?.publishedSnapshotId;
        const commit = () => imports.commit(id(c), body as CommitRequest);
        const result = await commit().catch(async (e: unknown) => {
          // The import is whole and nothing but releases is in its way: now they may go.
          if (!(e instanceof OpenReleasesError)) throw e;
          return (await clearReleases(c, deps, { siteId, cancel })) ?? commit();
        });
        if (result instanceof Response) return result;
        const after = await store.getSite(siteId);
        // A site that points production elsewhere: purge the edge cache like a publish.
        if (after && after.publishedSnapshotId !== before)
          await store.notifyPublished(after, before);
        return result;
      }),
    );
}

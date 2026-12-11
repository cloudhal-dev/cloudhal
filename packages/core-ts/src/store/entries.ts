/** Content entry writes: corrections, the block index, gates, terms, assets and path changes. */
import { assertValid, type ContentEntry } from "@cloudhal/core-contracts";
import { indexMarkdown, keptIndex, withoutIndex } from "../body-index.ts";
import { casBatch } from "../cas-settle.ts";
import { prepareCorrections } from "../corrections.ts";
import { ConflictError, NotFoundError } from "../errors.ts";
import { fieldDefinitions } from "../fields/types.ts";
import { nodeHash } from "../hash.ts";
import { assertUnlocked } from "../holds.ts";
import { ID_PREFIX } from "../ids.ts";
import { planListValues, planListValuesDelete } from "../list-values/write-plan.ts";
import { fillMissingSrc } from "../media/refs.ts";
import { and, casUpdateStatement, insertNodeStatement, OpBatch, runOpBatch } from "../node-sql.ts";
import { uniquenessKey } from "../nodes.ts";
import { entryPath } from "../permalinks.ts";
import { loadConversionEntries } from "../references/conversion-load.ts";
import { convertingPath, loadNodeRows } from "../references/conversion-rows.ts";
import { planLeave } from "../references/leave.ts";
import { dropEntryRefsStatement } from "../references/rebuild.ts";
import { canonicalReferences } from "../references/writer.ts";
import { canonicalTerms } from "../taxonomy.ts";
import { checkEntryBody } from "./catalog-check.ts";
import { entersCollection, planNewCollection } from "./collection-paths.ts";
import type { StoreContext } from "./context.ts";
import { normalizeWrite, planEntryFields } from "./entry-fields.ts";
import { planEntryIntegrity } from "./entry-integrity.ts";
import { assertRecoverable, isRecoveryWrite } from "./recovery-write.ts";
import { planSourceForward } from "./source-forward.ts";
import { checkLocalizedNode } from "./translations.ts";
import type { NodeWriteOptions } from "./types.ts";

export class EntryEngine {
  readonly #ctx: StoreContext;

  constructor(ctx: StoreContext) {
    this.#ctx = ctx;
  }

  async write(
    prev: ContentEntry | undefined,
    draft: ContentEntry,
    ts: string,
    options: NodeWriteOptions = {},
  ): Promise<ContentEntry> {
    fillMissingSrc("contentEntry", draft);
    // RFC-0058 §6a.3: a live room's checkpoint keeps the index it sent when it fits.
    const sent = options.keepIndex ? draft.body.blocks : undefined;
    // The block index is the store's (RFC-0014 §3): a client's is dropped before validation.
    draft = { ...draft, body: withoutIndex(draft.body) };
    const site = await this.#ctx.graph.getSite(draft.siteId);
    if (!site) throw new NotFoundError("site", draft.siteId);
    let stored: ContentEntry | undefined;
    if (prev) {
      stored = await this.#ctx.graph.getContentEntry(prev.id);
      if (!stored || stored.rev !== prev.rev)
        throw new ConflictError("contentEntry", prev.id, prev.rev, stored?.rev);
    }
    // RFC-0019 §2: the store stamps new corrections and keeps live ones as they are.
    if (draft.corrections !== undefined || stored?.corrections !== undefined) {
      const { corrections: _c, ...rest } = draft;
      const corrections = prepareCorrections(draft.corrections, stored?.corrections, {
        live: new Set(
          stored?.corrections
            ? (await this.#ctx.liveEntry(site, draft.id))?.corrections?.map((c) => c.id)
            : [],
        ),
        at: ts,
        personEdit: options.correctionEdit === true,
        newId: () => this.#ctx.newId(ID_PREFIX.correction),
      });
      draft = corrections ? { ...rest, corrections } : (rest as ContentEntry);
    }
    // RFC-0045 §7: through the field-operation markers, stored entry too (`normalizeWrite`).
    const normalized = await normalizeWrite(this.#ctx, site, { draft, stored });
    const { baseline, held, rows: converting } = normalized;
    draft = normalized.draft;
    // RFC-0045 §1: a member's id is stored as its group's.
    draft = await canonicalReferences(this.#ctx.sql, site, { draft, stored: baseline });
    assertValid("content-entry", canonicalTerms(draft));
    checkLocalizedNode("contentEntry", site, draft);
    // RFC-0041 §3: typed field values, requiredToPublish and their asset references.
    const fields = await planEntryFields(this.#ctx, site, draft, stored);
    // RFC-0033 links; RFC-0045 §2 targets, anchors, `entry_refs`, a move or group change.
    const integrity = await planEntryIntegrity(this.#ctx, site, {
      draft,
      stored,
      baseline,
      held,
      converting,
    });
    if (stored)
      await assertUnlocked(this.#ctx.sql, stored.siteId, [stored.id], options.releaseEdit);
    draft = await this.#indexBody(draft, stored, { sent, ts, options });
    await this.#ctx.checkGates(site.id, stored?.availability, draft.availability);
    // §7.5: an entry not shown yet keeps its date on its embargo. When a write moves `from` and
    // the caller left `publishedAt` alone, the date follows, until the entry has been shown.
    const from = draft.availability?.from;
    if (
      stored &&
      from !== undefined &&
      draft.status === "published" &&
      from !== stored.availability?.from &&
      draft.publishedAt === stored.publishedAt &&
      draft.publishedAt !== from &&
      !(await this.#ctx.shownLive(site, draft.id))
    )
      draft = { ...draft, publishedAt: from };
    const refs = await this.#ctx.assets.planRefs("contentEntry", site.id, draft, stored);
    const prepared = await this.#ctx.tax.prepareEntry(refs.node, site, ts);
    const { entry, newTerms } = prepared;
    if (options.dryRun) return entry; // `NodeWriteOptions.dryRun`
    // RFC-0040 §3: the first entry of a collection claims its default prefix.
    const opening = entersCollection(stored, entry)
      ? await planNewCollection(this.#ctx, site, entry.collection, entry.id)
      : undefined;
    const guard = and(
      prepared.guard,
      refs.guard,
      opening?.guard,
      fields.guard,
      integrity.guard,
      options.guard,
    );
    const hash = await nodeHash(entry);
    // RFC-0041 §5: a change to non-localized values alone leaves translations fresh.
    const forward = await planSourceForward(this.#ctx, site, { stored, entry, ts });
    // RFC-0042 §4: list values before source-forward, which changes the translations' hashes.
    const lists = await planListValues(this.#ctx.sql, site, { stored, entry, at: ts });
    const own = [
      ...refs.statements(hash),
      ...fields.statements(hash),
      ...integrity.statements(hash),
      ...lists(hash),
    ];
    const extra = [...own, ...(await forward(hash)), ...(options.anchored?.(hash) ?? [])];
    const key = uniquenessKey("contentEntry", entry);
    const sameLocale = stored?.locale === entry.locale;
    const plan = await this.#ctx.tax.planPathChange(site, ts, {
      locale: entry.locale,
      wasPublished:
        !!stored && sameLocale && (stored.status === "published" || !!stored.publishedAt),
      isPublished: entry.status === "published",
      // Both under the site's current templates (RFC-0038).
      oldPath: stored && sameLocale ? entryPath(site, stored) : undefined,
      newPath: entryPath(site, entry),
      source: { kind: "contentEntry", id: entry.id },
    });
    if (newTerms.length === 0 && !plan) {
      const statement = stored
        ? await casUpdateStatement("contentEntry", entry, stored.rev, guard)
        : await insertNodeStatement("contentEntry", entry, ts, guard);
      const r = await this.#ctx.runUnique(statement, "contentEntry", key, extra);
      if (r.changes !== 1) {
        const rev = await this.#ctx.revOf(entry.id);
        if (stored && rev !== stored.rev)
          throw new ConflictError("contentEntry", entry.id, stored.rev, rev);
        await this.#ctx.tax.diagnoseEntry(entry);
        await refs.diagnose();
        await fields.diagnose();
        await integrity.diagnose(entry);
        await opening?.diagnose();
        throw new ConflictError("contentEntry", entry.id, stored?.rev ?? 0, rev);
      }
      return entry;
    }
    const batch = new OpBatch(this.#ctx.newId(ID_PREFIX.operation), site.id, ts);
    for (const term of newTerms)
      await batch.insert("term", term, this.#ctx.tax.termSlugGuard(term));
    if (stored) await batch.update("contentEntry", stored, entry, guard);
    else await batch.insert("contentEntry", entry, guard);
    batch.append(...extra);
    await plan?.emit(batch);
    await runOpBatch(this.#ctx.sql, batch, {
      uniqueKind: "contentEntry",
      uniqueKey: key,
      diagnose: async () => {
        await this.#ctx.tax.diagnoseEntry(entry);
        await refs.diagnose();
        await fields.diagnose();
        await integrity.diagnose(entry);
        await opening?.diagnose();
      },
    });
    return entry;
  }

  /**
   * A markdown body's checks (RFC-0051 §3) and block index (RFC-0014 §3); a live room's
   * checkpoint keeps the index it sent when it fits the body (RFC-0058 §6a.3).
   */
  async #indexBody(
    draft: ContentEntry,
    stored: ContentEntry | undefined,
    at: { sent: ContentEntry["body"]["blocks"]; ts: string; options: NodeWriteOptions },
  ): Promise<ContentEntry> {
    if (draft.body.format !== "markdown") return draft;
    // RFC-0058 §4 (D3b): a live room's recovery revision skips the body's checks, not its caps.
    const recovery = isRecoveryWrite(at.options);
    if (!recovery) await checkEntryBody(this.#ctx, { draft, stored }, at.options);
    const previous = stored?.body.format === "markdown" ? stored.body : undefined;
    const index =
      (await keptIndex(draft.body.value, at.sent)) ??
      (await indexMarkdown({
        markdown: draft.body.value,
        previous: previous?.blocks,
        previousMarkdown: previous?.value,
        writer: at.options.writer,
        at: at.ts,
        newId: () => this.#ctx.newId(ID_PREFIX.block),
      }));
    const body = { ...draft.body, ...index };
    if (recovery) assertRecoverable(body);
    return { ...draft, body };
  }

  /**
   * CAS delete with its asset references, list values (RFC-0042 §4) and reference rows, in one
   * batch; refused while it would strand a reference a published entry shows (RFC-0045 §2.2).
   * `dryRun` throws the plan-time refusals and deletes nothing.
   */
  async delete(entry: ContentEntry, options: { dryRun?: boolean } = {}): Promise<void> {
    await assertUnlocked(this.#ctx.sql, entry.siteId, [entry.id]);
    const site = await this.#ctx.graph.getSite(entry.siteId);
    const leave = site ? await planLeave(this.#ctx.sql, site, { stored: entry }) : undefined;
    if (options.dryRun) return;
    const lists = await planListValuesDelete(this.#ctx.sql, site, entry, this.#ctx.stamp());
    const guard = leave ? ` AND ${leave.guard.sql}` : "";
    const [r] = await casBatch(this.#ctx.sql, [
      {
        sql: `DELETE FROM nodes WHERE id = ? AND rev = ? AND kind = 'contentEntry' AND site_id = ?${guard}`,
        params: [entry.id, entry.rev, entry.siteId, ...(leave?.guard.params ?? [])],
        aim: { id: entry.id, fromRev: entry.rev },
      },
      this.#ctx.assets.dropRefsStatement(entry.id),
      dropEntryRefsStatement(entry.id),
      ...lists,
    ]);
    if (r?.changes !== 1) {
      const rev = await this.#ctx.revOf(entry.id);
      if (rev === entry.rev) await leave?.diagnose();
      throw new ConflictError("contentEntry", entry.id, entry.rev, rev);
    }
  }
}

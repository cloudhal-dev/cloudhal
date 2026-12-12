/**
 * RFC-0053 §6 (kept by RFC-0057 §6) on the REST side: a publish that adds or changes a reader form
 * needs `forms:write` of the person publishing it, or of the person approving someone's request
 * to. Agents never reach the REST API (`scopes.ts`); their publishes wait in the MCP server.
 * RFC-0057 §6: with form settings on this server, a Form goes live only while the site's forms
 * are on and a destination names it (409 `forms_off` / `forms_no_destination`, a person's fix).
 */
import { holds, type Scope } from "@cloudhal/agent-runtime";
import type { Site } from "@cloudhal/core-contracts";
import {
  type FormChange,
  formRefOf,
  formsMissingNotice,
  pendingFormChanges,
  type SiteGraphStore,
  snapshotFormChanges,
} from "@cloudhal/core-ts";
import { needsPerson } from "@cloudhal/core-ts/surfaces";
import { type FormSettingsReader, formsPublishProblem } from "@cloudhal/forms";
import { apiError, missingScope } from "./errors.ts";
import { diffRefs } from "./own.ts";

/** The Forms publishing `snapshotId` (or, without one, the current state) adds or changes. */
export async function publishFormChanges(
  store: SiteGraphStore,
  site: Site,
  snapshotId?: string,
): Promise<FormChange[]> {
  if (snapshotId === undefined)
    return pendingFormChanges(store, site.id, await store.pendingChanges(site.id));
  const [target, live] = await Promise.all([
    store.snapshotRefs.refs(snapshotId),
    site.publishedSnapshotId ? store.snapshotRefs.refs(site.publishedSnapshotId) : undefined,
  ]);
  return snapshotFormChanges(store, site.id, diffRefs(live ?? [], target ?? []));
}

/**
 * What a Form a publish adds or changes collects, for the person approving it (RFC-0053 §6, P7f-3:
 * "collects: email, phone, 2 text fields"): its node, ref, purpose and fields, without the
 * signature. Field names and kinds only; never a submitted value (Cloudhal keeps none).
 */
export interface FormCollect {
  readonly nodeId: string;
  readonly nodeKind: string;
  readonly ref: string;
  readonly purpose: string;
  readonly fields: FormChange["fields"];
}

export const formsCollected = (changes: readonly FormChange[]): FormCollect[] =>
  changes.map((c) => ({
    nodeId: c.node.id,
    nodeKind: c.node.kind,
    ref: c.ref,
    purpose: c.purpose,
    fields: c.fields,
  }));

/** The refusal's words: which Forms, by node and ref. */
export const formsNamed = (changes: readonly FormChange[]): string =>
  changes.map((c) => `${c.node.id}:${c.ref}`).join(", ");

export interface FormsPublishCheck {
  /** The publishing person's scopes; absent on servers without sign-in (no scope check). */
  readonly scopes?: readonly Scope[] | undefined;
  /** The snapshot going live; absent: the current state. */
  readonly snapshotId?: string | undefined;
  /** The site's form settings (`ApiDeps.forms`); absent: no delivery check. */
  readonly forms?: FormSettingsReader | undefined;
}

/** The site node a publish puts live: the snapshot's, else the current one (for its notices). */
async function liveSiteOf(store: SiteGraphStore, site: Site, snapshotId?: string): Promise<Site> {
  if (snapshotId === undefined) return site;
  const ref = await store.snapshotRefs.ref(snapshotId, site.id);
  return ref
    ? ((await store.readSnapshotNode<Site>(ref, site.id).catch(() => undefined)) ?? site)
    : site;
}

/**
 * Throws when the publish carries a Form: 403 `missing_scope` when `scopes` lack `forms:write`;
 * 409 `forms_notice_missing` when a Form asks for something personal and its purpose has no
 * notice (RFC-0053 §7); 409 `forms_off` / `forms_no_destination` when its posts could go nowhere.
 */
export async function assertFormsPublish(
  store: SiteGraphStore,
  site: Site,
  check: FormsPublishCheck,
): Promise<void> {
  const scoped = check.scopes === undefined || holds(check.scopes, "forms:write");
  const changes = await publishFormChanges(store, site, check.snapshotId);
  if (changes.length === 0) return;
  if (!scoped)
    throw missingScope(
      "forms:write",
      `this publish adds or changes a reader form (${formsNamed(changes)}); a person who holds forms:write publishes it`,
    );
  const unnoticed = formsMissingNotice(await liveSiteOf(store, site, check.snapshotId), changes);
  if (unnoticed.length > 0) {
    const need = needsPerson("forms_notice_missing");
    throw apiError(
      409,
      "forms_notice_missing",
      `this publish adds or changes a reader form that asks for personal data (${formsNamed(unnoticed)}), but the site has no notice for its purpose: ${need.action}, then publish again`,
      {
        needsPerson: need,
        forms: unnoticed.map(formRefOf),
        purposes: [...new Set(unnoticed.map((c) => c.purpose))],
      },
    );
  }
  if (!check.forms) return;
  const problem = formsPublishProblem(await check.forms.settings(site.id), changes.map(formRefOf));
  if (!problem) return;
  const need = needsPerson(problem.code);
  throw apiError(
    409,
    problem.code,
    `this publish adds or changes a reader form, but ${
      problem.code === "forms_off"
        ? "the site's forms are off"
        : "no destination of the site's form settings names it"
    }: ${need.action}, then publish again`,
    { needsPerson: need, forms: problem.forms },
  );
}

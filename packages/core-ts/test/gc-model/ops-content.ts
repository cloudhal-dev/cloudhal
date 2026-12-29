/** The model's content operations: pages, entries, translations, snapshots, publish, reverts (#787). */
import type { ContentEntry, Page } from "@cloudhal/core-contracts";
import { createEdition } from "../../src/editions.ts";
import { nodeHistory } from "../../src/node-history.ts";
import { isRevertRefusal, revertTarget } from "../../src/node-revert.ts";
import type { SiteGraphStore } from "../../src/store.ts";
import { type Pair, person, robot, type World } from "./world.ts";

/** An operation: what it did, or undefined when there was nothing to do it on. */
export type Op = (w: World, p: Pair, siteId: string) => Promise<string | undefined>;

export const publishOf = async (p: Pair, siteId: string): Promise<string> => {
  const snap = await p.store.createSnapshot(siteId, { actor: person, reason: "publish" });
  await p.store.publish(await p.site(siteId), snap.id);
  return snap.id;
};

/** What an agent's edit does after its write; a person's save in Studio takes no snapshot. */
async function maybeSnapshot(w: World, p: Pair, siteId: string): Promise<string> {
  if (!w.chance(0.25)) return "no snapshot";
  const s = await p.snap(siteId, { actor: robot, reason: "agentMutation" });
  return s.id;
}

const createPage: Op = async (w, p, siteId) => {
  const word = w.word();
  const site = await p.site(siteId);
  const { page } = await p.store.createPage(site, {
    siteId,
    path: `/${word}`,
    title: `Page ${word}`,
    locale: site.defaultLocale,
    status: w.chance(0.7) ? "published" : "draft",
    sections: [{ id: "sec_01HZX8K3QHRO", kind: "hero", heading: word }],
  });
  return `${page.id}, ${await maybeSnapshot(w, p, siteId)}`;
};

const createEntry: Op = async (w, p, siteId) => {
  const news = await p.store.getTermBySlug(siteId, "category", "news");
  const word = w.word();
  const entry = await p.store.createContentEntry({
    siteId,
    collection: "posts",
    slug: word,
    locale: (await p.site(siteId)).defaultLocale,
    status: news && w.chance(0.7) ? "published" : "draft",
    title: `Entry ${word}`,
    body: { format: "markdown", value: `The text of ${word}.` },
    fields: {},
    tags: [],
    ...(news ? { terms: { category: { ids: [news.id], primary: news.id } } } : {}),
    author: person,
  });
  return `${entry.id}, ${await maybeSnapshot(w, p, siteId)}`;
};

/** A random page or entry, as it is now. */
export async function anyNode(
  w: World,
  p: Pair,
  siteId: string,
): Promise<
  { kind: "page"; node: Page } | { kind: "contentEntry"; node: ContentEntry } | undefined
> {
  const pages = (await p.store.listPages(siteId)).map((node) => ({ kind: "page" as const, node }));
  const entries = (await p.store.listContentEntries(siteId)).map((node) => ({
    kind: "contentEntry" as const,
    node,
  }));
  return w.pick([...pages, ...entries]);
}

export async function edit(
  w: World,
  p: Pair,
  siteId: string,
  id?: string,
  /** Whose store writes it; without one the mark names nobody. */
  store: SiteGraphStore = p.store,
): Promise<string | undefined> {
  const at = id ? await byId(p, id) : await anyNode(w, p, siteId);
  if (!at) return undefined;
  const title = `${at.kind === "page" ? "Page" : "Entry"} ${w.word()}`;
  if (at.kind === "page") await store.updatePage({ ...at.node, title });
  else await store.updateContentEntry({ ...at.node, title });
  return `${at.node.id} "${title}"`;
}

export async function byId(p: Pair, id: string) {
  const page = await p.store.getPage(id);
  if (page) return { kind: "page" as const, node: page };
  const entry = await p.store.getContentEntry(id);
  return entry && { kind: "contentEntry" as const, node: entry };
}

const save: Op = (w, p, siteId) => edit(w, p, siteId);

const agentEdit: Op = async (w, p, siteId) => {
  const did = await edit(w, p, siteId);
  if (!did) return undefined;
  const s = await p.snap(siteId, { actor: robot, reason: "agentMutation" });
  return `${did}, ${s.id}`;
};

const remove: Op = async (w, p, siteId) => {
  const at = await anyNode(w, p, siteId);
  if (!at || (at.kind === "page" && at.node.path === "/")) return undefined;
  if (at.kind === "page") await p.store.deletePage(await p.site(siteId), at.node);
  else await p.store.deleteContentEntry(at.node);
  return `${at.node.id}, ${await maybeSnapshot(w, p, siteId)}`;
};

/** A site setting: the site node itself gets a new version. */
const settings: Op = async (w, p, siteId) => {
  const name = `Site ${w.word()}`;
  await p.store.updateSite({ ...(await p.site(siteId)), name });
  return name;
};

const term: Op = async (w, p, siteId) => {
  const news = await p.store.getTermBySlug(siteId, "category", "news");
  if (!news) return undefined;
  const { defaultLocale } = await p.site(siteId);
  const labels = { ...news.labels, [defaultLocale]: { name: `News ${w.word()}` } };
  await p.store.updateTerm({ ...news, labels });
  return news.id;
};

const snapshot: Op = async (_w, p, siteId) =>
  (await p.store.createSnapshot(siteId, { actor: person, reason: "manual" })).id;

const publish: Op = (_w, p, siteId) => publishOf(p, siteId);

const rollback: Op = async (w, p, siteId) => {
  const site = await p.site(siteId);
  if (!site.publishedSnapshotId) return undefined;
  const chain: string[] = [];
  let at = (await p.store.snapshotRefs.header(site.publishedSnapshotId))?.parentId;
  while (at) {
    chain.push(at);
    at = (await p.store.snapshotRefs.header(at))?.parentId;
  }
  const target = w.pick(chain);
  if (!target) return undefined;
  const { squashedInto } = (await p.store.snapshotRefs.header(target)) ?? {};
  const confirm = squashedInto ? { confirmSquashedInto: squashedInto } : undefined;
  const { snapshot: s } = await p.store.rollback(site, target, person, confirm);
  return `to ${squashedInto ?? target}, ${s.id}`;
};

/** `revert_node`: a version from the node's history, back into the working copy. */
const revert: Op = async (w, p, siteId) => {
  const at = await anyNode(w, p, siteId);
  if (!at) return undefined;
  const { entries } = await nodeHistory(p.store.sql, siteId, at.node.id, { limit: 200 });
  const row = w.pick(entries.filter((e) => e.change !== "removed"));
  if (!row) return undefined;
  const target = await revertTarget(p.store, {
    siteId,
    nodeId: at.node.id,
    hash: row.hash,
    rev: at.node.rev,
  });
  if (isRevertRefusal(target)) throw new Error(`revert refused: ${target.message}`);
  if (target.kind === "page") await p.store.updatePage(target.body);
  else await p.store.updateContentEntry(target.body);
  return `${at.node.id} to ${row.hash.slice(0, 8)}, ${await maybeSnapshot(w, p, siteId)}`;
};

/** A Turkish version of a page or entry in the same site, or a new version of the one there is. */
const translate: Op = async (w, p, siteId) => {
  let site = await p.site(siteId);
  if (!site.locales.includes("tr"))
    site = await p.store.updateSite({ ...site, locales: [...site.locales, "tr"] });
  const at = await anyNode(w, p, siteId);
  if (!at || at.node.locale !== site.defaultLocale) return undefined;
  const { kind, node } = at;
  const group = node.translation?.group ?? node.id;
  const members = await p.store.translationGroup(site, group);
  const there = members.members.find((m) => m.locale === "tr");
  if (there) return edit(w, p, siteId, there.id);
  const hash = members.members.find((m) => m.id === node.id)?.hash as string;
  const translation = {
    group,
    method: "human" as const,
    layout: "linked" as const,
    source: { id: node.id, locale: node.locale, rev: node.rev, hash },
  };
  const title = `Çeviri ${w.word()}`;
  const { id: _i, rev: _r, createdAt: _c, updatedAt: _u, schemaVersion: _s, ...rest } = node;
  const copy = { ...rest, locale: "tr", status: "draft" as const, title, translation };
  if (kind === "page") {
    const made = await p.store.createPage(site, copy as never);
    return `${made.page.id} of ${node.id}`;
  }
  return `${(await p.store.createContentEntry(copy as never)).id} of ${node.id}`;
};

/** RFC-0034 §6: a language edition, a second site of the installation (once per installation). */
const edition: Op = async (w, p, siteId) => {
  if (p.sites.length > 1) return undefined;
  const slug = `edition-${w.word()}`;
  const made = await createEdition(p.store, { fromSiteId: siteId, name: slug, slug, locale: "de" });
  p.sites.push(made.site.id);
  return `${made.site.id}, ${made.pages} pages, ${await maybeSnapshot(w, p, made.site.id)}`;
};

export const CONTENT_OPS: Record<string, { weight: number; run: Op }> = {
  createPage: { weight: 3, run: createPage },
  createEntry: { weight: 4, run: createEntry },
  save: { weight: 14, run: save },
  agentEdit: { weight: 4, run: agentEdit },
  delete: { weight: 3, run: remove },
  settings: { weight: 1, run: settings },
  term: { weight: 1, run: term },
  snapshot: { weight: 3, run: snapshot },
  publish: { weight: 5, run: publish },
  rollback: { weight: 2, run: rollback },
  revert: { weight: 4, run: revert },
  translate: { weight: 3, run: translate },
  edition: { weight: 1, run: edition },
};

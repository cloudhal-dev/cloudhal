const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // Crockford base32, matches /[A-Za-z0-9]/

/** Generates a prefixed id such as `page_01J9X7Q2K4M8N3P6R1S5`. */
export function newId(prefix: string, length = 20): string {
  if (!/^[a-z]+$/.test(prefix)) throw new Error(`invalid id prefix "${prefix}"`);
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) out += ALPHABET[b % 32];
  return `${prefix}_${out}`;
}

export const ID_PREFIX = {
  project: "proj",
  site: "site",
  page: "page",
  section: "sec",
  contentEntry: "entry",
  taxonomy: "tax",
  term: "term",
  redirect: "redir",
  /** RFC-0003 menus and their items. */
  menu: "menu",
  menuItem: "item",
  /** RFC-0004 media files. */
  asset: "asset",
  /** RFC-0033 translation glossary (one per site). */
  glossary: "gloss",
  /** RFC-0004 §5.5 single-use upload tickets (`media_uploads.id`). */
  upload: "upl",
  snapshot: "snap",
  user: "user",
  agent: "agent",
  system: "sys",
  /** Governance operations (`op_guards.op_id`, `GovernanceResult.opId`). */
  operation: "op",
  /** RFC-0014 body blocks (`BodyBlock.id`). */
  block: "blk",
  /** RFC-0019 §2 correction notices (`ContentEntry.corrections[].id`). */
  correction: "crx",
  /** RFC-0014 body proposals (`body_proposals.id`). */
  proposal: "prop",
  /** RFC-0058 §6 page proposals (`page_proposals.id`), and the writes one holds. */
  pageProposal: "pprop",
  pagePatch: "ppatch",
} as const;

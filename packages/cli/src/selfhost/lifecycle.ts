/**
 * The bucket's lifecycle rules at start (RFC-0047 §3, #643): incomplete multipart uploads abort
 * after a day, snapshot bundles expire after 30 days (bundle-expiry.ts). A PUT replaces the whole
 * configuration, so the rules are merged into what the bucket has: its own rules are sent back
 * byte for byte, ours are added before its closing tag, and a configuration this cannot read
 * safely is left alone. Each missing rule is its own PUT, so a store that refuses one kind still
 * gets the other. The store's answer is external input (AGENTS.md rule 13): read with `indexOf`
 * scanners only. Node built-ins only (main.ts).
 */
import { createHash } from "node:crypto";
import { ABORT_MPU_RULE, ABORT_MPU_RULE_ID, type S3Target, s3Request } from "./s3.ts";
import { decodeXml, xmlTags } from "./s3-list.ts";

export interface LifecycleRule {
  readonly id: string;
  /** The `<Rule>…</Rule>` element. */
  readonly xml: string;
  /** Whether a configuration covers it without a rule of this id (the operator's own). */
  readonly covered?: (doc: string) => boolean;
}

/** Any rule that aborts incomplete uploads will do. */
export const ABORT_MPU: LifecycleRule = {
  id: ABORT_MPU_RULE_ID,
  xml: ABORT_MPU_RULE,
  covered: (doc) => doc.includes("<AbortIncompleteMultipartUpload>"),
};

const CLOSE = "</LifecycleConfiguration>";

/**
 * `doc` with `rule` added before its closing tag; a new configuration when `doc` is absent or
 * holds no rule (an empty or self-closing one); `undefined` when it has rules but no closing tag
 * this can find, so it is never rewritten blind.
 */
export function withRule(doc: string | undefined, rule: string): string | undefined {
  const fresh = `<LifecycleConfiguration>${rule}${CLOSE}`;
  if (doc === undefined) return fresh;
  const at = doc.lastIndexOf(CLOSE);
  if (at !== -1) return `${doc.slice(0, at)}${rule}${doc.slice(at)}`;
  return doc.includes("<Rule>") ? undefined : fresh;
}

const covers = (doc: string, rule: LifecycleRule) =>
  xmlTags(doc, "ID").some((id) => decodeXml(id).trim() === rule.id) ||
  (rule.covered?.(doc) ?? false);

async function putLifecycle(t: S3Target, doc: string): Promise<boolean> {
  const put = await s3Request(t, "PUT", "", {
    query: { lifecycle: "" },
    headers: {
      "content-md5": createHash("md5").update(doc).digest("base64"),
      "content-type": "application/xml",
    },
    body: doc,
  });
  return put.status === 200 || put.status === 204;
}

export interface LifecycleResult {
  /** Ids of the rules this call wrote. */
  readonly added: string[];
  /** Ids of the missing rules the store refused, or that could not be merged. */
  readonly refused: string[];
}

/** Adds the `rules` the bucket lacks; nothing in either list means every rule was there. */
export async function ensureLifecycle(
  t: S3Target,
  rules: readonly LifecycleRule[],
): Promise<LifecycleResult> {
  const current = await s3Request(t, "GET", "", { query: { lifecycle: "" } });
  if (current.status !== 200 && current.status !== 404)
    return { added: [], refused: rules.map((r) => r.id) };
  let doc = current.status === 200 ? current.text : undefined;
  const added: string[] = [];
  const refused: string[] = [];
  for (const rule of rules) {
    if (doc !== undefined && covers(doc, rule)) continue;
    const next = withRule(doc, rule.xml);
    if (next !== undefined && (await putLifecycle(t, next))) {
      doc = next;
      added.push(rule.id);
    } else refused.push(rule.id);
  }
  return { added, refused };
}

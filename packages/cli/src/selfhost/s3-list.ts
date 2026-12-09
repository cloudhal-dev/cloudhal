/**
 * ListObjectsV2 for the self-host image's small S3 client (s3.ts), paged with continuation
 * tokens. The store's answers are external input (AGENTS.md rule 13): they are read with `indexOf`
 * scanners only, never a regular expression. Node built-ins only (main.ts).
 */
import { type S3Target, s3Request, xmlTag } from "./s3.ts";

/** The text of every `<name>…</name>` in `xml`, in order (one forward scan). */
export function xmlTags(xml: string, name: string): string[] {
  const open = `<${name}>`;
  const close = `</${name}>`;
  const out: string[] = [];
  let at = 0;
  for (;;) {
    const start = xml.indexOf(open, at);
    if (start === -1) return out;
    const end = xml.indexOf(close, start + open.length);
    if (end === -1) return out;
    out.push(xml.slice(start + open.length, end));
    at = end + close.length;
  }
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

/** XML's five named entities and numeric references decoded; anything else is kept as it is. */
export function decodeXml(text: string): string {
  let out = "";
  let at = 0;
  for (;;) {
    const amp = text.indexOf("&", at);
    if (amp === -1) return out + text.slice(at);
    out += text.slice(at, amp);
    const semi = text.indexOf(";", amp + 1);
    // An entity name is short: a missing or far `;` is a literal `&`.
    if (semi === -1 || semi - amp > 10) {
      out += "&";
      at = amp + 1;
      continue;
    }
    const name = text.slice(amp + 1, semi);
    const code =
      name.startsWith("#x") || name.startsWith("#X")
        ? Number.parseInt(name.slice(2), 16)
        : name.startsWith("#")
          ? Number.parseInt(name.slice(1), 10)
          : Number.NaN;
    const named = ENTITIES[name];
    if (named !== undefined) out += named;
    else if (Number.isInteger(code) && code >= 0 && code <= 0x10ffff)
      out += String.fromCodePoint(code);
    else out += text.slice(amp, semi + 1);
    at = semi + 1;
  }
}

/** Raised for a listing the store refused; `code` is S3's error code when it sent one. */
export class ListError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  constructor(status: number, code: string | undefined) {
    super(`listing the bucket answered ${status}${code ? ` ${code}` : ""}`);
    this.status = status;
    this.code = code;
  }
}

/**
 * The text of every ListObjectsV2 page under `prefix` (the store's page size, at most 1000).
 * Throws `ListError` on any answer but 200, and when a truncated page carries no continuation
 * token.
 */
async function* listPages(t: S3Target, prefix: string): AsyncGenerator<string> {
  let token: string | undefined;
  for (;;) {
    const query: Record<string, string> = { "list-type": "2", prefix };
    if (token !== undefined) query["continuation-token"] = token;
    const r = await s3Request(t, "GET", "", { query });
    if (r.status !== 200) throw new ListError(r.status, xmlTag(r.text, "Code"));
    yield r.text;
    if (xmlTag(r.text, "IsTruncated")?.trim() !== "true") return;
    const next = xmlTag(r.text, "NextContinuationToken");
    if (next === undefined || next === "")
      throw new Error("the store truncated a listing without a continuation token");
    token = decodeXml(next);
  }
}

/** Every key under `prefix`, a page at a time (see `listPages`). */
export async function* listKeys(t: S3Target, prefix: string): AsyncGenerator<string> {
  for await (const page of listPages(t, prefix))
    for (const key of xmlTags(page, "Key")) yield decodeXml(key);
}

export interface ListedObject {
  readonly key: string;
  /** `LastModified` as the store wrote it (ISO 8601), or `undefined` when it sent none. */
  readonly lastModified: string | undefined;
}

/** Every object under `prefix` with its `LastModified`, a page at a time (see `listPages`). */
export async function* listObjects(t: S3Target, prefix: string): AsyncGenerator<ListedObject> {
  for await (const page of listPages(t, prefix))
    for (const entry of xmlTags(page, "Contents")) {
      const key = xmlTag(entry, "Key");
      if (key !== undefined)
        yield { key: decodeXml(key), lastModified: xmlTag(entry, "LastModified")?.trim() };
    }
}

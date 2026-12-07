/**
 * RFC-0053 §3 step 3 (open question 4): a post's body is urlencoded or JSON (multipart is `415`),
 * at most 64 KiB raw, read with a hard stop, strict UTF-8, at most 38 keys (30 fields, the seven
 * envelope keys and the honeypot, `ENVELOPE_KEYS`) and 16 KiB of decoded text in all. Unlike a
 * comment's, a form's urlencoded body may repeat a key: a CheckboxGroup posts one pair per ticked
 * box. Worker-safe.
 */
import type { RawAnswer } from "./values.ts";

export const MAX_FORM_BODY_BYTES = 64 * 1024;
export const MAX_FORM_TEXT = 16 * 1024;
export const MAX_FORM_KEYS = 38;
/** The most values one repeated key may carry (a CheckboxGroup's options). */
export const MAX_REPEATS = 50;

export type BodyError = "unsupported_media_type" | "too_large" | "invalid";

export type FormBodyRead =
  | { readonly ok: true; readonly fields: Record<string, RawAnswer>; readonly form: boolean }
  | {
      readonly ok: false;
      readonly status: number;
      readonly error: BodyError;
      readonly form: boolean;
    };

async function readCapped(
  body: ReadableStream<Uint8Array> | null,
  max: number,
): Promise<Uint8Array | undefined> {
  if (!body) return new Uint8Array(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      return undefined;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  return bytes;
}

/** Decoded text of one answer, for the 16 KiB total. */
function textSize(v: unknown): number {
  if (typeof v === "string") return v.length;
  if (Array.isArray(v)) return v.reduce((n: number, x) => n + textSize(x), 0);
  return 0;
}

function fromForm(text: string): Record<string, RawAnswer> | undefined {
  const fields: Record<string, RawAnswer> = Object.create(null);
  for (const [k, v] of new URLSearchParams(text)) {
    const known = fields[k];
    if (known === undefined) fields[k] = v;
    else if (typeof known === "string") fields[k] = [known, v];
    else if (Array.isArray(known) && known.length < MAX_REPEATS) fields[k] = [...known, v];
    else return undefined;
  }
  return fields;
}

/** A JSON answer: a string, a finite number, a boolean, `null`, or a list of strings. */
function isAnswer(v: unknown): v is RawAnswer {
  if (v === null || typeof v === "string" || typeof v === "boolean") return true;
  if (typeof v === "number") return Number.isFinite(v);
  return Array.isArray(v) && v.length <= MAX_REPEATS && v.every((x) => typeof x === "string");
}

function fromJson(text: string): Record<string, RawAnswer> | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
  const fields: Record<string, RawAnswer> = Object.create(null);
  for (const [k, v] of Object.entries(parsed)) {
    if (!isAnswer(v)) return undefined;
    fields[k] = v;
  }
  return fields;
}

/** Reads and decodes a form post's body (step 3). */
export async function readFormBody(request: Request): Promise<FormBodyRead> {
  const type = (request.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
  const form = type === "application/x-www-form-urlencoded";
  if (!form && type !== "application/json")
    return { ok: false, status: 415, error: "unsupported_media_type", form: false };
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d{1,12}$/.test(declared) || Number(declared) > MAX_FORM_BODY_BYTES))
    return { ok: false, status: 413, error: "too_large", form };
  const bytes = await readCapped(request.body, MAX_FORM_BODY_BYTES);
  if (!bytes) return { ok: false, status: 413, error: "too_large", form };
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return { ok: false, status: 400, error: "invalid", form };
  }
  const fields = form ? fromForm(text) : fromJson(text);
  if (!fields) return { ok: false, status: 400, error: "invalid", form };
  const keys = Object.keys(fields);
  if (keys.length > MAX_FORM_KEYS) return { ok: false, status: 400, error: "invalid", form };
  if (keys.reduce((n, k) => n + k.length + textSize(fields[k]), 0) > MAX_FORM_TEXT)
    return { ok: false, status: 413, error: "too_large", form };
  return { ok: true, fields, form };
}

/**
 * RFC-0053 §2–§3 step 8: a post's answers checked against the published `FormSpec`. Text is
 * NFC-normalised and trimmed and loses control characters (a TextArea keeps its line breaks);
 * every check is a bounded loop or an anchored pattern over a length-checked value (hard rule 13).
 * A refusal names fields and codes only, never a value. Pure and Worker-safe.
 */
import type { FormValue } from "@cloudhal/core-contracts";
import { isDay } from "@cloudhal/core-ts/blocks";
import { isSurfaceEmail } from "@cloudhal/core-ts/surfaces";
import { DEFAULT_MAX, type FieldSpec, type FormSpec } from "./spec.ts";

export type FieldCode =
  | "required"
  | "too_short"
  | "too_long"
  | "invalid"
  | "not_an_option"
  | "too_few"
  | "too_many"
  | "out_of_range";

export interface FieldProblem {
  readonly name: string;
  readonly code: FieldCode;
}

/** A raw answer: a form post gives strings (a CheckboxGroup several), JSON may give more. */
export type RawAnswer = string | readonly string[] | boolean | number | null | undefined;

export type ValuesCheck =
  | { readonly ok: true; readonly values: FormValue[]; readonly text: string }
  | { readonly ok: false; readonly fields: FieldProblem[] };

/** The longest text any field takes, whatever it sets. */
export const HARD_TEXT_MAX = 10_000;

/** NFC, `\r\n` → `\n`, control characters dropped (line breaks kept when `lines`), trimmed. */
export function cleanText(raw: string, lines: boolean): string {
  const nfc = raw.normalize("NFC");
  let out = "";
  for (let i = 0; i < nfc.length; i++) {
    const c = nfc.charCodeAt(i);
    if (c === 0x0d) {
      if (lines && nfc.charCodeAt(i + 1) !== 0x0a) out += "\n";
      continue;
    }
    if (c === 0x0a) {
      out += lines ? "\n" : " ";
      continue;
    }
    if (c < 0x20 || c === 0x7f || (c >= 0x80 && c < 0xa0)) continue;
    out += nfc[i];
  }
  return out.trim();
}

/** Digits, spaces and `+()-.`, 3–32 characters, at least three digits (a character loop). */
export function isPhone(v: string): boolean {
  if (v.length < 3 || v.length > DEFAULT_MAX.tel) return false;
  let digits = 0;
  for (let i = 0; i < v.length; i++) {
    const c = v[i] as string;
    if (c >= "0" && c <= "9") digits++;
    else if (!" +()-.".includes(c)) return false;
  }
  return digits >= 3;
}

/** An absolute `https:` URL with a host, at most 2048 characters. */
export function isHttpsUrl(v: string): boolean {
  if (v.length > DEFAULT_MAX.url || !v.startsWith("https://")) return false;
  try {
    const u = new URL(v);
    return (
      u.protocol === "https:" && u.hostname.length > 0 && u.username === "" && u.password === ""
    );
  } catch {
    return false;
  }
}

const one = (raw: RawAnswer): string | undefined => {
  if (typeof raw === "string") return raw;
  if (typeof raw === "number" && Number.isFinite(raw)) return String(raw);
  if (Array.isArray(raw) && raw.length === 1 && typeof raw[0] === "string") return raw[0];
  return undefined;
};

type Checked = { value: FormValue } | { code: FieldCode } | { empty: true };

function textValue(f: FieldSpec, raw: RawAnswer): Checked {
  const s = one(raw);
  if (s === undefined)
    return raw === undefined || raw === null ? { empty: true } : { code: "invalid" };
  if (s.length > HARD_TEXT_MAX * 2) return { code: "too_long" };
  const v = cleanText(s, f.kind === "long");
  if (v === "") return { empty: true };
  const max = Math.min(
    f.maxLength ?? DEFAULT_MAX[f.kind as keyof typeof DEFAULT_MAX] ?? DEFAULT_MAX.text,
    HARD_TEXT_MAX,
  );
  if (v.length > max) return { code: "too_long" };
  if (f.minLength !== undefined && v.length < f.minLength) return { code: "too_short" };
  const base = { name: f.name, label: f.label };
  if (f.kind === "email")
    return isSurfaceEmail(v)
      ? { value: { kind: "personal", type: "email", ...base, value: v } }
      : { code: "invalid" };
  if (f.kind === "tel")
    return isPhone(v)
      ? { value: { kind: "personal", type: "tel", ...base, value: v } }
      : { code: "invalid" };
  if (f.kind === "url" && !isHttpsUrl(v)) return { code: "invalid" };
  return { value: { kind: "text", ...base, value: v } };
}

function numberValue(f: FieldSpec, raw: RawAnswer): Checked {
  const s = one(raw)?.trim();
  if (s === undefined || s === "")
    return raw === undefined || raw === null || s === "" ? { empty: true } : { code: "invalid" };
  if (s.length > 32 || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d{1,3})?$/.test(s))
    return { code: "invalid" };
  const n = Number(s);
  if (!Number.isFinite(n) || Math.abs(n) > 1e15) return { code: "invalid" };
  if ((typeof f.min === "number" && n < f.min) || (typeof f.max === "number" && n > f.max))
    return { code: "out_of_range" };
  return { value: { kind: "number", name: f.name, label: f.label, value: n } };
}

function dateValue(f: FieldSpec, raw: RawAnswer): Checked {
  const s = one(raw)?.trim();
  if (s === undefined || s === "")
    return raw === undefined || raw === null || s === "" ? { empty: true } : { code: "invalid" };
  if (!isDay(s)) return { code: "invalid" };
  if ((typeof f.min === "string" && s < f.min) || (typeof f.max === "string" && s > f.max))
    return { code: "out_of_range" };
  return { value: { kind: "date", name: f.name, label: f.label, value: s } };
}

function choiceValue(f: FieldSpec, raw: RawAnswer): Checked {
  const options = f.options ?? [];
  const list =
    raw === undefined || raw === null
      ? []
      : typeof raw === "string"
        ? [raw]
        : Array.isArray(raw)
          ? raw
          : undefined;
  if (!list || list.some((x) => typeof x !== "string")) return { code: "invalid" };
  const picked = [...new Set(list.filter((x) => x !== ""))];
  if (picked.length === 0) return { empty: true };
  if (picked.some((x) => !options.includes(x))) return { code: "not_an_option" };
  if (f.kind === "choice" && picked.length > 1) return { code: "too_many" };
  if (f.maxItems !== undefined && picked.length > f.maxItems) return { code: "too_many" };
  if (f.minItems !== undefined && picked.length < f.minItems) return { code: "too_few" };
  // in the published option order, whatever order the browser sent them in
  const values = options.filter((o) => picked.includes(o));
  return { value: { kind: "choices", name: f.name, label: f.label, values } };
}

const TRUE = new Set(["on", "true", "1", "yes"]);

function flagValue(f: FieldSpec, raw: RawAnswer): Checked {
  const s = typeof raw === "boolean" ? raw : one(raw);
  if (s === undefined || s === null || s === false || s === "")
    return f.required
      ? { code: "required" }
      : { value: { kind: "flag", name: f.name, label: f.label, value: false } };
  if (s === true || TRUE.has(String(s).toLowerCase()))
    return { value: { kind: "flag", name: f.name, label: f.label, value: true } };
  return { code: "invalid" };
}

const CHECKS: Readonly<Record<FieldSpec["kind"], (f: FieldSpec, raw: RawAnswer) => Checked>> = {
  text: textValue,
  long: textValue,
  email: textValue,
  tel: textValue,
  url: textValue,
  number: numberValue,
  date: dateValue,
  choice: choiceValue,
  choices: choiceValue,
  flag: flagValue,
};

/** The text a post's spam rules read: every text answer, one per line. */
function scannedText(values: readonly FormValue[]): string {
  return values
    .map((v) => (v.kind === "text" || v.kind === "personal" ? v.value : ""))
    .filter((t) => t !== "")
    .join("\n");
}

/**
 * Checks `answers` (by field name, envelope keys already taken out) against the spec. Unknown
 * names are refused by the caller before this runs.
 */
export function checkValues(
  spec: FormSpec,
  answers: Readonly<Record<string, RawAnswer>>,
): ValuesCheck {
  const values: FormValue[] = [];
  const fields: FieldProblem[] = [];
  for (const f of spec.fields) {
    const r = CHECKS[f.kind](f, answers[f.name]);
    if ("code" in r) fields.push({ name: f.name, code: r.code });
    else if ("empty" in r) {
      if (f.required) fields.push({ name: f.name, code: "required" });
    } else values.push(r.value);
  }
  return fields.length > 0
    ? { ok: false, fields }
    : { ok: true, values, text: scannedText(values) };
}

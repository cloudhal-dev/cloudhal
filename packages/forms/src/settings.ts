/**
 * Form settings (RFC-0053 §4): per site in `form_settings`. Operational, not graph data: a content
 * rollback never turns forms back on, and `enabled = false` turns the endpoints to 404 at once. A
 * missing row is the defaults: forms off, proof of work, no posts without script (open question 6).
 * This module holds the types and the pure rules; `@cloudhal/forms/sql` reads and writes the row
 * (CAS on `rev`).
 */
import { CommentSettingsError, normalizeWordList } from "@cloudhal/comments";
import { FormSettingsError } from "./errors.ts";

export type FormProtection = "pow" | "turnstile";

/** Stage C's notifications (RFC-0053 §7); stored now so the row's shape does not change. */
export interface FormNotify {
  /** Member user ids mailed about new submissions; never an address taken from a form. */
  readonly members: readonly string[];
  /** Include non-personal values in the mail. */
  readonly includeValues: boolean;
}

export interface FormSettings {
  readonly siteId: string;
  /** Posts accepted on the site's published Forms. */
  readonly enabled: boolean;
  readonly protection: FormProtection;
  /** Public Turnstile widget key (the secret is in `form_secrets`). */
  readonly turnstileSiteKey: string | null;
  /** Accept posts without script (no proof); they are stored `held`. */
  readonly allowWithoutScript: boolean;
  /** Stored submissions per UTC day, for the site and for each form. */
  readonly dailyCap: number;
  /** Days a submission is kept (`held` and `spam` ones at most `HELD_DAYS`). */
  readonly retentionDays: number;
  /** A post with one of these words is stored as `spam`. */
  readonly blockedWords: readonly string[];
  readonly notify: FormNotify;
  /** `0` and `updatedAt: null` when no row is stored (the defaults apply). */
  readonly rev: number;
  readonly updatedAt: string | null;
  readonly updatedBy: string | null;
}

export type FormSettingsInput = Partial<
  Omit<FormSettings, "siteId" | "rev" | "updatedAt" | "updatedBy" | "notify">
> & { readonly notify?: Partial<FormNotify> };

export const DEFAULT_DAILY_CAP = 500;
export const MAX_DAILY_CAP = 100_000;
export const DEFAULT_RETENTION_DAYS = 90;
export const MAX_RETENTION_DAYS = 730;
/** `held` and `spam` submissions are deleted after this many days. */
export const HELD_DAYS = 30;
/** `ip_hmac` and `challenge_id` are cleared after this many days. */
export const CLIENT_DATA_DAYS = 30;
export const MAX_NOTIFY_MEMBERS = 20;

const SITE_KEY = /^[A-Za-z0-9_-]{1,128}$/;
const MEMBER_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function defaultFormSettings(siteId: string): FormSettings {
  return {
    siteId,
    enabled: false,
    protection: "pow",
    turnstileSiteKey: null,
    allowWithoutScript: false,
    dailyCap: DEFAULT_DAILY_CAP,
    retentionDays: DEFAULT_RETENTION_DAYS,
    blockedWords: [],
    notify: { members: [], includeValues: false },
    rev: 0,
    updatedAt: null,
    updatedBy: null,
  };
}

const KNOWN = new Set([
  "enabled",
  "protection",
  "turnstileSiteKey",
  "allowWithoutScript",
  "dailyCap",
  "retentionDays",
  "blockedWords",
  "notify",
]);

const isInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

function bool(input: FormSettingsInput, name: keyof FormSettingsInput, fallback: boolean): boolean {
  const v = input[name];
  if (v === undefined) return fallback;
  if (typeof v !== "boolean") throw new FormSettingsError(`${name} must be true or false`);
  return v;
}

function intIn(name: string, v: unknown, max: number): number {
  if (!isInt(v, 1, max))
    throw new FormSettingsError(`${name} must be a whole number from 1 to ${max}`);
  return v;
}

function notifyOf(current: FormNotify, input: unknown): FormNotify {
  if (input === undefined) return current;
  if (input === null || typeof input !== "object" || Array.isArray(input))
    throw new FormSettingsError("notify must be an object");
  const o = input as Record<string, unknown>;
  for (const k of Object.keys(o))
    if (k !== "members" && k !== "includeValues")
      throw new FormSettingsError(`unknown setting "notify.${k}"`);
  let members = current.members;
  if (o.members !== undefined) {
    if (!Array.isArray(o.members) || o.members.length > MAX_NOTIFY_MEMBERS)
      throw new FormSettingsError(
        `notify.members is a list of at most ${MAX_NOTIFY_MEMBERS} members`,
      );
    for (const m of o.members)
      if (typeof m !== "string" || !MEMBER_ID.test(m))
        throw new FormSettingsError("notify.members holds member ids");
    members = [...new Set(o.members as string[])];
  }
  const includeValues = o.includeValues ?? current.includeValues;
  if (typeof includeValues !== "boolean")
    throw new FormSettingsError("notify.includeValues must be true or false");
  return { members, includeValues };
}

function wordsOf(current: readonly string[], input: unknown): readonly string[] {
  if (input === undefined) return current;
  try {
    return normalizeWordList("blockedWords", input);
  } catch (e) {
    if (e instanceof CommentSettingsError) throw new FormSettingsError(e.message);
    throw e;
  }
}

/**
 * Applies a patch to the current settings and checks the result. Throws `FormSettingsError` for
 * anything outside the allowed values; unknown keys are refused so a typo is not silently dropped.
 */
export function applyFormSettingsInput(
  current: FormSettings,
  input: FormSettingsInput,
): FormSettings {
  if (input === null || typeof input !== "object" || Array.isArray(input))
    throw new FormSettingsError("settings must be an object");
  for (const k of Object.keys(input))
    if (!KNOWN.has(k)) throw new FormSettingsError(`unknown setting "${k}"`);
  const protection = input.protection ?? current.protection;
  if (protection !== "pow" && protection !== "turnstile")
    throw new FormSettingsError('protection must be "pow" or "turnstile"');
  const turnstileSiteKey =
    input.turnstileSiteKey === undefined ? current.turnstileSiteKey : input.turnstileSiteKey;
  if (
    turnstileSiteKey !== null &&
    (typeof turnstileSiteKey !== "string" || !SITE_KEY.test(turnstileSiteKey))
  )
    throw new FormSettingsError("turnstileSiteKey must be a Turnstile site key");
  if (protection === "turnstile" && turnstileSiteKey === null)
    throw new FormSettingsError("Turnstile needs its site key");
  return {
    ...current,
    enabled: bool(input, "enabled", current.enabled),
    protection,
    turnstileSiteKey,
    allowWithoutScript: bool(input, "allowWithoutScript", current.allowWithoutScript),
    dailyCap: intIn("dailyCap", input.dailyCap ?? current.dailyCap, MAX_DAILY_CAP),
    retentionDays: intIn(
      "retentionDays",
      input.retentionDays ?? current.retentionDays,
      MAX_RETENTION_DAYS,
    ),
    blockedWords: wordsOf(current.blockedWords, input.blockedWords),
    notify: notifyOf(current.notify, input.notify),
  };
}

/**
 * Form settings (RFC-0053 §4, RFC-0057 §3): per site in `form_settings`. Operational, not graph
 * data: a content rollback never turns forms back on or changes where posts go, and
 * `enabled = false` turns the endpoints to 404 at once. A missing row is the defaults: forms off,
 * proof of work, no posts without script, no destinations.
 * This module holds the types and the pure rules; `@cloudhal/forms/sql` reads and writes the row
 * (CAS on `rev`).
 */
import { CommentSettingsError, normalizeWordList } from "@cloudhal/comments";
import {
  checkDestinations,
  type DestinationCheckOptions,
  type FormDestination,
} from "./destinations.ts";
import { FormSettingsError } from "./errors.ts";

export type FormProtection = "pow" | "turnstile";

export interface FormSettings {
  readonly siteId: string;
  /** Posts accepted on the site's published Forms. */
  readonly enabled: boolean;
  readonly protection: FormProtection;
  /** Public Turnstile widget key (the secret is in `form_secrets`). */
  readonly turnstileSiteKey: string | null;
  /** Accept posts without script (no proof); they are delivered with the `no-script` label. */
  readonly allowWithoutScript: boolean;
  /** A post with one of these words gets the success answer and goes nowhere (RFC-0057 §5). */
  readonly blockedWords: readonly string[];
  /** Where posts go: at most five (RFC-0057 §3). */
  readonly destinations: readonly FormDestination[];
  /** Posts per client per minute, across the site's Forms. */
  readonly rate: number;
  /** `0` and `updatedAt: null` when no row is stored (the defaults apply). */
  readonly rev: number;
  readonly updatedAt: string | null;
  readonly updatedBy: string | null;
}

export type FormSettingsInput = Partial<
  Omit<FormSettings, "siteId" | "rev" | "updatedAt" | "updatedBy" | "destinations">
> & {
  /** The whole list; entries without an `id` get a fresh one. */
  readonly destinations?: readonly unknown[];
};

export const DEFAULT_RATE = 5;
export const MAX_RATE = 60;

const SITE_KEY = /^[A-Za-z0-9_-]{1,128}$/;

export function defaultFormSettings(siteId: string): FormSettings {
  return {
    siteId,
    enabled: false,
    protection: "pow",
    turnstileSiteKey: null,
    allowWithoutScript: false,
    blockedWords: [],
    destinations: [],
    rate: DEFAULT_RATE,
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
  "blockedWords",
  "destinations",
  "rate",
]);

function bool(input: FormSettingsInput, name: keyof FormSettingsInput, fallback: boolean): boolean {
  const v = input[name];
  if (v === undefined) return fallback;
  if (typeof v !== "boolean") throw new FormSettingsError(`${name} must be true or false`);
  return v;
}

function rateOf(v: unknown): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > MAX_RATE)
    throw new FormSettingsError(`rate must be a whole number from 1 to ${MAX_RATE}`);
  return v;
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
  options: DestinationCheckOptions = {},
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
    blockedWords: wordsOf(current.blockedWords, input.blockedWords),
    destinations:
      input.destinations === undefined
        ? current.destinations
        : checkDestinations(input.destinations, options),
    rate: input.rate === undefined ? current.rate : rateOf(input.rate),
  };
}

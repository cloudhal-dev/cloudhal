/**
 * Remembered accounts on the signed-out `/login` (#388 step 3, like Cloudflare's login
 * profiles). Opt-in: a member ticks "Remember this account on this device" when signing in, and
 * the login page then lists the account. An entry holds the email, the display name and when it
 * was last used — never a token, a session id, a role or a user id: it is a convenience, not a
 * credential, and sessions stay in HttpOnly cookies.
 *
 * Bounded: at most `MAX_ACCOUNTS` entries per origin (the oldest goes), each dropped after
 * `MAX_AGE_MS` without a sign-in, removed by "Forget" or "Sign out and forget". Every read checks
 * the shape and drops what does not fit; every access is guarded, so the login page works when
 * storage is disabled, full or throws.
 */

/** One `localStorage` key per origin, versioned so a later shape can move on without a migration. */
export const REMEMBERED_ACCOUNTS_KEY = "cloudhal.rememberedAccounts.v1";
export const MAX_ACCOUNTS = 5;
export const MAX_AGE_MS = 30 * 24 * 60 * 60_000;
/** RFC 5321's longest usable address. */
export const MAX_EMAIL_LENGTH = 254;
export const MAX_NAME_LENGTH = 100;
/** A clock a little ahead of the one that wrote the entry is fine; a date far ahead is not. */
const MAX_FUTURE_SKEW_MS = 24 * 60 * 60_000;

export interface RememberedAccount {
  email: string;
  /** Display name from the sign-in response; may be empty. */
  name: string;
  /** Milliseconds since the epoch. */
  lastUsedAt: number;
}

/** The part of `Storage` this module uses; tests pass their own. */
export type AccountStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface StoreOptions {
  /** Defaults to `window.localStorage` (none when it throws). */
  storage?: AccountStorage | undefined;
  /** Defaults to `Date.now()`. */
  now?: number | undefined;
}

function defaultStorage(): AccountStorage | undefined {
  try {
    return globalThis.localStorage ?? undefined;
  } catch {
    return undefined;
  }
}

/** The key emails are compared by. */
export function emailKey(email: string): string {
  return email.trim().toLowerCase();
}

function validEmail(email: unknown): email is string {
  if (typeof email !== "string") return false;
  const trimmed = email.trim();
  if (trimmed.length < 3 || trimmed.length > MAX_EMAIL_LENGTH || trimmed !== email) return false;
  const at = trimmed.indexOf("@");
  return at > 0 && at < trimmed.length - 1 && !hasControl(trimmed);
}

function hasControl(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/** A stored entry, or `undefined` when it is malformed or expired. */
function parseEntry(value: unknown, now: number): RememberedAccount | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const { email, name, lastUsedAt, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length > 0) return undefined;
  if (!validEmail(email)) return undefined;
  if (typeof name !== "string" || name.length > MAX_NAME_LENGTH || hasControl(name)) {
    return undefined;
  }
  if (typeof lastUsedAt !== "number" || !Number.isFinite(lastUsedAt) || lastUsedAt < 0) {
    return undefined;
  }
  if (lastUsedAt > now + MAX_FUTURE_SKEW_MS || now - lastUsedAt > MAX_AGE_MS) return undefined;
  return { email, name, lastUsedAt };
}

/** Newest first, one entry per email (the newest), at most `MAX_ACCOUNTS`. */
function normalize(entries: RememberedAccount[]): RememberedAccount[] {
  const sorted = [...entries].sort((a, b) => b.lastUsedAt - a.lastUsedAt);
  const seen = new Set<string>();
  const out: RememberedAccount[] = [];
  for (const entry of sorted) {
    const key = emailKey(entry.email);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
    if (out.length === MAX_ACCOUNTS) break;
  }
  return out;
}

function load(
  storage: AccountStorage,
  now: number,
): { entries: RememberedAccount[]; raw: string | null } {
  let raw: string | null;
  try {
    raw = storage.getItem(REMEMBERED_ACCOUNTS_KEY);
  } catch {
    return { entries: [], raw: null };
  }
  if (raw === null) return { entries: [], raw };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { entries: [], raw };
  }
  if (!Array.isArray(parsed)) return { entries: [], raw };
  const entries: RememberedAccount[] = [];
  for (const item of parsed.slice(0, MAX_ACCOUNTS * 4)) {
    const entry = parseEntry(item, now);
    if (entry) entries.push(entry);
  }
  return { entries: normalize(entries), raw };
}

/** Writes `entries` (removing the key when empty); `false` when storage refused. */
function save(storage: AccountStorage, entries: RememberedAccount[]): boolean {
  try {
    if (entries.length === 0) storage.removeItem(REMEMBERED_ACCOUNTS_KEY);
    else storage.setItem(REMEMBERED_ACCOUNTS_KEY, JSON.stringify(entries));
    return true;
  } catch {
    return false;
  }
}

function context(options: StoreOptions): { storage: AccountStorage | undefined; now: number } {
  return { storage: options.storage ?? defaultStorage(), now: options.now ?? Date.now() };
}

/**
 * The remembered accounts, newest first. Expired, malformed and duplicate entries are dropped,
 * and the stored list is rewritten without them, so a forgotten email does not linger.
 */
export function readRememberedAccounts(options: StoreOptions = {}): RememberedAccount[] {
  const { storage, now } = context(options);
  if (!storage) return [];
  const { entries, raw } = load(storage, now);
  if (raw !== null && raw !== JSON.stringify(entries)) save(storage, entries);
  return entries;
}

/**
 * Remembers `account` (after a sign-in the member asked to be remembered for) or refreshes its
 * entry: the email matches case-insensitively, the name and `lastUsedAt` are updated. An email
 * that does not fit is not stored; a long name is cut. Returns the list as stored.
 */
export function rememberAccount(
  account: { email: string; name?: string | null | undefined },
  options: StoreOptions = {},
): RememberedAccount[] {
  const { storage, now } = context(options);
  if (!storage) return [];
  const { entries } = load(storage, now);
  const email = account.email.trim();
  if (!validEmail(email)) return entries;
  const key = emailKey(email);
  // A response without a name (an OAuth sign-in answers with where to go) keeps the one known.
  const name =
    cleanName(account.name) || entries.find((e) => emailKey(e.email) === key)?.name || "";
  const next = normalize([
    { email, name, lastUsedAt: now },
    ...entries.filter((e) => emailKey(e.email) !== key),
  ]);
  return save(storage, next) ? next : entries;
}

function cleanName(name: string | null | undefined): string {
  if (typeof name !== "string") return "";
  let out = "";
  for (const ch of name.trim()) {
    const code = ch.charCodeAt(0);
    if (code < 0x20 || code === 0x7f) continue;
    if (out.length + ch.length > MAX_NAME_LENGTH) break;
    out += ch;
  }
  return out;
}

/** Whether `email` is remembered on this device. */
export function isRemembered(email: string, options: StoreOptions = {}): boolean {
  const key = emailKey(email);
  return readRememberedAccounts(options).some((e) => emailKey(e.email) === key);
}

/**
 * Refreshes an entry that is already remembered (a sign-in without ticking the box again); does
 * nothing for an email that is not. Returns whether it was remembered.
 */
export function touchRememberedAccount(
  account: { email: string; name?: string | null | undefined },
  options: StoreOptions = {},
): boolean {
  const opts = { ...options, now: options.now ?? Date.now() };
  if (!isRemembered(account.email, opts)) return false;
  rememberAccount(account, opts);
  return true;
}

/** Forgets `email` on this device. Returns the remaining list. */
export function forgetRememberedAccount(
  email: string,
  options: StoreOptions = {},
): RememberedAccount[] {
  const { storage, now } = context(options);
  if (!storage) return [];
  const { entries } = load(storage, now);
  const key = emailKey(email);
  const next = entries.filter((e) => emailKey(e.email) !== key);
  return save(storage, next) ? next : entries;
}

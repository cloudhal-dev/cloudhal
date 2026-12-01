/**
 * The import pull request's body (issue #112, the Weblate guide §4). Besides the count of keys
 * per language, every changed key in a security namespace is shown in full — English, main's
 * value and Weblate's — so a reviewer reads exactly what sign-in, consent, invitation,
 * membership, approval and agent screens will say before merging. Translations are untrusted, so
 * each value is clipped and fenced (`fenced`): no Markdown, links or @mentions render from it.
 */
import { clip } from "../i18n-exchange/checks.ts";
import { fenced } from "../i18n-exchange/report.ts";

/** Lazy namespaces whose every key is security wording. */
const SECURITY_FILES = new Set(["oauthConsent", "connectedAgents"]);
/** Core-catalog groups that are security wording. */
const SECURITY_CORE = ["agents", "approvals", "auth", "invites", "inviteAccept", "members"];

/** Whether `key` of catalog file `file` (`core`, a namespace, `status`) is security wording. */
export function isSecurityKey(file: string, key: string): boolean {
  if (SECURITY_FILES.has(file)) return true;
  return file === "core" && SECURITY_CORE.some((g) => key === g || key.startsWith(`${g}.`));
}

export interface SecurityChange {
  locale: string;
  file: string;
  key: string;
  english: string;
  before: string | undefined;
  after: string;
}

/** The body's security section stops here; the rest is counted (GitHub caps a body at 65536). */
const SECTION_LIMIT = 40_000;

/** Every changed security key with English, the old and the new value. */
export function securitySection(changes: readonly SecurityChange[]): string[] {
  if (!changes.length) return [];
  const lines = [
    "",
    "### Security wording",
    "",
    "Changed keys in `oauthConsent`, `connectedAgents` and core `agents`, `approvals`, `auth`, `invites`, `inviteAccept`, `members`. Read each one against English before merging.",
  ];
  let size = 0;
  let shown = 0;
  for (const c of changes) {
    const body = [
      `English: ${clip(c.english, 2000)}`,
      `Before:  ${c.before === undefined ? "(none)" : clip(c.before, 2000)}`,
      `After:   ${clip(c.after, 2000)}`,
    ].join("\n");
    const block = ["", `- \`${c.locale}\` · \`${c.file}\` · \`${c.key}\``, "", fenced(body)];
    size += block.join("\n").length;
    if (size > SECTION_LIMIT) break;
    lines.push(...block);
    shown++;
  }
  if (shown < changes.length)
    lines.push(
      "",
      `… and ${changes.length - shown} more changed security keys: read them in the diff.`,
    );
  return lines;
}

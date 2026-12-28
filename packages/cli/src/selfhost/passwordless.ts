/**
 * RFC-0060 P7 (#947): accounts that sign in with passkeys only, and the settings that lock them out:
 * `CLOUDHAL_PASSKEYS=off`, a change of Studio's host, mail switched off. The server cannot stop a
 * setting from changing, so `cloudhal deploy`, `cloudhal doctor --remote`, `cloudhal studio` and
 * the self-host start ask how many accounts it concerns and warn. The answer is counts, never
 * names: Studio's Members page marks the accounts. Imports nothing, like the self-host files that
 * use it.
 */

/** `GET /api/admin/accounts/passwordless`. */
export interface PasswordlessAnswer {
  /** Members without a password. */
  readonly accounts: number;
  /** Of those, the ones no passkey works for with the settings asked about. */
  readonly lockedOut: number;
  /** The Owner has no password, and neither mail nor another Administrator could let them in. */
  readonly ownerAtRisk: boolean;
  /** The host passkeys belong to now; `null` when they are off. */
  readonly rpId: string | null;
}

export interface OperatorTarget {
  readonly adminUrl: string;
  readonly token: string;
  readonly fetch: typeof fetch;
}

/** Settings about to be deployed; left out, the ones the deployment runs with. */
export interface NextSettings {
  /** Studio's next host. */
  readonly rpId?: string;
  readonly mail?: boolean;
}

const isAnswer = (v: unknown): v is PasswordlessAnswer => {
  const a = v as Partial<PasswordlessAnswer> | null;
  return (
    typeof a?.accounts === "number" &&
    typeof a.lockedOut === "number" &&
    typeof a.ownerAtRisk === "boolean"
  );
};

/**
 * Asks a deployment. `undefined` from one older than password-less accounts, which has none.
 * Throws when it cannot be asked.
 */
export async function askPasswordless(
  target: OperatorTarget,
  next: NextSettings = {},
): Promise<PasswordlessAnswer | undefined> {
  const url = new URL("/api/admin/accounts/passwordless", target.adminUrl);
  if (next.rpId !== undefined) url.searchParams.set("rpId", next.rpId);
  if (next.mail !== undefined) url.searchParams.set("mail", next.mail ? "1" : "0");
  const res = await target.fetch(url, { headers: { authorization: `Bearer ${target.token}` } });
  if (res.status === 404) return undefined;
  if (!res.ok) throw new Error(`the deployment answered ${res.status}`);
  const answer: unknown = await res.json();
  if (!isAnswer(answer)) throw new Error("the deployment's answer was not understood");
  return answer;
}

const members = (n: number) => `${n} member${n === 1 ? "" : "s"} without a password`;

/** What to warn about, one line each; empty when nobody is at risk. */
export function passwordlessWarnings(
  answer: Pick<PasswordlessAnswer, "accounts" | "lockedOut" | "ownerAtRisk">,
  why: string,
): string[] {
  const lines: string[] = [];
  if (answer.lockedOut > 0)
    lines.push(
      `WARNING: ${members(answer.lockedOut)} cannot sign in ${why}. Send them password reset links (Studio, Members), or go back to the setting their passkeys were made with.`,
    );
  if (answer.ownerAtRisk)
    lines.push(
      "WARNING: the Owner has no password, and there is neither a mail sender nor another Administrator to let them back in if they lose their passkeys. While they can sign in, they should set a password (Studio, Account) or make somebody an Administrator.",
    );
  return lines;
}

/**
 * RFC-0053 §3 step 6 as amended by RFC-0057 §5: Turnstile when the site turned it on, otherwise
 * the proof-of-work challenge (`ChallengeKind` `"form"`, issued for the Form's ref). A post with no
 * proof at all is a post without script: accepted only when `allowWithoutScript` is on, labelled
 * `no-script`. A bot's failure (a bad or replayed challenge, a too-fast fill) is answered like
 * success and delivered nowhere. Worker-safe.
 */
import {
  type HmacKey,
  type ReplayCache,
  sha256Hex,
  type TurnstileVerify,
  verifyChallenge,
} from "@cloudhal/comments";
import type { FormProof } from "./model.ts";
import type { FormSettings } from "./settings.ts";

export type ProofError = "script_required" | "proof_failed" | "try_again" | "challenge_expired";

export type ProofResult =
  | {
      readonly ok: true;
      readonly proof: FormProof;
      /** The challenge to remember in the replay cache once the post is accepted. */
      readonly challenge?: { readonly id: string; readonly expiresS: number };
    }
  | { readonly ok: false; readonly drop: true }
  | {
      readonly ok: false;
      readonly drop?: false;
      readonly status: number;
      readonly error: ProofError;
    };

export interface ProofDeps {
  readonly siteId: string;
  readonly hosts: readonly string[];
  readonly clientAddress: string;
  readonly pow: HmacKey;
  /** The `pow` key before a rotation (#546): checks challenges it signed, never signs new ones. */
  readonly previousPow?: HmacKey | undefined;
  readonly replay: ReplayCache;
  /** Required when the site uses Turnstile; absent → `503 try_again` (fail closed). */
  readonly turnstile?: TurnstileVerify;
}

export interface ProofInput {
  readonly challenge?: string | undefined;
  readonly solution?: string | undefined;
  readonly turnstile?: string | undefined;
  readonly target: string;
  readonly now: Date;
}

const fail = (status: number, error: ProofError): ProofResult => ({ ok: false, status, error });
const DROP: ProofResult = { ok: false, drop: true };

async function checkTurnstile(deps: ProofDeps, token: string): Promise<ProofResult> {
  if (!deps.turnstile) return fail(503, "try_again");
  const idempotencyKey = (await sha256Hex(token)).slice(0, 32);
  let result: Awaited<ReturnType<TurnstileVerify>>;
  try {
    result = await deps.turnstile({ token, remoteip: deps.clientAddress, idempotencyKey });
  } catch {
    return fail(503, "try_again");
  }
  const hosts = deps.hosts.map((h) => {
    const at = h.lastIndexOf(":");
    return (at > 0 && !h.includes("]", at) ? h.slice(0, at) : h).toLowerCase();
  });
  const ok =
    result.success &&
    result.hostname !== undefined &&
    hosts.includes(result.hostname.toLowerCase()) &&
    result.action === "form";
  return ok ? { ok: true, proof: "turnstile" } : fail(403, "proof_failed");
}

/** Step 6. */
export async function checkFormProof(
  deps: ProofDeps,
  settings: Pick<FormSettings, "protection" | "allowWithoutScript">,
  input: ProofInput,
): Promise<ProofResult> {
  const { challenge, solution, turnstile } = input;
  if (challenge === undefined && solution === undefined && turnstile === undefined)
    return settings.allowWithoutScript
      ? { ok: true, proof: "no-script" }
      : fail(403, "script_required");
  if (settings.protection === "turnstile")
    return turnstile === undefined ? fail(403, "proof_failed") : checkTurnstile(deps, turnstile);
  if (challenge === undefined || solution === undefined) return DROP;
  const expect = {
    siteId: deps.siteId,
    target: input.target,
    kind: "form" as const,
    now: input.now,
  };
  let check = await verifyChallenge(deps.pow, challenge, solution, expect);
  // #546: a challenge issued before a key rotation is still checked, until it expires
  if (!check.ok && check.reason === "bad_mac" && deps.previousPow)
    check = await verifyChallenge(deps.previousPow, challenge, solution, expect);
  if (!check.ok) return check.reason === "expired" ? fail(400, "challenge_expired") : DROP;
  if (deps.replay.has(check.id, input.now)) return DROP;
  return { ok: true, proof: "pow", challenge: { id: check.id, expiresS: check.payload.e } };
}

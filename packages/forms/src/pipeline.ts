/**
 * The reader form endpoints (RFC-0053 §3 as amended by RFC-0057 §5):
 * - `GET /__cloudhal/forms/challenge?form=<ref>`: a proof-of-work challenge for a published Form;
 * - `POST /__cloudhal/forms`: steps 1–10 in `pipeline.ts`'s order, then delivery and the answer.
 *
 * Nothing is written anywhere: a post lives in the request and in its outbound deliveries
 * (invariant 1). Errors reach `log` by code and destination id only. The runtime (`SiteForms` in
 * `@cloudhal/astro-renderer`) supplies the settings, keys, limits, transports and the published
 * snapshot's resolver. Worker-safe.
 */
import {
  type CommentLimiter,
  clientNetwork,
  countLinks,
  DEFAULT_BITS,
  hmac,
  type IssuedChallenge,
  isSameOrigin,
  issueChallenge,
  type ReplayCache,
  type TurnstileVerify,
  toHex,
  utf8,
} from "@cloudhal/comments";
import type { FormRef } from "@cloudhal/core-contracts";
import { compileWordList, matchesWordList, wordTokens } from "@cloudhal/core-ts/text-fold";
import { type FormBodyRead, readFormBody } from "./body.ts";
import { allDelivered, type DeliverOptions, deliverForm } from "./deliver.ts";
import { destinationsFor } from "./destinations.ts";
import { buildFormDocument } from "./document.ts";
import type { FormKeys } from "./keys.ts";
import { FORM_SUBMISSION_ID, type FormLabel, newSubmissionId } from "./model.ts";
import { askConfirmation, consentGiven, type FormConfirmDeps } from "./newsletter.ts";
import { checkFormProof, type ProofError } from "./proof.ts";
import type { ResolvedForm } from "./resolve.ts";
import type { FormSettings } from "./settings.ts";
import { formDomId, formRefString, parseFormRef } from "./spec.ts";
import { checkValues, type FieldProblem, type RawAnswer } from "./values.ts";

/** The post's envelope keys and the honeypot: everything else must be a field of the Form. */
export const ENVELOPE_KEYS = [
  "_form",
  "_challenge",
  "_solution",
  "_turnstile",
  "_consent",
  "_id",
  // RFC-0056 §3: `1` when a reader's browser agent sent the post (`SubmitEvent.agentInvoked`)
  "_agent",
  "website",
] as const;
const ENVELOPE = new Set<string>(ENVELOPE_KEYS);

export type FormError =
  | "method_not_allowed"
  | "not_found"
  | "forbidden"
  | "unsupported_media_type"
  | "too_large"
  | "invalid"
  | "unknown_field"
  | "rate_limited"
  | "not_delivered"
  | "unavailable"
  | ProofError;

/** What a log line may carry: codes and ids, never a value. */
export interface FormLogEvent {
  readonly code: string;
  readonly destinationId?: string;
  readonly status?: number;
}

export interface FormPipelineDeps {
  readonly siteId: string;
  /** The site's hosts (`host` header values, port included where one is used). */
  readonly hosts: readonly string[];
  /** The address the runtime vouches for, never a request header. */
  readonly clientAddress: string;
  readonly now: () => Date;
  /** The site's settings, or `null` when forms are unavailable on this deployment. */
  readonly settings: () => Promise<FormSettings | null>;
  readonly keys: FormKeys;
  /** The keys before a rotation (#546): an open challenge they signed still counts until it expires. */
  readonly previousKeys?: FormKeys | undefined;
  /** The isolate's buckets; the caller builds it with the site's `rate` per minute. */
  readonly limiter: CommentLimiter;
  readonly replay: ReplayCache;
  /** The published Form `ref` names, or `null` (memoise with `FormSpecCache`). */
  readonly resolve: (ref: FormRef) => Promise<ResolvedForm | null>;
  readonly turnstile?: TurnstileVerify;
  /** The optional `FORMS_RL` binding, keyed by `formRateLimitKey`: true when allowed. */
  readonly rateLimit?: (key: string) => Promise<boolean>;
  readonly delivery: Pick<DeliverOptions, "transports" | "secret" | "timeoutMs" | "totalMs">;
  /** Newsletter double opt-in (RFC-0057 §8); without it a newsletter post answers 503. */
  readonly confirm?: FormConfirmDeps;
  readonly log?: (event: FormLogEvent) => void;
}

/** Where a form post's `303` goes: the node's published path and the Form's notes. */
export interface FormAnswerTarget {
  readonly path: string;
  readonly domId: string;
  readonly redirect?: string;
}

export type FormOutcome =
  | {
      readonly kind: "received";
      readonly form: boolean;
      readonly to?: FormAnswerTarget;
      /** `false` for a post answered like success and sent nowhere (never told to the client). */
      readonly delivered: boolean;
    }
  | {
      readonly kind: "error";
      readonly status: number;
      readonly error: FormError;
      readonly form: boolean;
      readonly to?: FormAnswerTarget;
      readonly fields?: readonly FieldProblem[];
      readonly retryAfter?: number;
    };

const err = (
  status: number,
  error: FormError,
  form: boolean,
  extra: { to?: FormAnswerTarget; fields?: FieldProblem[]; retryAfter?: number } = {},
): FormOutcome => ({ kind: "error", status, error, form, ...extra });

/**
 * The `FORMS_RL` key for a client: an HMAC of its network (IPv6 /64) under the forms key derived
 * for that purpose, the same in every isolate and never the address itself.
 */
export async function formRateLimitKey(keys: FormKeys, address: string): Promise<string> {
  return toHex((await hmac(keys.rateLimit, utf8(clientNetwork(address)))).slice(0, 16));
}

const words = new WeakMap<readonly string[], ReturnType<typeof compileWordList>>();
function blocked(settings: FormSettings, text: string): boolean {
  if (settings.blockedWords.length === 0 || text === "") return false;
  let list = words.get(settings.blockedWords);
  if (!list) {
    list = compileWordList(settings.blockedWords);
    words.set(settings.blockedWords, list);
  }
  return matchesWordList(wordTokens(text), list);
}

const envelopeString = (v: RawAnswer): string | undefined =>
  typeof v === "string" && v !== "" ? v : undefined;

async function limited(deps: FormPipelineDeps): Promise<number | undefined> {
  const clientKey = await deps.limiter.clientKey(deps.clientAddress);
  const retryAfter = deps.limiter.retryAfterS();
  if (!deps.limiter.allowSubmission(clientKey) || !deps.limiter.allowSite(deps.siteId))
    return retryAfter;
  if (deps.rateLimit) {
    let ok = false;
    try {
      ok = await deps.rateLimit(await formRateLimitKey(deps.keys, deps.clientAddress));
    } catch {
      deps.log?.({ code: "rate_limit_unavailable" });
      ok = true; // the isolate buckets still hold
    }
    if (!ok) return retryAfter;
  }
  return undefined;
}

/** Steps 1–3: method, availability, origin and body. */
async function open(
  request: Request,
  deps: FormPipelineDeps,
): Promise<FormOutcome | { settings: FormSettings; body: Extract<FormBodyRead, { ok: true }> }> {
  if (request.method !== "POST") return err(405, "method_not_allowed", false);
  const settings = await deps.settings().catch(() => null);
  if (!settings?.enabled) return err(404, "not_found", false);
  if (!isSameOrigin(request, deps.hosts)) return err(403, "forbidden", false);
  const body = await readFormBody(request);
  if (!body.ok) return err(body.status, body.error, body.form);
  return { settings, body };
}

async function deliver(
  deps: FormPipelineDeps,
  doc: NonNullable<ReturnType<typeof buildFormDocument>>,
  settings: FormSettings,
): Promise<boolean> {
  const destinations = destinationsFor(settings.destinations, doc.form);
  if (destinations.length === 0) {
    deps.log?.({ code: "no_destination" });
    return false;
  }
  const results = await deliverForm(doc, destinations, { ...deps.delivery, now: deps.now });
  for (const r of results)
    if (r.code !== "delivered")
      deps.log?.({
        code: r.code,
        destinationId: r.destinationId,
        ...(r.status ? { status: r.status } : {}),
      });
  return allDelivered(results);
}

/** `POST /__cloudhal/forms`. */
export async function handleFormPost(
  request: Request,
  deps: FormPipelineDeps,
): Promise<FormOutcome> {
  const opened = await open(request, deps);
  if ("kind" in opened) return opened;
  const { settings, body } = opened;
  const { fields, form } = body;
  // step 4: the published Form
  const ref = parseFormRef(fields._form);
  const resolved = ref ? await deps.resolve(ref) : null;
  if (!ref || !resolved) return err(404, "not_found", form);
  const to: FormAnswerTarget = {
    path: resolved.page.path,
    domId: formDomId(ref),
    ...(resolved.spec.redirect ? { redirect: resolved.spec.redirect } : {}),
  };
  const received = (delivered: boolean): FormOutcome => ({ kind: "received", form, to, delivered });
  // step 5: the honeypot
  if (envelopeString(fields.website) !== undefined) return received(false);
  // step 6: proof
  const now = deps.now();
  const proof = await checkFormProof(
    { ...deps, pow: deps.keys.pow, previousPow: deps.previousKeys?.pow },
    settings,
    {
      challenge: envelopeString(fields._challenge),
      solution: envelopeString(fields._solution),
      turnstile: envelopeString(fields._turnstile),
      target: formRefString(ref),
      now,
    },
  );
  if (!proof.ok) return proof.drop ? received(false) : err(proof.status, proof.error, form, { to });
  // step 7: rate limits
  const retryAfter = await limited(deps);
  if (retryAfter !== undefined) return err(429, "rate_limited", form, { to, retryAfter });
  // step 8: fields
  const names = new Set(resolved.spec.fields.map((f) => f.name));
  if (Object.keys(fields).some((k) => !ENVELOPE.has(k) && !names.has(k)))
    return err(400, "unknown_field", form, { to });
  const checked = checkValues(resolved.spec, fields);
  if (!checked.ok) return err(400, "invalid", form, { to, fields: checked.fields });
  // RFC-0053 §7: a newsletter signup needs the platform's consent box, never pre-ticked
  const newsletter = resolved.spec.purpose === "newsletter";
  if (newsletter && !consentGiven(fields._consent))
    return err(400, "invalid", form, { to, fields: [{ name: "_consent", code: "required" }] });
  if (proof.challenge) deps.replay.add(proof.challenge.id, proof.challenge.expiresS);
  // step 9: content rules
  if (blocked(settings, checked.text)) return received(false);
  const labels: FormLabel[] = [];
  if (countLinks(checked.text) > 0) labels.push("links");
  if (proof.proof === "no-script") labels.push("no-script");
  // RFC-0056 §3: the form module says so for a post a reader's browser agent sent
  if (envelopeString(fields._agent) === "1") labels.push("agent");
  // steps 10–11: the document, delivered
  const id = envelopeString(fields._id);
  const doc = buildFormDocument({
    id: id && FORM_SUBMISSION_ID.test(id) ? id : newSubmissionId(),
    siteId: deps.siteId,
    resolved,
    values: checked.values,
    proof: proof.proof,
    labels,
    now,
    ...(newsletter ? { consent: true } : {}),
  });
  if (!doc) {
    deps.log?.({ code: "document_invalid" });
    return err(400, "invalid", form, { to });
  }
  // RFC-0057 §8: a newsletter post is only mailed to the reader to confirm
  if (newsletter) {
    const asked = await askConfirmation(deps, doc, settings.destinations);
    if (asked === "sent") return received(true);
    return asked === "unavailable"
      ? err(503, "unavailable", form, { to })
      : err(502, "not_delivered", form, { to });
  }
  return (await deliver(deps, doc, settings))
    ? received(true)
    : err(502, "not_delivered", form, { to });
}

export type FormChallengeOutcome =
  | { readonly kind: "challenge"; readonly challenge: IssuedChallenge }
  | {
      readonly kind: "error";
      readonly status: number;
      readonly error: FormError;
      readonly retryAfter?: number;
    };

/** `GET /__cloudhal/forms/challenge?form=<ref>`: writes nothing; `404` unless the Form is live. */
export async function handleFormChallenge(
  request: Request,
  deps: FormPipelineDeps,
): Promise<FormChallengeOutcome> {
  if (request.method !== "GET") return { kind: "error", status: 405, error: "method_not_allowed" };
  const settings = await deps.settings().catch(() => null);
  if (!settings?.enabled || settings.protection !== "pow")
    return { kind: "error", status: 404, error: "not_found" };
  const ref = parseFormRef(new URL(request.url).searchParams.get("form"));
  if (!ref) return { kind: "error", status: 400, error: "invalid" };
  const clientKey = await deps.limiter.clientKey(deps.clientAddress);
  if (!deps.limiter.allowChallenge(clientKey))
    return {
      kind: "error",
      status: 429,
      error: "rate_limited",
      retryAfter: deps.limiter.retryAfterS(),
    };
  if (!(await deps.resolve(ref))) return { kind: "error", status: 404, error: "not_found" };
  const challenge = await issueChallenge(deps.keys.pow, {
    siteId: deps.siteId,
    target: formRefString(ref),
    kind: "form",
    bits: DEFAULT_BITS,
    now: deps.now(),
  });
  return { kind: "challenge", challenge };
}

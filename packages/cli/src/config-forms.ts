/**
 * `cloudhal.json` `forms` (RFC-0057, #513): what `cloudhal deploy` gives the site Worker for reader
 * forms. Forms themselves need only `CLOUDHAL_FORMS_KEY` (a deploy secret of both Workers); webhook
 * destinations work without anything here.
 *
 * ```json
 * "forms": {
 *   "mailFrom": "forms@example.com",
 *   "mailTo": ["owner@example.com"],
 *   "newsletter": true,
 *   "rateLimit": true
 * }
 * ```
 *
 * - `mailFrom`: the sender of form mail, on a domain onboarded to Cloudflare Email Service. With it
 *   the site Worker gets `FORMS_EMAIL`, a `send_email` binding locked to that sender, for `mailbox`
 *   destinations, and `CLOUDHAL_FORMS_FROM`.
 * - `mailTo`: the only recipients `FORMS_EMAIL` may mail (`allowed_destination_addresses`). Without
 *   it Cloudflare's own rule applies: on Workers Free only the account's verified destination
 *   addresses, on Workers Paid any address a person entered as a mailbox destination in Studio
 *   (never an address from a form). Recommended.
 * - `newsletter`: `true` adds `FORMS_CONFIRM_EMAIL`, a second binding locked to the same sender but
 *   to no recipient, which mails a newsletter signup's confirmation link to the address the reader
 *   typed (RFC-0057 §8). Without it newsletter Forms answer `503`. Needs `mailFrom`.
 * - `rateLimit`: the Workers Rate Limiting binding `FORMS_RL` (posts per client per 60 s across
 *   isolates): `true` for the defaults, or `{ limit, namespaceId }`, as `comments.rateLimit`.
 *
 * A value that is there but wrong is an error, as `mail` is: mail silently off would hide a typo
 * until the first post.
 */
import { type AnalyticsRateLimitConfig, isMailAddress, rateLimitOf } from "./config.ts";

export interface FormsConfig {
  readonly mailFrom?: string;
  readonly mailTo?: readonly string[];
  readonly newsletter?: boolean;
  readonly rateLimit?: boolean | AnalyticsRateLimitConfig;
}

const FILE = "cloudhal.json";
/** Email Service's recipient limit per message is 50; an allowlist longer than that is a mistake. */
export const MAX_FORMS_MAIL_TO = 50;

const address = (v: unknown): v is string =>
  typeof v === "string" && v.length <= 254 && isMailAddress(v);

/** `forms`, strictly: absent is none; a wrong address or a newsletter without a sender throws. */
export function parseFormsConfig(input: unknown): FormsConfig | undefined {
  if (input === undefined || input === null) return undefined;
  if (typeof input !== "object" || Array.isArray(input))
    throw new Error(`${FILE}: forms must be an object like {"mailFrom": "forms@example.com"}`);
  const o = input as Record<string, unknown>;
  const from = typeof o.mailFrom === "string" ? o.mailFrom.trim() : o.mailFrom;
  if (from !== undefined && !address(from))
    throw new Error(`${FILE}: forms.mailFrom must be a plain address like "forms@example.com"`);
  const to = o.mailTo;
  if (
    to !== undefined &&
    (!Array.isArray(to) || to.length === 0 || to.length > MAX_FORMS_MAIL_TO || !to.every(address))
  )
    throw new Error(
      `${FILE}: forms.mailTo must list 1 to ${MAX_FORMS_MAIL_TO} plain addresses like "owner@example.com"`,
    );
  if (o.newsletter !== undefined && typeof o.newsletter !== "boolean")
    throw new Error(`${FILE}: forms.newsletter must be true or false`);
  if ((to !== undefined || o.newsletter === true) && from === undefined)
    throw new Error(`${FILE}: forms.mailTo and forms.newsletter need forms.mailFrom, the sender`);
  return {
    ...(from !== undefined ? { mailFrom: from } : {}),
    ...(to !== undefined ? { mailTo: [...new Set(to as string[])] } : {}),
    ...(o.newsletter === true ? { newsletter: true } : {}),
    ...rateLimitOf(o.rateLimit),
  };
}

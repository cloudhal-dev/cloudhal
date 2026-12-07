/**
 * #291: the mail settings of the self-host image. Mail is on only when `CLOUDHAL_SMTP_URL` (or
 * `CLOUDHAL_SMTP_URL_FILE`) is set; then `CLOUDHAL_MAIL_FROM` must be a plain address. The URL is
 * checked here, at start, and never printed: it may carry a password.
 *
 * - `CLOUDHAL_SMTP_URL`: `smtp://user:password@host:587` (STARTTLS) or `smtps://…@host:465`.
 * - `CLOUDHAL_MAIL_FROM`, `CLOUDHAL_MAIL_FROM_NAME`: the sender, as on Cloudflare.
 * - `CLOUDHAL_SMTP_CA_FILE`: PEM certificates to trust besides the browser CAs (a private relay, the
 *   compose file's Mailpit).
 * - #546, reader forms (as `cloudhal.json` `forms` on Cloudflare): `CLOUDHAL_FORMS_MAIL_TO`, the
 *   only addresses mailbox destinations may mail (comma-separated, at most 50; recommended), and
 *   `CLOUDHAL_FORMS_NEWSLETTER=true` for newsletter confirmations. Both need mail on.
 */
import { parseSmtpUrl, plainAddress } from "./smtp-client.ts";

export interface MailSettings {
  readonly from: string;
  readonly fromName: string | undefined;
  /** The name the sender gives in `EHLO`: the Studio host, else `cloudhal`. */
  readonly helo: string;
  /** Each PEM certificate of `CLOUDHAL_SMTP_CA_FILE`. */
  readonly caCertificates: readonly string[];
  /** `CLOUDHAL_FORMS_MAIL_TO`: the only recipients of form mail; empty is any (#546). */
  readonly formsTo: readonly string[];
  /** `CLOUDHAL_FORMS_NEWSLETTER=true`: newsletter confirmations go out (#546). */
  readonly formsNewsletter: boolean;
}

/** As `cloudhal.json` `forms.mailTo`: Email Service's recipient limit. */
const MAX_FORMS_TO = 50;

function formsMail(env: Env, problems: string[]): { to: string[]; newsletter: boolean } {
  const raw = env.CLOUDHAL_FORMS_MAIL_TO?.trim() ?? "";
  const to = raw === "" ? [] : [...new Set(raw.split(",").map((a) => a.trim()))];
  if (to.length > MAX_FORMS_TO || !to.every(plainAddress))
    problems.push(
      `CLOUDHAL_FORMS_MAIL_TO must list 1 to ${MAX_FORMS_TO} plain addresses, comma-separated`,
    );
  const flag = env.CLOUDHAL_FORMS_NEWSLETTER?.trim() ?? "";
  if (flag !== "" && flag !== "true" && flag !== "false")
    problems.push("CLOUDHAL_FORMS_NEWSLETTER must be true or false");
  return { to, newsletter: flag === "true" };
}

type Env = Readonly<Record<string, string | undefined>>;

const BEGIN = "-----BEGIN CERTIFICATE-----";
const END = "-----END CERTIFICATE-----";

/** Every certificate block of a PEM file, found with `indexOf` (no pattern over file content). */
export function pemCertificates(text: string): string[] {
  const out: string[] = [];
  for (let at = text.indexOf(BEGIN); at !== -1; at = text.indexOf(BEGIN, at + 1)) {
    const end = text.indexOf(END, at);
    if (end === -1) break;
    out.push(`${text.slice(at, end + END.length)}\n`);
  }
  return out;
}

function heloName(baseUrl: string | undefined): string {
  try {
    if (baseUrl) return new URL(baseUrl).hostname || "cloudhal";
  } catch {
    // reported by the settings' own check
  }
  return "cloudhal";
}

/** The mail settings, or `undefined` when mail is off; `problems` collects what is wrong. */
export function readMailSettings(
  env: Env,
  problems: string[],
  read: (file: string) => string,
): MailSettings | undefined {
  const url = env.CLOUDHAL_SMTP_URL?.trim();
  if (!url) {
    if (env.CLOUDHAL_FORMS_MAIL_TO?.trim() || env.CLOUDHAL_FORMS_NEWSLETTER?.trim() === "true")
      problems.push("CLOUDHAL_FORMS_MAIL_TO and CLOUDHAL_FORMS_NEWSLETTER need CLOUDHAL_SMTP_URL");
    return undefined;
  }
  const forms = formsMail(env, problems);
  try {
    parseSmtpUrl(url);
  } catch (e) {
    problems.push((e as Error).message);
  }
  const from = env.CLOUDHAL_MAIL_FROM?.trim() ?? "";
  if (!plainAddress(from))
    problems.push(
      "CLOUDHAL_SMTP_URL needs CLOUDHAL_MAIL_FROM, a plain address (cloudhal@example.com)",
    );
  let caCertificates: string[] = [];
  const caFile = env.CLOUDHAL_SMTP_CA_FILE;
  if (caFile) {
    try {
      caCertificates = pemCertificates(read(caFile));
      if (caCertificates.length === 0)
        problems.push(`CLOUDHAL_SMTP_CA_FILE: ${caFile} holds no PEM certificate`);
    } catch (e) {
      problems.push(`CLOUDHAL_SMTP_CA_FILE: cannot read ${caFile} (${(e as Error).message})`);
    }
  }
  const name = env.CLOUDHAL_MAIL_FROM_NAME?.trim();
  return {
    from,
    fromName: name ? name : undefined,
    helo: heloName(env.CLOUDHAL_BASE_URL),
    caCertificates,
    formsTo: forms.to,
    formsNewsletter: forms.newsletter,
  };
}

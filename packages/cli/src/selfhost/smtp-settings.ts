/**
 * #291: the mail settings of the self-host image. Mail is on only when `CLOUDHAL_SMTP_URL` (or
 * `CLOUDHAL_SMTP_URL_FILE`) is set; then `CLOUDHAL_MAIL_FROM` must be a plain address. The URL is
 * checked here, at start, and never printed: it may carry a password.
 *
 * - `CLOUDHAL_SMTP_URL`: `smtp://user:password@host:587` (STARTTLS) or `smtps://…@host:465`.
 * - `CLOUDHAL_MAIL_FROM`, `CLOUDHAL_MAIL_FROM_NAME`: the sender, as on Cloudflare.
 * - `CLOUDHAL_SMTP_CA_FILE`: PEM certificates to trust besides the browser CAs (a private relay, the
 *   compose file's Mailpit).
 */
import { parseSmtpUrl, plainAddress } from "./smtp-client.ts";

export interface MailSettings {
  readonly from: string;
  readonly fromName: string | undefined;
  /** The name the sender gives in `EHLO`: the Studio host, else `cloudhal`. */
  readonly helo: string;
  /** Each PEM certificate of `CLOUDHAL_SMTP_CA_FILE`. */
  readonly caCertificates: readonly string[];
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
  if (!url) return undefined;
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
  };
}

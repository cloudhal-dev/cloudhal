/**
 * #291: the SMTP sender Worker of the generated workerd config, behind the admin Worker's `EMAIL`
 * binding (RFC-0047 §6). Present only when `CLOUDHAL_SMTP_URL` is set; without it there is no
 * `EMAIL` binding and the admin Worker reports mail as unavailable, as before.
 *
 * - `smtp` is a Worker whose default entrypoint has the binding's `send(message)` (JS RPC). Its
 *   modules are the wrapper below and `smtp-client.ts`, embedded as `smtp-client.js`.
 * - #546: reader forms use it too. The site Worker's `FORMS_EMAIL` (mailbox destinations) is its
 *   `FormsMail` entrypoint, which mails only `CLOUDHAL_FORMS_MAIL_TO` when that is set, as
 *   `cloudhal.json` `forms.mailTo` locks the binding on Cloudflare; `FORMS_CONFIRM_EMAIL`
 *   (newsletter confirmations, to the address a reader typed) is the default entrypoint and is bound
 *   only with `CLOUDHAL_FORMS_NEWSLETTER=true`. Both send as `CLOUDHAL_MAIL_FROM`, the one sender.
 * - Its URL (with any credentials) reaches it only through `fromEnvironment` (RFC-0047 §2,
 *   invariant 3); the config holds the sender address, the EHLO name and the CA to trust.
 * - Its sockets go through `smtp-network`, its `globalOutbound`: public and private addresses (a
 *   relay on the LAN, the compose file's Mailpit), with TLS that trusts the browser CAs and
 *   `CLOUDHAL_SMTP_CA_FILE`'s certificates. No other Worker uses that network.
 */
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import type { SelfhostSettings } from "./settings.ts";

/** The compatibility date of the image's own small Workers (front, smtp). */
const DATE = "2026-11-01";

/** Indented, so no line of it reads as an import of this file (the entry-imports test). */
export const SMTP_WORKER_SOURCE = `
  import { WorkerEntrypoint } from "cloudflare:workers";
  import { connect } from "cloudflare:sockets";
  import { sendMail } from "./smtp-client.js";
  const send = (env, message) =>
    sendMail(message, {
      url: env.SMTP_URL,
      from: env.MAIL_FROM,
      helo: env.HELO,
      connect,
      log: (line) => console.log(line),
    });
  export default class SmtpSender extends WorkerEntrypoint {
    send(message) {
      return send(this.env, message);
    }
  }
  export class FormsMail extends WorkerEntrypoint {
    send(message) {
      const to = String(message?.to ?? "").toLowerCase();
      const only = this.env.FORMS_TO ?? [];
      if (only.length > 0 && !only.includes(to))
        return Promise.reject(new Error("E_SMTP_RECIPIENT: not one of CLOUDHAL_FORMS_MAIL_TO"));
      return send(this.env, message);
    }
  }
`;

/** `smtp-client.ts` as a Worker module: the compiled `.js` in the image, stripped `.ts` here. */
export function smtpClientSource(): string {
  const here = (file: string) => path.join(import.meta.dirname, file);
  try {
    return readFileSync(here("smtp-client.js"), "utf8");
  } catch {
    const ts = readFileSync(here("smtp-client.ts"), "utf8");
    return stripTypeScriptTypes(ts);
  }
}

const q = (s: string) => JSON.stringify(s);

/** The `EMAIL` binding and the sender vars of the admin Worker, when mail is on. */
export function smtpAdminBindings(s: SelfhostSettings): string[] {
  if (!s.mail) return [];
  return [
    `(name = "EMAIL", service = "smtp")`,
    `(name = "CLOUDHAL_MAIL_FROM", text = ${q(s.mail.from)})`,
    ...(s.mail.fromName
      ? [`(name = "CLOUDHAL_MAIL_FROM_NAME", text = ${q(s.mail.fromName)})`]
      : []),
  ];
}

/**
 * #546: the site Worker's form mail, when mail is on: `FORMS_EMAIL` (locked to
 * `CLOUDHAL_FORMS_MAIL_TO` when set), `FORMS_CONFIRM_EMAIL` with `CLOUDHAL_FORMS_NEWSLETTER=true`,
 * and `CLOUDHAL_FORMS_FROM`, the sender. Forms themselves still need `CLOUDHAL_FORMS_KEY`.
 */
export function smtpSiteBindings(s: SelfhostSettings): string[] {
  if (!s.mail) return [];
  return [
    `(name = "FORMS_EMAIL", service = (name = "smtp", entrypoint = "FormsMail"))`,
    ...(s.mail.formsNewsletter ? [`(name = "FORMS_CONFIRM_EMAIL", service = "smtp")`] : []),
    `(name = "CLOUDHAL_FORMS_FROM", text = ${q(s.mail.from)})`,
  ];
}

/** The `smtp` Worker and its network, when mail is on. */
export function smtpServices(
  s: SelfhostSettings,
  client: () => string = smtpClientSource,
): string[] {
  if (!s.mail) return [];
  const trusted = s.mail.caCertificates.length
    ? `, trustedCertificates = [${s.mail.caCertificates.map(q).join(", ")}]`
    : "";
  return [
    `(name = "smtp-network", network = (allow = ["public", "private"], tlsOptions = (trustBrowserCas = true${trusted})))`,
    `(name = "smtp", worker = (compatibilityDate = ${q(DATE)}, modules = [(name = "smtp.js", esModule = ${q(SMTP_WORKER_SOURCE)}), (name = "smtp-client.js", esModule = ${q(client())})], globalOutbound = "smtp-network", bindings = [(name = "SMTP_URL", fromEnvironment = "CLOUDHAL_SMTP_URL"), (name = "MAIL_FROM", text = ${q(s.mail.from)}), (name = "HELO", text = ${q(s.mail.helo)}), (name = "FORMS_TO", json = ${q(JSON.stringify(s.mail.formsTo.map((a) => a.toLowerCase())))})]))`,
  ];
}

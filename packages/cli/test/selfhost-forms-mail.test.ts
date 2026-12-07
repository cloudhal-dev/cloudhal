/**
 * #546: reader forms' mail on self-host. A mailbox destination's message, exactly as
 * `@cloudhal/forms`' `mailTransport` hands it to `FORMS_EMAIL`, becomes a MIME message the SMTP
 * client can send: `multipart/mixed`, the JSON document a base64 attachment, `Reply-To`, `X-`
 * headers. The site Worker gets `FORMS_EMAIL` (locked to `CLOUDHAL_FORMS_MAIL_TO` when set),
 * `FORMS_CONFIRM_EMAIL` only with `CLOUDHAL_FORMS_NEWSLETTER=true`, and `CLOUDHAL_FORMS_FROM`.
 * A rotated forms key reaches both Workers only when set.
 */
import { type FormMail, mailTransport } from "@cloudhal/forms";
import { describe, expect, it } from "vitest";
import { formsKeyBindings } from "../src/selfhost/forms-keys.ts";
import { secretsEnv } from "../src/selfhost/secrets.ts";
import { readSettings } from "../src/selfhost/settings.ts";
import { buildMessage, type StructuredMail } from "../src/selfhost/smtp-client.ts";
import {
  SMTP_WORKER_SOURCE,
  smtpServices,
  smtpSiteBindings,
} from "../src/selfhost/smtp-service.ts";

const OPTS = { messageId: "<id@example.com>", date: new Date(0), boundary: "B" };
const DOC = JSON.stringify({ id: "fsub_x", values: [{ name: "msg", value: "Merhaba, şöyle ✓" }] });

const FORM_MAIL: FormMail = {
  to: ["owner@example.org"],
  subject: "Contact: İletişim",
  text: "msg: Merhaba",
  replyTo: "reader@example.net",
  attachment: { filename: "fsub_x.json", json: DOC },
  headers: { "Cloudhal-Delivery-Id": "fsub_x" },
};

/** What `mailTransport` sends for one recipient. */
async function structured(mail: FormMail = FORM_MAIL): Promise<StructuredMail> {
  const sent: StructuredMail[] = [];
  const send = mailTransport(
    { send: async (m) => void sent.push(m as unknown as StructuredMail) },
    { email: "cloudhal@example.com" },
  );
  await send(mail, new AbortController().signal);
  return sent[0] as StructuredMail;
}

/** The decoded body of the MIME part whose headers contain `marker`. */
function partBody(message: string, marker: string): string {
  const at = message.indexOf(marker);
  const start = message.indexOf("\r\n\r\n", at) + 4;
  const end = message.indexOf("\r\n--", start);
  const b64 = message.slice(start, end).replaceAll("\r\n", "");
  return new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
}

describe("form mail as MIME (#546)", () => {
  it("writes mailTransport's message as multipart/mixed with the JSON attached", async () => {
    const m = buildMessage(await structured(), OPTS);
    const head = m.slice(0, m.indexOf("\r\n\r\n"));
    expect(head).toContain("From: <cloudhal@example.com>\r\n");
    expect(head).toContain("To: <owner@example.org>\r\n");
    expect(head).toContain("Reply-To: <reader@example.net>\r\n");
    expect(head).toContain("X-Cloudhal-Delivery-Id: fsub_x\r\n");
    expect(head).toContain("Auto-Submitted: auto-generated\r\n");
    expect(head).toContain('Content-Type: multipart/mixed; boundary="B"');
    expect(m).toContain('Content-Type: application/json; name="fsub_x.json"');
    expect(m).toContain('Content-Disposition: attachment; filename="fsub_x.json"');
    expect(partBody(m, "Content-Type: text/plain")).toBe("msg: Merhaba");
    expect(partBody(m, "Content-Type: application/json")).toBe(DOC);
    expect(m.endsWith("--B--\r\n")).toBe(true);
    for (const line of m.split("\r\n")) expect(line.length).toBeLessThanOrEqual(998);
  });

  it("nests text and HTML as an alternative inside the mixed message", () => {
    const m = buildMessage(
      {
        to: "a@example.org",
        from: { email: "f@example.com" },
        subject: "s",
        text: "t",
        html: "<p>t</p>",
        attachments: [
          { content: new TextEncoder().encode("{}"), filename: "a.json", type: "application/json" },
        ],
      },
      OPTS,
    );
    expect(m).toContain('Content-Type: multipart/alternative; boundary="B-alt"');
    expect(m.indexOf("--B-alt--")).toBeLessThan(m.indexOf('name="a.json"'));
    expect(partBody(m, 'name="a.json"')).toBe("{}");
  });

  it("refuses what could break the message, and keeps a plain mail as it was", () => {
    const base: StructuredMail = {
      to: "a@example.org",
      from: { email: "f@example.com" },
      subject: "s",
      text: "t",
    };
    const bad = (a: StructuredMail) => () => buildMessage(a, OPTS);
    expect(
      bad({ ...base, attachments: [{ content: "e30=\r\nBcc: x", filename: "a", type: "x/y" }] }),
    ).toThrow("E_SMTP_ATTACHMENT");
    expect(bad({ ...base, replyTo: "x@y.co>\r\nBcc: z@y.co" })).toThrow("E_SMTP_ADDRESS");
    const odd = buildMessage(
      {
        ...base,
        headers: { "Reply-To": "evil@example.net" },
        attachments: [{ content: "e30=", filename: '../"a"\r\n.json', type: "text/x; evil=1" }],
      },
      OPTS,
    );
    expect(odd).not.toContain("evil");
    expect(odd).toContain('Content-Type: application/octet-stream; name="attachment"');
    expect(buildMessage(base, OPTS)).not.toContain("multipart");
  });
});

const ENV: Record<string, string> = {
  ...Object.fromEntries(
    secretsEnv()
      .split("\n")
      .filter((l) => l && !l.startsWith("#"))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
  ),
  CLOUDHAL_S3_ENDPOINT: "http://seaweedfs:8333",
  CLOUDHAL_S3_BUCKET: "cloudhal",
};
const MAIL_ENV = {
  ...ENV,
  CLOUDHAL_SMTP_URL: "smtps://u:pw@mail.example.com",
  CLOUDHAL_MAIL_FROM: "cloudhal@example.com",
};

describe("form mail bindings on self-host (#546)", () => {
  it("binds FORMS_EMAIL to the forms entrypoint, and confirmations only when asked", () => {
    expect(smtpSiteBindings(readSettings(ENV))).toEqual([]);
    const s = readSettings({
      ...MAIL_ENV,
      CLOUDHAL_FORMS_MAIL_TO: "Owner@example.org, team@example.org",
    });
    expect(s.mail?.formsTo).toEqual(["Owner@example.org", "team@example.org"]);
    expect(smtpSiteBindings(s)).toEqual([
      '(name = "FORMS_EMAIL", service = (name = "smtp", entrypoint = "FormsMail"))',
      '(name = "CLOUDHAL_FORMS_FROM", text = "cloudhal@example.com")',
    ]);
    const [, worker] = smtpServices(s, () => "export const x = 1;");
    expect(worker).toContain(
      `(name = "FORMS_TO", json = ${JSON.stringify(JSON.stringify(["owner@example.org", "team@example.org"]))})`,
    );
    expect(SMTP_WORKER_SOURCE).toContain("export class FormsMail extends WorkerEntrypoint");
    const news = readSettings({ ...MAIL_ENV, CLOUDHAL_FORMS_NEWSLETTER: "true" });
    expect(smtpSiteBindings(news)).toContain('(name = "FORMS_CONFIRM_EMAIL", service = "smtp")');
    expect(smtpServices(news, () => "")[1]).toContain('(name = "FORMS_TO", json = "[]")');
  });

  it("refuses a wrong value, or form mail without SMTP", () => {
    for (const [env, message] of [
      [{ ...MAIL_ENV, CLOUDHAL_FORMS_MAIL_TO: "nope" }, "CLOUDHAL_FORMS_MAIL_TO must list"],
      [{ ...MAIL_ENV, CLOUDHAL_FORMS_NEWSLETTER: "yes" }, "CLOUDHAL_FORMS_NEWSLETTER must be"],
      [{ ...ENV, CLOUDHAL_FORMS_MAIL_TO: "a@example.org" }, "need CLOUDHAL_SMTP_URL"],
    ] as const)
      expect(() => readSettings(env)).toThrow(message);
  });
});

describe("a rotated forms key on self-host (#546)", () => {
  const NEW = "n".repeat(40);
  const OLD = "o".repeat(40);
  it("binds the previous key and version to both Workers only when set", () => {
    expect(formsKeyBindings(readSettings(ENV).formsKey)).toEqual([]);
    const s = readSettings({
      ...ENV,
      CLOUDHAL_FORMS_KEY: NEW,
      CLOUDHAL_FORMS_KEY_PREVIOUS: OLD,
      CLOUDHAL_FORMS_KEY_VERSION: "2",
    });
    expect(formsKeyBindings(s.formsKey)).toEqual([
      '(name = "CLOUDHAL_FORMS_KEY_PREVIOUS", fromEnvironment = "CLOUDHAL_FORMS_KEY_PREVIOUS")',
      '(name = "CLOUDHAL_FORMS_KEY_VERSION", text = "2")',
    ]);
  });

  it("refuses a previous key without a version, a short one, or one with no current key", () => {
    for (const [env, message] of [
      [
        { CLOUDHAL_FORMS_KEY: NEW, CLOUDHAL_FORMS_KEY_PREVIOUS: OLD },
        "needs CLOUDHAL_FORMS_KEY_VERSION",
      ],
      [
        {
          CLOUDHAL_FORMS_KEY: NEW,
          CLOUDHAL_FORMS_KEY_PREVIOUS: "short",
          CLOUDHAL_FORMS_KEY_VERSION: "2",
        },
        "at least 32",
      ],
      [
        {
          CLOUDHAL_FORMS_KEY: "",
          CLOUDHAL_FORMS_KEY_PREVIOUS: OLD,
          CLOUDHAL_FORMS_KEY_VERSION: "2",
        },
        "needs CLOUDHAL_FORMS_KEY, the new key",
      ],
      [{ CLOUDHAL_FORMS_KEY_VERSION: "two" }, "whole number"],
    ] as const)
      expect(() => readSettings({ ...ENV, ...env })).toThrow(message);
  });
});

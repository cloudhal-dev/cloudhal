/**
 * #513: a mailbox delivery's message as Cloudflare's Email Service binding takes it
 * (https://developers.cloudflare.com/email-service/api/send-emails/workers-api/,
 * …/reference/headers/): one message per recipient, the JSON attached as base64 with its MIME type
 * and disposition, `replyTo` in camel case, and custom headers only `X-…` or `Auto-Submitted`, the
 * one allowlisted header it sets (any other refuses the whole send, `E_HEADER_NOT_ALLOWED`).
 */
import { describe, expect, it } from "vitest";
import type { FormMail } from "../src/deliver.ts";
import { DELIVERY_HEADERS } from "../src/signature.ts";
import { base64Utf8, type FormMailBinding, mailHeaders, mailTransport } from "../src/transports.ts";

type Sent = Parameters<FormMailBinding["send"]>[0];

const JSON_DOC = JSON.stringify({
  id: "fsub_x",
  values: [{ name: "msg", value: "Merhaba, şöyle ✓" }],
});

const mail: FormMail = {
  to: ["owner@example.org", "team@example.org"],
  subject: "Contact: contact",
  text: "msg: Merhaba",
  replyTo: "reader@example.net",
  attachment: { filename: "fsub_x.json", json: JSON_DOC },
  headers: { [DELIVERY_HEADERS.id]: "fsub_x", [DELIVERY_HEADERS.test]: "1" },
};

const decode = (b64: string) =>
  new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));

/** Email Service's rule for custom headers, as documented. */
const allowed = (name: string) =>
  /^X-[A-Za-z0-9\-_]{1,98}$/.test(name) || name === "Auto-Submitted";

describe("mailTransport (#513)", () => {
  it("sends one message per recipient in the binding's shape", async () => {
    const sent: Sent[] = [];
    const send = mailTransport(
      { send: async (m) => void sent.push(m) },
      { email: "forms@example.org", name: "Site forms" },
    );
    await send(mail, new AbortController().signal);
    expect(sent.map((m) => m.to)).toEqual(["owner@example.org", "team@example.org"]);
    const [first] = sent as [Sent];
    expect(first.from).toEqual({ email: "forms@example.org", name: "Site forms" });
    expect(first.replyTo).toBe("reader@example.net");
    expect(first.attachments).toEqual([
      {
        filename: "fsub_x.json",
        content: base64Utf8(JSON_DOC),
        type: "application/json",
        disposition: "attachment",
      },
    ]);
    // the attachment opens to the very document, non-ASCII included
    expect(decode(first.attachments?.[0]?.content as string)).toBe(JSON_DOC);
    expect(first.headers).toEqual({
      "X-Cloudhal-Delivery-Id": "fsub_x",
      "X-Cloudhal-Test": "1",
      "Auto-Submitted": "auto-generated",
    });
    for (const name of Object.keys(first.headers ?? {})) expect(allowed(name)).toBe(true);
  });

  it("leaves Reply-To out unless the owner opted in, and stops when aborted", async () => {
    const sent: Sent[] = [];
    const send = mailTransport(
      { send: async (m) => void sent.push(m) },
      { email: "f@example.org" },
    );
    const { replyTo: _, ...plain } = mail;
    const abort = new AbortController();
    abort.abort();
    await expect(send(plain, abort.signal)).rejects.toThrow();
    expect(sent).toHaveLength(0);
    await send(plain, new AbortController().signal);
    expect(sent[0]).not.toHaveProperty("replyTo");
    // #957: an address object without a name is a `TypeError` in production
    expect(sent[0]?.from).toBe("f@example.org");
  });

  it("keeps an X- name as it is and encodes a large document in chunks", () => {
    expect(mailHeaders({ "X-Already": "1" })).toEqual({
      "X-Already": "1",
      "Auto-Submitted": "auto-generated",
    });
    const big = "é".repeat(60_000);
    expect(decode(base64Utf8(big))).toBe(big);
  });
});

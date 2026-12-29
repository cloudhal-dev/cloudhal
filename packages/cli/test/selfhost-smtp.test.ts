/**
 * #291: the SMTP sender behind the self-host image's `EMAIL` binding. The client runs against a
 * scripted server here; the image's Worker against Mailpit in scripts/mail-smoke.ts (CI).
 */
import { describe, expect, it } from "vitest";
import { secretsEnv } from "../src/selfhost/secrets.ts";
import { readSettings } from "../src/selfhost/settings.ts";
import {
  buildMessage,
  dotStuff,
  encodeHeader,
  parseSmtpUrl,
  type SmtpConnect,
  type SmtpSocket,
  type StructuredMail,
  sendMail,
} from "../src/selfhost/smtp-client.ts";
import {
  SMTP_WORKER_SOURCE,
  smtpAdminBindings,
  smtpClientSource,
  smtpServices,
} from "../src/selfhost/smtp-service.ts";
import { pemCertificates } from "../src/selfhost/smtp-settings.ts";

const enc = new TextEncoder();
const dec = new TextDecoder();

interface Script {
  starttls?: boolean;
  auth?: "PLAIN" | "LOGIN" | "none";
  /** Replies by command for the first `times` connections, e.g. `{ RCPT: "451 4.3.0 busy" }`. */
  fail?: Record<string, string>;
  times?: number;
  password?: string;
}

/** A scripted SMTP server; every connection is recorded. */
function server(script: Script = {}) {
  const seen = { connections: 0, commands: [] as string[], tls: [] as boolean[], data: "" };
  const connect: SmtpConnect = (address, options) => {
    seen.connections++;
    const conn = seen.connections;
    const failing = conn <= (script.times ?? 1) ? (script.fail ?? {}) : {};
    let loginStep = 0;
    const make = (tls: boolean, greet: boolean): SmtpSocket => {
      let ctl!: ReadableStreamDefaultController<Uint8Array>;
      const readable = new ReadableStream<Uint8Array>({
        start(c) {
          ctl = c;
        },
      });
      const say = (s: string) => ctl.enqueue(enc.encode(`${s}\r\n`));
      let buf = "";
      let inData = false;
      const reply = (verb: string, normal: string) => say(failing[verb] ?? normal);
      const writable = new WritableStream<Uint8Array>({
        write(chunk) {
          buf += dec.decode(chunk);
          for (;;) {
            if (inData) {
              const end = buf.indexOf("\r\n.\r\n");
              if (end === -1) return;
              seen.data = buf.slice(0, end + 2);
              buf = buf.slice(end + 5);
              inData = false;
              reply("MESSAGE", "250 2.0.0 queued");
              continue;
            }
            const nl = buf.indexOf("\r\n");
            if (nl === -1) return;
            const line = buf.slice(0, nl);
            buf = buf.slice(nl + 2);
            seen.commands.push(line);
            seen.tls.push(tls);
            const verb = line.split(" ")[0]?.split(":")[0]?.toUpperCase() ?? "";
            if (loginStep === 1) {
              loginStep = 2;
              say("334 UGFzc3dvcmQ6");
            } else if (loginStep === 2) {
              loginStep = 0;
              reply("AUTH", "235 ok");
            } else if (verb === "EHLO") {
              const auth = script.auth === "none" ? [] : [`AUTH ${script.auth ?? "PLAIN LOGIN"}`];
              const caps = [
                "fake.example",
                ...(!tls && script.starttls !== false ? ["STARTTLS"] : []),
                ...auth,
              ];
              for (const [i, c] of caps.entries())
                say(`250${i === caps.length - 1 ? " " : "-"}${c}`);
            } else if (verb === "STARTTLS") say("220 go ahead");
            else if (verb === "AUTH" && line.startsWith("AUTH LOGIN")) {
              loginStep = 1;
              say("334 VXNlcm5hbWU6");
            } else if (verb === "AUTH") reply("AUTH", "235 2.7.0 ok");
            else if (verb === "MAIL") reply("MAIL", "250 ok");
            else if (verb === "RCPT") reply("RCPT", "250 ok");
            else if (verb === "DATA") {
              reply("DATA", "354 go");
              if (!failing.DATA) inData = true;
            } else if (verb === "QUIT") say("221 bye");
            else say("500 what");
          }
        },
      });
      if (greet) say("220 fake.example ESMTP");
      return {
        readable,
        writable,
        close() {},
        startTls: () => make(true, false),
      };
    };
    expect(address).toEqual({ hostname: "mail.example.com", port: 587 });
    return make(options.secureTransport === "on", true);
  };
  return { connect, seen };
}

const MAIL: StructuredMail = {
  to: "ada@example.org",
  from: { email: "cloudhal@example.com", name: "Cloudhal Studio" },
  subject: "You're invited",
  text: "Open https://studio.example.com/invite#chinv_SECRET\n.\nThanks",
  headers: { "Auto-Submitted": "auto-generated" },
};
const opts = (connect: SmtpConnect, log: string[] = []) => ({
  url: "smtp://cloudhal:s3cret-pw@mail.example.com",
  from: "cloudhal@example.com",
  helo: "studio.example.com",
  connect,
  log: (l: string) => log.push(l),
  sleep: async () => {},
  delaysMs: [0, 0],
});

describe("SMTP URL", () => {
  it("is STARTTLS or implicit TLS, never plain, and never echoes the URL", () => {
    expect(parseSmtpUrl("smtp://u%40x:p%3Aw@mail.example.com")).toEqual({
      host: "mail.example.com",
      port: 587,
      tls: "starttls",
      user: "u@x",
      pass: "p:w",
    });
    expect(parseSmtpUrl("smtps://relay:2465")).toEqual({
      host: "relay",
      port: 2465,
      tls: "implicit",
    });
    expect(() => parseSmtpUrl("http://u:topsecret@mail")).toThrow(/no unencrypted mode/);
    expect(() => parseSmtpUrl("smtp://u:topsecret@mail/x")).toThrow(/no path/);
    expect(() => parseSmtpUrl("smtp://:topsecret@mail")).toThrow(/no user/);
    for (const bad of ["http://u:topsecret@mail", "nope topsecret", "smtp://:topsecret@mail"])
      expect(() => parseSmtpUrl(bad)).toThrow(expect.not.stringContaining("topsecret") as never);
  });
});

describe("SMTP message", () => {
  it("encodes headers, base64 bodies and dot-stuffs", () => {
    expect(encodeHeader("Plain subject")).toBe("Plain subject");
    expect(encodeHeader("Davet: Güler\r\nBcc: x@y")).toMatch(/^=\?UTF-8\?B\?/);
    expect(encodeHeader("Davet: Güler\r\nBcc: x@y")).not.toContain("\nBcc");
    const m = buildMessage(
      { ...MAIL, html: "<p>hi</p>" },
      { messageId: "<id@example.com>", date: new Date(0), boundary: "B" },
    );
    expect(m).toContain('From: "Cloudhal Studio" <cloudhal@example.com>\r\n');
    expect(m).toContain("To: <ada@example.org>\r\n");
    expect(m).toContain("Auto-Submitted: auto-generated\r\n");
    expect(m).toContain('Content-Type: multipart/alternative; boundary="B"');
    expect(m).not.toContain("chinv_SECRET"); // base64, so no line of the text is a raw line
    expect(dotStuff("a\r\n.b\r\n..c")).toBe("a\r\n..b\r\n...c");
  });
});

describe("SMTP sending", () => {
  it("upgrades with STARTTLS before AUTH, sends the message, logs no body or password", async () => {
    const { connect, seen } = server();
    const log: string[] = [];
    const { messageId } = await sendMail(MAIL, opts(connect, log));
    expect(messageId).toMatch(/^<[0-9a-f-]{36}@example\.com>$/);
    const verbs = seen.commands.map((c) => c.split(/[ :]/)[0]);
    expect(verbs).toEqual(["EHLO", "STARTTLS", "EHLO", "AUTH", "MAIL", "RCPT", "DATA", "QUIT"]);
    const auth = seen.commands.findIndex((c) => c.startsWith("AUTH"));
    expect(seen.tls[auth]).toBe(true);
    expect(seen.tls[0]).toBe(false);
    expect(Buffer.from(seen.commands[auth]?.slice(11) ?? "", "base64").toString()).toBe(
      "\0cloudhal\0s3cret-pw",
    );
    expect(seen.commands).toContain("MAIL FROM:<cloudhal@example.com>");
    expect(seen.data).toContain(`Message-ID: ${messageId}`);
    const text = Buffer.from(
      seen.data.split("\r\n\r\n")[1]?.replaceAll("\r\n", "") ?? "",
      "base64",
    ).toString();
    expect(text).toBe(MAIL.text);
    expect(log).toEqual([
      expect.stringMatching(
        /^smtp: sent to …@example\.org via mail\.example\.com:587 \(STARTTLS\), attempt 1/,
      ),
    ]);
    expect(log.join()).not.toMatch(/s3cret|chinv_|ada@/);
  });

  it("uses AUTH LOGIN when PLAIN is not offered", async () => {
    const { connect, seen } = server({ auth: "LOGIN" });
    await sendMail(MAIL, opts(connect));
    expect(seen.commands).toContain("AUTH LOGIN");
    expect(seen.commands).toContain(Buffer.from("s3cret-pw").toString("base64"));
  });

  it("refuses a server without STARTTLS before sending anything else, and does not retry", async () => {
    const { connect, seen } = server({ starttls: false });
    const log: string[] = [];
    await expect(sendMail(MAIL, opts(connect, log))).rejects.toMatchObject({
      code: "E_SMTP_TLS_UNAVAILABLE",
    });
    expect(seen.commands).toEqual(["EHLO studio.example.com"]);
    expect(seen.connections).toBe(1);
    expect(log.join()).not.toContain("s3cret");
  });

  it("retries a 4xx reply, bounded, and never a 5xx one", async () => {
    const busy = server({ fail: { RCPT: "451 4.3.0 try later" }, times: 2 });
    const log: string[] = [];
    await sendMail(MAIL, opts(busy.connect, log));
    expect(busy.seen.connections).toBe(3);
    expect(log[0]).toMatch(/attempt 1 .* failed: E_SMTP_TEMPORARY: RCPT TO: 451 .*retrying/);
    expect(log[2]).toMatch(/sent .* attempt 3/);

    const down = server({ fail: { MAIL: "421 4.3.2 closing" }, times: 9 });
    await expect(sendMail(MAIL, opts(down.connect))).rejects.toMatchObject({
      code: "E_SMTP_TEMPORARY",
    });
    expect(down.seen.connections).toBe(3);

    const denied = server({ fail: { AUTH: "535 5.7.8 bad credentials" } });
    await expect(sendMail(MAIL, opts(denied.connect))).rejects.toMatchObject({
      code: "E_SMTP_AUTH",
    });
    expect(denied.seen.connections).toBe(1);

    const rejected = server({ fail: { RCPT: "550 5.1.1 no such user" } });
    await expect(sendMail(MAIL, opts(rejected.connect))).rejects.toMatchObject({
      code: "E_SMTP_REJECTED",
    });
    expect(rejected.seen.connections).toBe(1);
  });

  it("retries a connection error and times out a silent server", async () => {
    let n = 0;
    const flaky: SmtpConnect = (a, o) => {
      n++;
      if (n === 1) throw new Error("connection refused");
      return server().connect(a, o);
    };
    await sendMail(MAIL, opts(flaky));
    expect(n).toBe(2);
    const silent: SmtpConnect = () => ({
      readable: new ReadableStream(),
      writable: new WritableStream(),
      close() {},
      startTls() {
        throw new Error("no");
      },
    });
    await expect(
      sendMail(MAIL, { ...opts(silent), replyTimeoutMs: 20, delaysMs: [] }),
    ).rejects.toMatchObject({ code: "E_SMTP_TIMEOUT" });
  });

  it("takes a sender without a name as a plain address (#957)", async () => {
    const { connect, seen } = server();
    const { messageId } = await sendMail({ ...MAIL, from: "cloudhal@example.com" }, opts(connect));
    expect(messageId).toMatch(/@example\.com>$/);
    expect(seen.commands).toContain("MAIL FROM:<cloudhal@example.com>");
    const at = { messageId, date: new Date(0), boundary: "B" };
    const plain = buildMessage({ ...MAIL, from: "cloudhal@example.com" }, at);
    expect(plain).toBe(buildMessage({ ...MAIL, from: { email: "cloudhal@example.com" } }, at));
  });

  it("sends only from CLOUDHAL_MAIL_FROM, to a plain address", async () => {
    const { connect, seen } = server();
    for (const from of [{ email: "ceo@example.com" }, "ceo@example.com", ""])
      await expect(sendMail({ ...MAIL, from }, opts(connect))).rejects.toMatchObject({
        code: "E_SMTP_SENDER",
      });
    await expect(
      sendMail({ ...MAIL, to: "a@example.org>\r\nRCPT TO:<b@example.org" }, opts(connect)),
    ).rejects.toMatchObject({ code: "E_SMTP_ADDRESS" });
    expect(seen.connections).toBe(0);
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
const PEM = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----";

describe("SMTP settings and config", () => {
  it("is off without CLOUDHAL_SMTP_URL and checks the rest when it is set", () => {
    expect(readSettings(ENV).mail).toBeUndefined();
    expect(smtpServices(readSettings(ENV))).toEqual([]);
    expect(() => readSettings({ ...ENV, CLOUDHAL_SMTP_URL: "smtp://u:topsecret@mail" })).toThrow(
      /CLOUDHAL_MAIL_FROM/,
    );
    expect(() =>
      readSettings({
        ...ENV,
        CLOUDHAL_SMTP_URL: "plain://u:topsecret@mail",
        CLOUDHAL_MAIL_FROM: "a@b.co",
      }),
    ).toThrow(expect.not.stringContaining("topsecret") as never);
    const s = readSettings(
      {
        ...ENV,
        CLOUDHAL_SMTP_URL: "smtp://u:topsecret@mailpit:1025",
        CLOUDHAL_MAIL_FROM: "cloudhal@example.com",
        CLOUDHAL_MAIL_FROM_NAME: "Studio",
        CLOUDHAL_SMTP_CA_FILE: "/certs/ca.pem",
        CLOUDHAL_BASE_URL: "https://studio.example.com",
      },
      () => `${PEM}\n${PEM}\n`,
    );
    expect(s.mail).toEqual({
      from: "cloudhal@example.com",
      fromName: "Studio",
      helo: "studio.example.com",
      caCertificates: [`${PEM}\n`, `${PEM}\n`],
      formsTo: [],
      formsNewsletter: false,
    });
    expect(smtpAdminBindings(s)).toEqual([
      '(name = "EMAIL", service = "smtp")',
      '(name = "CLOUDHAL_MAIL_FROM", text = "cloudhal@example.com")',
      '(name = "CLOUDHAL_MAIL_FROM_NAME", text = "Studio")',
    ]);
    const [network, worker] = smtpServices(s, () => "export const x = 1;");
    expect(network).toContain('allow = ["public", "private"]');
    expect(network).toContain("trustBrowserCas = true, trustedCertificates = [");
    expect(worker).toContain('globalOutbound = "smtp-network"');
    expect(worker).toContain('(name = "SMTP_URL", fromEnvironment = "CLOUDHAL_SMTP_URL")');
    expect(worker).not.toContain("topsecret");
    expect(() =>
      readSettings(
        {
          ...ENV,
          CLOUDHAL_SMTP_URL: "smtps://m",
          CLOUDHAL_MAIL_FROM: "a@b.co",
          CLOUDHAL_SMTP_CA_FILE: "/x",
        },
        () => "not a pem",
      ),
    ).toThrow(/holds no PEM certificate/);
    expect(pemCertificates("junk")).toEqual([]);
  });

  it("embeds a client module with no imports, and a wrapper that imports only it", () => {
    const src = smtpClientSource();
    expect(src).toContain("export async function sendMail");
    expect(src).not.toMatch(/^\s*import\s/m);
    expect(src).not.toMatch(/\binterface\s+SmtpTarget\b/);
    const imports = [...SMTP_WORKER_SOURCE.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
    expect(imports).toEqual(["cloudflare:workers", "cloudflare:sockets", "./smtp-client.js"]);
  });
});

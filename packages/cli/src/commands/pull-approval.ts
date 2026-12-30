/**
 * RFC-0064: a `cloudhal pull` that has no deployment token asks the Owner. It opens Studio's
 * approval page and listens on 127.0.0.1 for the browser to bring the answer back: a one-use code,
 * which it exchanges, with a secret only this process knows, for a token that reads this one site
 * for an hour. The token stays in memory; it is never written or printed.
 */
import { spawn } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { brief } from "./push-answers.ts";

export const APPROVAL_MINUTES = 10;
const HOST = "127.0.0.1";

export interface ApprovalOptions {
  readonly adminUrl: string;
  readonly siteId: string;
  readonly fetch: typeof fetch;
  readonly log: (line: string) => void;
  /** Ctrl-C while waiting. */
  readonly signal?: AbortSignal | undefined;
  /** Opens the page in the browser; injected in tests. */
  readonly open?: ((url: string) => void) | undefined;
  readonly timeoutMs?: number | undefined;
}

export interface Approval {
  readonly token: string;
  /** Tells the deployment that the copy is done; the token ends by itself otherwise. */
  end(): Promise<void>;
}

const NOTHING = "Nothing was copied.";

/** A person's name as the deployment sent it, without what a terminal would act on. */
const printable = (name: unknown): string =>
  typeof name === "string" ? name.replace(/\p{C}/gu, "").slice(0, 80) : "";

/** Best effort: the address is printed too. */
export function openInBrowser(url: string): void {
  const [command, args] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
        : ["xdg-open", [url]];
  const child = spawn(command as string, args as string[], { stdio: "ignore", detached: true });
  child.on("error", () => {});
  child.unref();
}

const same = (a: string, b: string): boolean =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** The code or the refusal in the browser's request, or undefined for anything not for us. */
function answerIn(url: string | undefined, state: string): { code?: string } | undefined {
  const at = URL.parse(url ?? "", `http://${HOST}`);
  if (at?.pathname !== "/") return undefined;
  const given = at.searchParams.get("state") ?? "";
  if (!/^[A-Za-z0-9_-]+$/.test(given) || !same(given, state)) return undefined;
  const code = at.searchParams.get("code");
  if (code) return { code };
  return at.searchParams.get("error") === "access_denied" ? {} : undefined;
}

/** Listens on a free port of this computer, for one answer that carries `state`. */
async function listen(state: string) {
  let give: (answer: { code?: string }) => void = () => {};
  const answer = new Promise<{ code?: string }>((resolve) => {
    give = resolve;
  });
  const server: Server = createServer((req, res) => {
    const got = req.method === "GET" ? answerIn(req.url, state) : undefined;
    res.writeHead(got ? 200 : 404, {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      connection: "close",
    });
    res.end(
      got
        ? "Cloudhal has your answer. You can close this tab and go back to the terminal.\n"
        : "Not found.\n",
    );
    if (got) give(got);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, HOST, resolve);
  });
  return {
    port: (server.address() as AddressInfo).port,
    answer,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}

/** The answer, or an error once the time is up or the person stops the command. */
async function waitFor<T>(answer: Promise<T>, ms: number, signal?: AbortSignal): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  let stop: (() => void) | undefined;
  try {
    return await Promise.race([
      answer,
      new Promise<never>((_, reject) => {
        const late = `nobody approved the copy within ${APPROVAL_MINUTES} minutes. ${NOTHING} Run the command again to ask again.`;
        timer = setTimeout(() => reject(new Error(late)), ms);
        stop = () => reject(new Error(`stopped. ${NOTHING}`));
        if (signal?.aborted) stop();
        else signal?.addEventListener("abort", stop, { once: true });
      }),
    ]);
  } finally {
    clearTimeout(timer);
    if (stop) signal?.removeEventListener("abort", stop);
  }
}

/** Whether the deployment takes approvals: it says so to anyone (`/api/health`). */
async function takesApprovals(o: ApprovalOptions): Promise<boolean> {
  let res: Response;
  try {
    res = await o.fetch(new URL("/api/health", o.adminUrl));
  } catch (e) {
    throw new Error(`${new URL(o.adminUrl).origin} did not answer: ${(e as Error).message}`);
  }
  const health = (await res.json().catch(() => null)) as { exportGrants?: unknown } | null;
  return res.ok && health?.exportGrants === 1;
}

async function redeem(o: ApprovalOptions, code: string, verifier: string): Promise<Approval> {
  const res = await o.fetch(new URL("/api/export-grants/redeem", o.adminUrl), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, verifier }),
  });
  const text = await res.text();
  // The answer is not quoted when it succeeded: it holds the token.
  if (!res.ok)
    throw new Error(`the approval was not accepted (${res.status}): ${brief(text)}. ${NOTHING}`);
  let given: Record<string, unknown> = {};
  try {
    given = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // checked below
  }
  const { token, siteId, approvedBy } = given;
  if (typeof token !== "string" || siteId !== o.siteId)
    throw new Error(`the deployment's answer to the approval was not understood. ${NOTHING}`);
  o.log(`Approved by ${printable(approvedBy) || "the Owner"}. Reading the site …`);
  return {
    token,
    end: async () => {
      // Without a signal: it runs after Ctrl-C too. The token ends within the hour anyway.
      await o
        .fetch(new URL("/api/export-grants/current", o.adminUrl), {
          method: "DELETE",
          headers: { authorization: `Bearer ${token}` },
        })
        .catch(() => {});
    },
  };
}

/** Asks the Owner in Studio and waits; throws with one sentence when there is no approval. */
export async function askOwner(o: ApprovalOptions): Promise<Approval> {
  if (!(await takesApprovals(o)))
    throw new Error(
      "this deployment cannot ask its Owner to approve a copy: that needs Cloudhal 0.21.0 or later there, with accounts in Studio. Update it, then run the command again.",
    );
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(24).toString("base64url");
  const listener = await listen(state);
  try {
    const page = new URL("/pull/approve", o.adminUrl);
    page.search = String(
      new URLSearchParams({
        site: o.siteId,
        challenge: createHash("sha256").update(verifier).digest("base64url"),
        port: String(listener.port),
        state,
      }),
    );
    o.log(`Approve this copy in Studio, in a browser on this computer:\n  ${page}`);
    o.log(`Waiting for approval (${APPROVAL_MINUTES} minutes, Ctrl-C to stop) …`);
    (o.open ?? openInBrowser)(String(page));
    const ms = o.timeoutMs ?? APPROVAL_MINUTES * 60_000;
    const { code } = await waitFor(listener.answer, ms, o.signal);
    if (code === undefined) throw new Error(`the copy was cancelled in Studio. ${NOTHING}`);
    return await redeem(o, code, verifier);
  } finally {
    listener.close();
  }
}

/**
 * Reader forms on the site (RFC-0053 §3 as amended by RFC-0057 §5), shared by the Cloudflare Site
 * Worker entry and the Node middleware (`cloudhal dev`). Worker-safe: no Node module.
 *
 * `SiteForms` holds one site's per-isolate state (the keyring, the isolate rate limits, the replay
 * cache, the memoised settings and published pointer, the resolved Forms) and answers two
 * endpoints before Astro, never cached:
 *
 * - `GET /__cloudhal/forms/challenge?form=<ref>`: a proof-of-work challenge (`no-store`);
 * - `POST /__cloudhal/forms`: a reader's post, checked against the **published** Form and
 *   delivered to the site's destinations. Nothing is stored (invariant 1).
 * - `GET`/`POST /__cloudhal/forms/confirm`: a newsletter signup's confirmation (RFC-0057 §8,
 *   `forms-confirm.ts`); a runtime without `confirmMail` answers a newsletter post `503`.
 *
 * Everything else is `@cloudhal/forms`' pipeline. Without a usable `CLOUDHAL_FORMS_KEY` both
 * endpoints answer `404`: forms are off. Errors are logged by code and destination id only.
 */
import { CommentLimiter, memoize, ReplayCache, type TurnstileResult } from "@cloudhal/comments";
import type { ContentEntry, FormRef, Page, Site } from "@cloudhal/core-contracts";
import { entryPath } from "@cloudhal/core-ts";
import {
  FORMS_CONFIRM_PATH,
  type FormKeyring,
  type FormLogEvent,
  type FormPipelineDeps,
  type FormSettings,
  FormSpecCache,
  type FormsKeyEnv,
  type FormTransports,
  formChallengeResponse,
  formKeyring,
  formResponse,
  handleFormChallenge,
  handleFormConfirm,
  handleFormPost,
  keyringInputOf,
  type PublishedNodes,
} from "@cloudhal/forms";
import type { SqlFormStore } from "@cloudhal/forms/sql";
import type { CommentsRateLimit } from "./comments.ts";
import { type ConfirmMessage, confirmMessage, confirmPage } from "./forms-confirm.ts";
import type { GraphSource } from "./source.ts";

export const FORMS_PATH = "/__cloudhal/forms";
export const FORMS_CHALLENGE_PATH = "/__cloudhal/forms/challenge";
export const FORMS_TURNSTILE_SECRET = "turnstile";
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
/** Settings and the published pointer are re-read at most this often per isolate. */
export const FORMS_MEMO_MS = 60_000;
/** `CLOUDHAL_FORMS_KEY` needs at least this many characters (as `deriveFormKeys` checks). */
export const MIN_FORMS_KEY_LENGTH = 32;

export const isFormsPath = (pathname: string): boolean =>
  pathname === FORMS_PATH || pathname === FORMS_CHALLENGE_PATH || pathname === FORMS_CONFIRM_PATH;

/** Whether a deployment secret can carry the form keys (else forms are off). */
export const usableFormsKey = (secret: string | undefined): secret is string =>
  typeof secret === "string" && secret.length >= MIN_FORMS_KEY_LENGTH;

export interface SiteFormsOptions {
  readonly siteId: string;
  /** `CLOUDHAL_FORMS_KEY`. */
  readonly secret: string | undefined;
  /**
   * #546: after a rotation, `CLOUDHAL_FORMS_KEY_PREVIOUS` and `CLOUDHAL_FORMS_KEY_VERSION`: open
   * challenges, confirmation links and stored secrets of the previous key still work.
   */
  readonly rotation?: FormsKeyEnv | undefined;
  /** The settings store; it gets the keyring to open the stored secrets. */
  readonly store: (keyring: FormKeyring) => Promise<SqlFormStore>;
  readonly site: () => Promise<Site | undefined>;
  readonly snapshot: (id: string) => Promise<GraphSource>;
  readonly hosts?: readonly string[];
  readonly acceptRequestHost?: (host: string) => boolean;
  /** The optional `FORMS_RL` binding. */
  readonly rateLimit?: CommentsRateLimit | undefined;
  /** What this runtime can deliver through (see `@cloudhal/forms`' `transports.ts`). */
  readonly transports: FormTransports;
  /** Sends a newsletter confirmation mail to the reader (RFC-0057 §8); absent, signups are off. */
  readonly confirmMail?: ((message: ConfirmMessage) => Promise<void>) | undefined;
  /** For Turnstile's `siteverify` (tests replace it). */
  readonly fetch?: typeof fetch;
  readonly now?: () => Date;
  /** Codes and ids only (never a value). */
  readonly log?: (event: FormLogEvent) => void;
  readonly onError?: (message: string, error?: unknown) => void;
}

const NO_STORE = { "cache-control": "no-store" } as const;
const notFound = () => Response.json({ error: "not_found" }, { status: 404, headers: NO_STORE });

/** The published snapshot as the resolver reads it. */
function publishedNodes(siteId: string, snapshotId: string, source: GraphSource): PublishedNodes {
  return {
    siteId,
    snapshotId,
    page: async (id) => (await source.pages()).find((p: Page) => p.id === id),
    entry: async (id) => source.entryById?.(id),
    site: () => source.site(),
    path: async (node) =>
      node.kind === "page"
        ? node.page.path
        : entryPath(await source.site(), node.entry as ContentEntry),
  };
}

/**
 * Per-isolate form state of one site. Create one per isolate and `reset()` it on a purge (a
 * settings change purges, so the next post reads them again).
 */
export class SiteForms {
  readonly #o: SiteFormsOptions;
  readonly #now: () => Date;
  readonly #replay = new ReplayCache();
  readonly #specs = new FormSpecCache();
  readonly #settings: ReturnType<typeof memoize<FormSettings>>;
  readonly #site: ReturnType<typeof memoize<Site | undefined>>;
  #limiter: { rate: number; limiter: CommentLimiter } | undefined;
  #ring: Promise<FormKeyring> | undefined;

  constructor(options: SiteFormsOptions) {
    this.#o = options;
    this.#now = options.now ?? (() => new Date());
    const now = () => this.#now().getTime();
    this.#settings = memoize(
      async () => (await options.store(await this.#keyring())).settings(options.siteId),
      { ttlMs: FORMS_MEMO_MS, now },
    );
    this.#site = memoize(() => options.site(), { ttlMs: FORMS_MEMO_MS, now });
  }

  /** Forms can be answered at all: the deployment has a usable key. */
  get available(): boolean {
    return usableFormsKey(this.#o.secret);
  }

  /** Forget the memoised settings and pointer (after a purge). */
  reset(): void {
    this.#settings.reset();
    this.#site.reset();
  }

  #keyring(): Promise<FormKeyring> {
    this.#ring ??= formKeyring(keyringInputOf(this.#o.secret as string, this.#o.rotation));
    this.#ring.catch(() => {
      this.#ring = undefined;
    });
    return this.#ring;
  }

  /** One limiter per rate: a settings change starts fresh buckets. */
  #limit(rate: number): CommentLimiter {
    if (this.#limiter?.rate !== rate)
      this.#limiter = { rate, limiter: new CommentLimiter({ submissionsPerMinute: rate }) };
    return this.#limiter.limiter;
  }

  async #resolve(ref: FormRef) {
    const site = await this.#site();
    if (!site?.publishedSnapshotId) return null;
    const source = await this.#o.snapshot(site.publishedSnapshotId);
    return this.#specs.resolve(
      publishedNodes(this.#o.siteId, site.publishedSnapshotId, source),
      ref,
    );
  }

  async #hosts(requestHost: string): Promise<string[]> {
    let site: Site | undefined;
    try {
      site = await this.#site();
    } catch (error) {
      this.#o.onError?.("forms: reading the site failed", error);
    }
    const hosts = [
      ...(site?.domains ?? []).map((d) => d.hostname.toLowerCase()),
      ...(this.#o.hosts ?? []).map((h) => h.toLowerCase()),
    ];
    const host = requestHost.toLowerCase();
    const at = host.lastIndexOf(":");
    const bare = at > 0 && !host.includes("]", at) ? host.slice(0, at) : host;
    if (this.#o.acceptRequestHost?.(bare)) hosts.push(host);
    return hosts;
  }

  #turnstile(store: SqlFormStore): NonNullable<FormPipelineDeps["turnstile"]> {
    const doFetch = this.#o.fetch ?? fetch;
    const siteId = this.#o.siteId;
    return async ({ token, remoteip, idempotencyKey }): Promise<TurnstileResult> => {
      const secret = await store.readSecret(siteId, FORMS_TURNSTILE_SECRET);
      if (!secret) throw new Error("no Turnstile secret is stored for this site");
      const body = new FormData();
      body.set("secret", secret);
      body.set("response", token);
      body.set("remoteip", remoteip);
      body.set("idempotency_key", idempotencyKey);
      const res = await doFetch(SITEVERIFY, { method: "POST", body });
      if (!res.ok) throw new Error(`siteverify answered ${res.status}`);
      const answer = (await res.json()) as Record<string, unknown>;
      return {
        success: answer.success === true,
        ...(typeof answer.hostname === "string" ? { hostname: answer.hostname } : {}),
        ...(typeof answer.action === "string" ? { action: answer.action } : {}),
      };
    };
  }

  async #deps(request: Request, clientAddress: string): Promise<FormPipelineDeps> {
    const ring = await this.#keyring();
    const store = await this.#o.store(ring);
    const settings = await this.#settings();
    const binding = this.#o.rateLimit;
    return {
      siteId: this.#o.siteId,
      hosts: await this.#hosts(request.headers.get("host") ?? new URL(request.url).host),
      clientAddress,
      now: this.#now,
      settings: async () => settings,
      keys: ring.keys,
      ...(ring.previous ? { previousKeys: ring.previous.keys } : {}),
      limiter: this.#limit(settings.rate),
      replay: this.#replay,
      resolve: (ref) => this.#resolve(ref),
      turnstile: this.#turnstile(store),
      ...(binding
        ? { rateLimit: async (key: string) => (await binding.limit({ key })).success }
        : {}),
      delivery: {
        transports: this.#o.transports,
        secret: (name) => store.readSecret(this.#o.siteId, name),
      },
      ...(this.#o.confirmMail
        ? { confirm: this.#confirm(ring, request, this.#o.confirmMail) }
        : {}),
      ...(this.#o.log ? { log: this.#o.log } : {}),
    };
  }

  /** Newsletter confirmations: the mail is worded here, in the signup's language. */
  #confirm(
    keyring: FormKeyring,
    request: Request,
    send: (message: ConfirmMessage) => Promise<void>,
  ): NonNullable<FormPipelineDeps["confirm"]> {
    const origin = new URL(request.url).origin;
    return {
      keyring,
      mail: async (mail) => send(confirmMessage(mail, origin, await this.#siteName(origin))),
    };
  }

  async #siteName(origin: string): Promise<string> {
    const site = await this.#site().catch(() => undefined);
    return site?.name ?? new URL(origin).host;
  }

  /**
   * Answers a form endpoint, or `undefined` for any other path. `clientAddress` is the address the
   * runtime vouches for (Cloudflare's `CF-Connecting-IP`, Node's socket address).
   */
  async handle(
    request: Request,
    extra: { clientAddress?: string | undefined } = {},
  ): Promise<Response | undefined> {
    const url = new URL(request.url);
    if (!isFormsPath(url.pathname)) return undefined;
    if (!this.available) return notFound();
    // As for comments: a proxy in front may send its own `Host`; the routed URL decides.
    const host = request.headers.get("host");
    if (host !== null && host.toLowerCase() !== url.host.toLowerCase()) {
      const headers = new Headers(request.headers);
      headers.set("host", url.host);
      request = new Request(request, { headers });
    }
    try {
      const deps = await this.#deps(request, extra.clientAddress?.trim() || "unknown");
      if (url.pathname === FORMS_CHALLENGE_PATH)
        return formChallengeResponse(await handleFormChallenge(request, deps));
      if (url.pathname === FORMS_CONFIRM_PATH) {
        const site = await this.#site().catch(() => undefined);
        return confirmPage(await handleFormConfirm(request, deps), {
          locale: site?.defaultLocale ?? "en",
          siteName: await this.#siteName(url.origin),
          method: request.method,
        });
      }
      return formResponse(await handleFormPost(request, deps));
    } catch (error) {
      // a store or keyring failure: never the post's values
      this.#o.onError?.("forms: request failed", error instanceof Error ? error.name : undefined);
      return Response.json({ error: "try_again" }, { status: 503, headers: NO_STORE });
    }
  }
}

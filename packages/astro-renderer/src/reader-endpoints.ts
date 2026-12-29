/**
 * The reader endpoints of the Site Worker (RFC-0053 §3: one dispatch, so the entry stays small):
 * reader comments (`/__cloudhal/comments…`, RFC-0007 §6) and reader forms (`/__cloudhal/forms…`,
 * RFC-0057 §5). Both are answered before Astro and never cached, with `CF-Connecting-IP` (set by
 * Cloudflare's edge, a client's own value overwritten) as the client address, and keep one
 * per-isolate state per site, reset on a purge. A Worker serving no site answers them `404`.
 */
import { SqlCommentStore } from "@cloudhal/comments/sql";
import type { Site } from "@cloudhal/core-contracts";
import { workersTransport } from "@cloudhal/core-ts/media";
import {
  type FormMailBinding,
  type FormTransports,
  mailTransport,
  serviceTransport,
  webhookTransport,
} from "@cloudhal/forms";
import { SqlFormStore } from "@cloudhal/forms/sql";
import { type CommentsRateLimit, isCommentsPath, SiteComments } from "./comments.ts";
import { isFormsPath, SiteForms, type SiteFormsOptions } from "./forms.ts";
import type { GraphSource } from "./source.ts";

export interface ReaderEnv {
  DB?: D1Database;
  /**
   * Reader comments (RFC-0007 §15.4): the deployment secret the comment keys are derived from
   * (proof-of-work MACs, email encryption and hashes, stored owner secrets). Without it — or with
   * fewer than 32 characters — comments are off: the endpoints answer `404`, pages show none.
   */
  CLOUDHAL_COMMENTS_KEY?: string;
  /**
   * Optional Workers Rate Limiting binding (`comments.rateLimit` in cloudhal.json, RFC-0007 §6.5):
   * submissions per client across isolates, keyed by an HMAC under `CLOUDHAL_COMMENTS_KEY`.
   */
  COMMENTS_RL?: CommentsRateLimit;
  /**
   * Reader forms (RFC-0057): the deployment secret the form keys come from (proof of work, sealed
   * destination secrets, the rate-limit key). Without a usable one forms are off: the endpoints
   * answer `404` and Forms draw disabled.
   */
  CLOUDHAL_FORMS_KEY?: string;
  /** #546: the key before a rotation, and the current key's version (see `FormsKeyEnv`). */
  CLOUDHAL_FORMS_KEY_PREVIOUS?: string;
  CLOUDHAL_FORMS_KEY_VERSION?: string;
  /** Optional Workers Rate Limiting binding for form posts, keyed by `formRateLimitKey`. */
  FORMS_RL?: CommentsRateLimit;
  /** `send_email` binding for `mailbox` destinations (verified recipients only). */
  FORMS_EMAIL?: FormMailBinding;
  /**
   * RFC-0057 §8: an unrestricted `send_email` binding (Email Service) for newsletter confirmation
   * mails to the address a reader typed: kit words and a link, never an answer. Without it,
   * newsletter Forms answer `503` and nothing is sent.
   */
  FORMS_CONFIRM_EMAIL?: FormMailBinding;
  /** The sender of form mail (`forms.mailFrom`), else `CLOUDHAL_MAIL_FROM`. */
  CLOUDHAL_FORMS_FROM?: string;
  CLOUDHAL_MAIL_FROM?: string;
  [binding: string]: unknown;
}

export interface ReaderBackend {
  readonly sql: () => import("@cloudhal/storage").SqlDriver;
  readonly site: () => Promise<Site | undefined>;
  readonly snapshot: (id: string) => Promise<GraphSource>;
}

export interface ReaderEndpointsOptions {
  /** The build has the comments module (`comments.available` was not false). */
  readonly commentsAvailable: boolean;
  readonly backend: (siteId: string) => ReaderBackend;
  /** The hosts a site answers on besides `Site.domains`. */
  readonly hosts: (env: ReaderEnv, siteId: string) => Promise<string[]>;
  readonly onError: (message: string, error?: unknown) => void;
}

const NO_STORE = { "cache-control": "no-store" } as const;
const isWorkersDev = (host: string) => host.endsWith(".workers.dev");

/** What this Worker can deliver form posts through. */
function formTransports(env: ReaderEnv, ownHosts: readonly string[]): FormTransports {
  const from = env.CLOUDHAL_FORMS_FROM ?? env.CLOUDHAL_MAIL_FROM;
  return {
    webhook: webhookTransport(workersTransport(), { blockedHosts: ownHosts }),
    service: serviceTransport(env),
    ...(env.FORMS_EMAIL && from ? { email: mailTransport(env.FORMS_EMAIL, { email: from }) } : {}),
  };
}

/** Newsletter confirmations through `FORMS_CONFIRM_EMAIL`, from the forms sender. */
function confirmMailer(env: ReaderEnv): SiteFormsOptions["confirmMail"] {
  const from = env.CLOUDHAL_FORMS_FROM ?? env.CLOUDHAL_MAIL_FROM;
  const binding = env.FORMS_CONFIRM_EMAIL;
  if (!binding || !from) return undefined;
  return async (m) => {
    await binding.send({
      to: m.to,
      from, // never `{ email }` without a name: Email Service refuses it (#957)
      subject: m.subject,
      text: m.text,
      // RFC 3834: auto-responders must not answer.
      headers: { "Auto-Submitted": "auto-generated" },
    });
  };
}

/** One per isolate: the per-site comment and form state. */
export class ReaderEndpoints {
  readonly #o: ReaderEndpointsOptions;
  readonly #comments = new Map<string, SiteComments>();
  readonly #forms = new Map<string, SiteForms>();

  constructor(options: ReaderEndpointsOptions) {
    this.#o = options;
  }

  /** Forget a site's memoised settings and pointer (after a purge). */
  reset(siteId: string): void {
    this.#comments.get(siteId)?.reset();
    this.#forms.get(siteId)?.reset();
  }

  async #siteComments(env: ReaderEnv, siteId: string): Promise<SiteComments> {
    const known = this.#comments.get(siteId);
    if (known) return known;
    const { sql, site, snapshot } = this.#o.backend(siteId);
    let store: SqlCommentStore | undefined;
    const comments = new SiteComments({
      siteId,
      secret: env.CLOUDHAL_COMMENTS_KEY,
      available: this.#o.commentsAvailable,
      store: async () => {
        store ??= new SqlCommentStore(sql());
        return store;
      },
      site,
      snapshot,
      hosts: await this.#o.hosts(env, siteId),
      acceptRequestHost: isWorkersDev,
      rateLimit: env.COMMENTS_RL,
      onError: this.#o.onError,
    });
    this.#comments.set(siteId, comments);
    return comments;
  }

  async #siteForms(env: ReaderEnv, siteId: string): Promise<SiteForms> {
    const known = this.#forms.get(siteId);
    if (known) return known;
    const { sql, site, snapshot } = this.#o.backend(siteId);
    const hosts = await this.#o.hosts(env, siteId);
    let store: SqlFormStore | undefined;
    const forms = new SiteForms({
      siteId,
      secret: env.CLOUDHAL_FORMS_KEY,
      rotation: env,
      store: async (keyring) => {
        store ??= new SqlFormStore(sql(), { keyring });
        return store;
      },
      site,
      snapshot,
      hosts,
      acceptRequestHost: isWorkersDev,
      rateLimit: env.FORMS_RL,
      // a webhook never posts back into this deployment
      transports: formTransports(env, [...hosts, "*.workers.dev"]),
      confirmMail: confirmMailer(env),
      log: (e) =>
        console.warn(
          `cloudhal: form delivery ${e.code}${e.destinationId ? ` ${e.destinationId}` : ""}${e.status ? ` ${e.status}` : ""}`,
        ),
      onError: this.#o.onError,
    });
    this.#forms.set(siteId, forms);
    return forms;
  }

  /** The answer to a reader endpoint, or `undefined` for any other path. */
  async answer(
    request: Request,
    env: ReaderEnv,
    siteId: string | undefined,
  ): Promise<Response | undefined> {
    const path = new URL(request.url).pathname;
    const comments = isCommentsPath(path);
    if (!comments && !isFormsPath(path)) return undefined;
    if (!siteId) return Response.json({ error: "not_found" }, { status: 404, headers: NO_STORE });
    const clientAddress = request.headers.get("cf-connecting-ip") ?? undefined;
    const site = comments
      ? await this.#siteComments(env, siteId)
      : await this.#siteForms(env, siteId);
    return (await site.handle(request, { clientAddress })) as Response;
  }
}

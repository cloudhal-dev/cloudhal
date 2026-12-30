import type {
  ApprovalStore,
  AuditLog,
  LoadedSkill,
  OwnershipResolver,
  PolicyEngine,
  Principal,
} from "@cloudhal/agent-runtime";
import type { AnalyticsService } from "@cloudhal/analytics/service";
import type { Actor } from "@cloudhal/core-contracts";
import type { BundleLimits, PageLimits, SiteGraphStore, StoragePair } from "@cloudhal/core-ts";
import type { SchedulerControl } from "@cloudhal/core-ts/releases";
import type { FormTransports } from "@cloudhal/forms";
import type { SqlFormStore } from "@cloudhal/forms/sql";
import type { CommentsDeps } from "@cloudhal/mcp-server/comments";
import type { SchedulesDeps } from "@cloudhal/mcp-server/schedules";
import type { LiveRooms, MediaToolOptions, RenderDeps } from "@cloudhal/mcp-server/tools";
import type { Context } from "hono";
import type { OauthServer } from "./auth/types.ts";
import type { AgentKeyService, PasskeyService, StaffService } from "./auth.ts";
import type { BuildHub } from "./build.ts";
import type { LiveHub } from "./live/hub.ts";
import type { MailSender } from "./mail.ts";
import type { McpLocalOptions } from "./mcp-local.ts";
import type { McpOauthOptions } from "./mcp-oauth.ts";
import type { PlaygroundOptions } from "./playground.ts";
import type { PreviewMediaSigner } from "./preview-media.ts";
import type { AiDeps } from "./routes/ai.ts";
import type { SiteBuildService } from "./routes/site-build.ts";
import type { UploadSecret } from "./uploads.ts";

/** Resolves who is calling: a session cookie, an API key, … Returns undefined for anonymous. */
export type ActorResolver = (c: Context) => Promise<Actor | undefined>;
/** Like `ActorResolver` but with the caller's scopes (used by the MCP endpoint). */
export type PrincipalResolver = (c: Context) => Promise<Principal | undefined>;

export interface McpMountOptions {
  /** HMAC key (≥ 32 bytes) shared by every instance, so approval state round-trips. */
  readonly stateKey: Uint8Array | string;
  readonly audit?: AuditLog | undefined;
  readonly skills?: LoadedSkill[] | undefined;
  readonly previewBaseUrl?: string | undefined;
  readonly confirmTokenFallback?: boolean | undefined;
  /** Out-of-band approvals for agents' gated calls; also mounts `/api/sites/:id/approvals`. */
  readonly approvals?: ApprovalStore | undefined;
  readonly legacy?: "stateless" | "reject" | undefined;
  /** Same secret as `ApiDeps.preview`: lets `preview_page` return signed links to the deployed site. */
  readonly previewSecret?: string | undefined;
  /** Media settings for the asset tools (fetch transport, host lists; RFC-0004). */
  readonly media?: MediaToolOptions | undefined;
  /** A browser for `render_page` (RFC-0021 §4). */
  readonly render?: RenderDeps | undefined;
  /**
   * RFC-0044 §1: OAuth discovery for remote clients (the `WWW-Authenticate` challenge, the RFC 9728
   * documents, the `insufficient_scope` step-up). Absent: `/mcp` answers a bare 401, as before.
   */
  readonly oauth?: McpOauthOptions | undefined;
  /**
   * RFC-0058 B5: the token `cloudhal studio` writes for `cloudhal mcp`'s local mode. Requests from
   * a loopback address carrying it act as the local MCP client (`mcp-local.ts`). Absent: refused.
   */
  readonly local?: McpLocalOptions | undefined;
}

export interface ApiDeps {
  readonly store: SiteGraphStore;
  /** Studio's Build view (RFC-0020 §6): where page changes are reported; in-process by default. */
  readonly build?: BuildHub;
  /**
   * RFC-0058: the live rooms agents' MCP calls touch and `get_activity` reads (the Durable Objects
   * on Cloudflare, `nodeLive().rooms` on Node). Absent: nothing is touched.
   */
  readonly live?: LiveRooms;
  /**
   * RFC-0058 §2 (A5): the rooms Studio connects to through `/api/sites/:siteId/live…` (the
   * Durable Objects on Cloudflare, `nodeLive()` on Node). Absent: those routes answer 503.
   */
  readonly liveHub?: LiveHub;
  /**
   * The session secret (Better Auth's) the join tokens' key derives from (HKDF, `cloudhal/live/
   * join/v1`), so every isolate reads every token and rotating the secret rotates the key.
   * Absent: a key of this process, which is enough where the rooms are in the process (Node).
   */
  readonly liveSecret?: string | Uint8Array | undefined;
  /** Auth is pluggable; when absent, every request is anonymous (tests, local scripts). */
  readonly resolveActor?: ActorResolver;
  /** When absent, principals derive from `resolveActor` with the actor kind's default scopes. */
  readonly resolvePrincipal?: PrincipalResolver;
  /** Mounts the MCP server at `/mcp` (ADR-0011). */
  readonly mcp?: McpMountOptions;
  /** Enables `/api/sites/:id/activity` (the agent/human audit trail). */
  readonly audit?: AuditLog;
  /** Enables `/api/sites/:id/preview-links` (signed links to drafts/snapshots on the deployed site). */
  readonly preview?: { readonly secret: string };
  /**
   * RFC-0048 §2.2 (`CLOUDHAL_UPLOAD_SECRET`, ≥ 32 bytes): signs upload tickets and agents' upload
   * links ahead of the preview secret and the MCP state key, so it rotates on its own.
   */
  readonly uploadSecret?: string | Uint8Array | undefined;
  /**
   * #383: signed media URLs in Studio's previews (`/api/sites/:id/preview-media/…`). `secret` (any
   * length; the key is derived from it with HKDF) defaults to `preview.secret`; without either,
   * a random key of this process (local tools). The admin Worker passes `CLOUDHAL_PREVIEW_SECRET`
   * or else `BETTER_AUTH_SECRET`. `query` is appended to every URL (the playground's session).
   */
  readonly previewMedia?: {
    readonly secret?: string | Uint8Array | undefined;
    readonly query?: string | undefined;
  };
  /**
   * Mounts `/api/admin/*` (site bundle export/import for `cloudhal push`/`pull`) behind this
   * deployment token. Needs the raw storage the store was built on.
   */
  readonly admin?: {
    readonly deployToken: string;
    readonly storage: StoragePair;
    /** RFC-0059 3a-C: `CLOUDHAL_GC` and the plan, for `/api/admin/gc` (defaults: unset, free). */
    readonly gc?: { readonly gc: string | undefined; readonly paid: boolean };
    /**
     * RFC-0063: refuse (413 `site_too_large`) a bundle that cannot fit a Worker's request on
     * Cloudflare. Only its entry sets it: a Node server and the self-host image have no such limits.
     */
    readonly bundleLimits?: BundleLimits | undefined;
    /** RFC-0063 §2: how large a page of `/export` is (default `PAGE_LIMITS`). */
    readonly pageLimits?: PageLimits | undefined;
  };
  /** Reported by `/api/instance` (who may create accounts). */
  readonly signUp?: "first-user" | "closed" | "open";
  /** Mounts `/api/agent-keys` (create/list/delete API keys for agents). */
  readonly agentKeys?: AgentKeyService;
  /**
   * RFC-0044 Phase 2: the OAuth authorization server (`CloudhalAuth.oauth`). Mounts its RFC 8414
   * metadata at the well-known paths, Studio's consent API and `/api/agent-grants`. Set
   * `mcp.oauth` from the same issuer and resource so discovery points at it.
   */
  readonly oauthServer?: OauthServer | undefined;
  /**
   * RFC-0060: members' passkeys (`CloudhalAuth.passkeys`). Mounts `/api/account/passkeys` and the
   * Administrator's removal; with `settings`, also the checks around the plugin's registration and
   * sign-in, and `/api/instance` reports `features.passkeys`.
   */
  readonly passkeys?: PasskeyService;
  /** Extra fetch handler mounted at `/api/auth/*` (Better Auth). */
  readonly authHandler?: (request: Request) => Promise<Response>;
  /**
   * Extra origins (besides this server's own) allowed to make cookie-authenticated, state-changing
   * requests, e.g. the Studio dev server. Same-origin requests are always allowed.
   */
  readonly trustedOrigins?: readonly string[];
  /** Only answer requests whose Host is one of these (e.g. localhost when auth is off). */
  readonly allowedHosts?: readonly string[];
  /** When true (default), mutating routes require an actor. */
  readonly requireAuth?: boolean;
  /**
   * The request header that carries the client's network address for rate limits (RFC-0005 §7.1):
   * `CF-Connecting-IP` by default (Workers; Cloudflare sets it on every request). On Node pass
   * `CLIENT_ADDRESS_HEADER` from `@cloudhal/api/node`, which `serveNode` writes from the socket
   * (or, with `trustProxy`, from the last `X-Forwarded-For` hop) after removing the client's own
   * copy, so a client cannot pick its bucket (#165).
   */
  readonly clientAddressHeader?: string;
  /** Clock for time-based answers such as `/api/notifications` (tests). */
  readonly now?: () => Date;
  /**
   * Staff roles and invites (RFC-0005), from `createAuth(...).staff`. When present, a person's
   * scopes come from their membership role and `/api/members`, `/api/invites` and
   * `/api/password-reset` are mounted; when absent (auth-less servers, tests) every person is `*`.
   */
  readonly staff?: StaffService;
  /** Optional email delivery: invites (RFC-0005 §7.2) and reset links (RFC-0011). */
  readonly mail?: MailSender;
  /**
   * Runs work after the response (Workers: `ctx.waitUntil`). Default: started, not awaited. The
   * email reset request sends this way, so its answer takes as long for members as for anyone.
   */
  readonly defer?: (task: Promise<unknown>) => void;
  /** Origin of the Studio that serves `/invite` and `/reset-password` (default: the request's). */
  readonly studioOrigin?: string;
  /**
   * Site analytics (RFC-0006): mounts `/api/sites/:id/analytics/*`, the deploy-token rollup routes
   * and the MCP analytics tools, and fills `/api/instance` → `features.analytics`.
   */
  readonly analytics?: AnalyticsService;
  /**
   * Reader comments (RFC-0007): mounts `/api/sites/:id/comments/*`, comment threads, commenters
   * and bans, the MCP comment tools, the comment notifications and `features.comments`.
   */
  readonly comments?: CommentsDeps;
  /**
   * Reader forms (RFC-0057): mounts the person-only `/api/sites/:id/forms/*` settings routes, and
   * the publish of a Form (REST and MCP) is refused while the site's forms are off or no
   * destination names it.
   */
  readonly forms?: FormsDeps;
  /**
   * Schedules (RFC-0008): mounts the schedule routes (`/api/sites/:id/schedule`, releases, gates,
   * automations, runs, settings) and `/api/scheduler`, the MCP schedule tools and automation runs,
   * the schedule notifications and `features.schedules`. Releases go through core-ts's
   * `ReleaseService` ("Publish now" purges with `schedules.purge`); `scheduler` below is its ticker
   * unless `schedules.scheduler` names another.
   */
  readonly schedules?: SchedulesDeps;
  /**
   * The scheduler (RFC-0008 §8): its mode and a poke that wakes it earlier (alarm and Node
   * tickers), and a tick on demand for `cloudhal schedules run-due --remote`. The release routes
   * and tools (rollout steps 7–8) read it as `c.get("scheduler")`.
   */
  readonly scheduler?: SchedulerControl;
  /**
   * In-editor AI (RFC-0016): the settings store, and how calls reach Workers AI (`bindingTransport`
   * on Workers, `restTransport` from Node). Without a transport AI stays unavailable.
   */
  readonly ai?: AiDeps;
  /**
   * Playground mode (RFC-0036 §5): every request acts as `PLAYGROUND_PRINCIPAL`, the playground
   * guard refuses blocked routes (403 `playground`) and large bodies, scopes are checked as for a
   * member, and `/api/instance` reports `features.playground`. Leave auth, MCP, mail, AI, analytics,
   * comments and schedules unconfigured.
   */
  readonly playground?: PlaygroundOptions;
  /**
   * #150: the self-hosted Node server's static-site rebuild queue. `/api/sites/:id/site-build`
   * reports it (with the last `site.build` audit row); without it the route says `enabled: false`.
   */
  readonly siteBuild?: SiteBuildService;
}

/** Reader forms' settings and sealed secrets (RFC-0057 §3). */
export interface FormsDeps {
  /** Built with a keyring when the deployment has `CLOUDHAL_FORMS_KEY`. */
  readonly store: SqlFormStore;
  /** Whether `store` can seal secrets (a forms key is configured). */
  readonly secrets: boolean;
  /** Purges the site's edge cache after a change to how pages draw their Forms (Cloudflare). */
  readonly purgeSite?: (siteId: string) => Promise<void>;
  /** What **Send a test** delivers through on this server (webhooks, at least). */
  readonly transports?: FormTransports;
}

export type Env = {
  Variables: {
    actor: Actor | undefined;
    /** Resolved once per request (API-key verification counts against the key's rate limit). */
    principal: Principal | undefined;
    store: SiteGraphStore;
    /** Build events (RFC-0020 §6). */
    build: BuildHub;
    /** RFC-0058's live rooms (`ApiDeps.live`): a person's page save goes through them (C4b). */
    live: LiveRooms | undefined;
    audit: AuditLog | undefined;
    previewSecret: string | undefined;
    approvals: ApprovalStore | undefined;
    /** Grants an agent's elevation request when a person approves it (ADR-0016). */
    agentKeys: AgentKeyService | undefined;
    /** Membership (RFC-0005); undefined without a membership source. */
    staff: StaffService | undefined;
    /** Who owns what (the person behind an agent). */
    ownership: OwnershipResolver;
    /** The MCP tools' policies, for "could the approver make this call?" (RFC-0005 §6). */
    policy: () => PolicyEngine;
    mail: MailSender | undefined;
    defer: (task: Promise<unknown>) => void;
    now: () => Date;
    /**
     * Signs upload tickets and agents' upload links (RFC-0004 §5.5, RFC-0048 §2.2): the upload
     * secret, the preview secret, the MCP state key, or random.
     */
    uploadSecret: UploadSecret;
    /** Whether that secret is configured (every instance shares it) rather than per process. */
    uploadSecretShared: boolean;
    /** Site analytics (RFC-0006); undefined on servers without it. */
    analytics: AnalyticsService | undefined;
    /** Reader comments (RFC-0007); undefined on servers without them. */
    comments: CommentsDeps | undefined;
    /** Reader forms (RFC-0057); undefined on servers without them. */
    forms: FormsDeps | undefined;
    /** Schedules (RFC-0008); undefined on servers without them. */
    schedules: SchedulesDeps | undefined;
    /** The scheduler (RFC-0008); undefined on servers without one. */
    scheduler: SchedulerControl | undefined;
    /** The self-hosted static site's rebuild queue (#150); undefined elsewhere. */
    siteBuild: SiteBuildService | undefined;
    /** `ApiDeps.clientAddressHeader`: where the client's address is read for rate limits. */
    clientAddressHeader: string | undefined;
    /** #383: how previews sign media URLs (`preview-media.ts`). */
    previewMedia: PreviewMediaSigner;
  };
};

/**
 * HTTP transport (web-standard `fetch`): stateless, one server instance per request, so it runs
 * unchanged on Node (behind the Hono API) and on Cloudflare Workers. The caller authenticates the
 * request and hands over the resolved `Principal`; this module never reads credentials itself.
 */
import type {
  ApprovalStore,
  AuditLog,
  LoadedSkill,
  OwnershipResolver,
  Principal,
} from "@cloudhal/agent-runtime";
import { PolicyEngine } from "@cloudhal/agent-runtime";
import type { AnalyticsService } from "@cloudhal/analytics/service";
import type { AgentUpload, SiteGraphStore } from "@cloudhal/core-ts";
import type { FormSettingsReader } from "@cloudhal/forms";
import {
  type AuthInfo,
  createMcpHandler,
  type McpHttpHandler,
  type McpServerFactory,
} from "@modelcontextprotocol/server";
import type { CommentsDeps } from "./comments.ts";
import type { BuildObserver, MediaToolOptions, RenderDeps, UploadLinkDeps } from "./common.ts";
import { isListenRequest, serveListen } from "./listen-http.ts";
import type { LiveRooms } from "./live.ts";
import type { SchedulesDeps } from "./schedules.ts";
import { createCloudhalMcpServer } from "./server.ts";
import { defaultToolList } from "./server-schema.ts";
import { toolPolicies } from "./tools.ts";

export interface HttpOptions {
  store: SiteGraphStore;
  /** Clock for time-based answers (`get_mode`); tests inject one. */
  now?: (() => Date) | undefined;
  audit?: AuditLog | undefined;
  skills?: LoadedSkill[] | undefined;
  previewBaseUrl?: string | undefined;
  previewSecret?: string | undefined;
  /** Media settings for the asset tools (RFC-0004). */
  media?: MediaToolOptions | undefined;
  /**
   * RFC-0048: agents' upload links. `baseUrl` is where links point (the deployment's configured
   * origin); without it, each `/mcp` request's own origin.
   */
  uploads?:
    | {
        link(upload: AgentUpload): Promise<string>;
        readonly verifiable: boolean;
        readonly baseUrl?: string | undefined;
      }
    | undefined;
  /** Site analytics for the read-only analytics tools (RFC-0006 §9.3). */
  analytics?: AnalyticsService | undefined;
  /** Reader comments for the comment tools (RFC-0007 §11). */
  comments?: CommentsDeps | undefined;
  /** The site's form settings for the Form publish rule (RFC-0057 §6). */
  forms?: FormSettingsReader | undefined;
  /** Schedules for the schedule tools and automation runs (RFC-0008 §12). */
  schedules?: SchedulesDeps | undefined;
  /** A browser for `render_page` (RFC-0021 §4). */
  render?: RenderDeps | undefined;
  /**
   * RFC-0058: the runtime's live rooms. Agents' calls touch them and `get_activity` reads them;
   * without them (Node until #571) nothing is touched.
   */
  live?: LiveRooms | undefined;
  /** Shared secret (≥ 32 bytes) so approval state survives across instances/requests. */
  stateKey: Uint8Array | string;
  /** Told about page writes and refused builds (RFC-0020 §6, Studio's Build view). */
  build?: BuildObserver | undefined;
  confirmTokenFallback?: boolean | undefined;
  /** Out-of-band approvals: agents' gated calls wait for a person in Studio (ADR-0014). */
  approvals?: ApprovalStore | undefined;
  /** Who owns what: the person behind an agent's key (RFC-0005 §4). */
  ownership?: OwnershipResolver | undefined;
  /** `"reject"` refuses 2025-era clients (strict, ADR-0004); default serves them statelessly. */
  legacy?: "stateless" | "reject" | undefined;
  onerror?: ((error: Error) => void) | undefined;
}

export interface CloudhalMcpHttp {
  /** Serves one MCP request for an already-authenticated principal. */
  fetch(request: Request, principal: Principal): Promise<Response>;
  close(): Promise<void>;
}

export function createCloudhalMcpHandler(options: HttpOptions): CloudhalMcpHttp {
  // RFC-0058 §6a.1: modern clients may listen when the runtime's rooms can be listened to.
  const listens = options.live?.listen !== undefined;
  const factory: McpServerFactory = (ctx) => {
    const principal = ctx.authInfo?.extra?.principal as Principal | undefined;
    if (!principal) throw new Error("mcp handler called without a principal");
    return createCloudhalMcpServer({
      store: options.store,
      principal,
      audit: options.audit,
      skills: options.skills,
      previewBaseUrl: options.previewBaseUrl,
      previewSecret: options.previewSecret,
      build: options.build,
      media: options.media,
      uploads: uploadsFor(options, ctx.authInfo?.extra?.origin),
      analytics: options.analytics,
      comments: options.comments,
      forms: options.forms,
      schedules: options.schedules,
      render: options.render,
      live: options.live,
      now: options.now,
      stateKey: options.stateKey,
      confirmTokenFallback: options.confirmTokenFallback,
      approvals: options.approvals,
      ownership: options.ownership,
      subscriptions: listens && ctx.era === "modern",
    });
  };
  const handler: McpHttpHandler = createMcpHandler(factory, {
    ...(options.legacy ? { legacy: options.legacy } : {}),
    ...(options.onerror ? { onerror: options.onerror } : {}),
    // Listen streams are served per principal (`listen-http.ts`), never from the shared bus.
    maxSubscriptions: 0,
  });
  let policy: PolicyEngine | undefined;
  const authInfoOf = (request: Request, principal: Principal): AuthInfo => ({
    token: "",
    clientId: principal.actor.id,
    scopes: principal.scopes,
    extra: { principal, origin: new URL(request.url).origin },
  });
  return {
    fetch: async (request, principal) => {
      const authInfo = authInfoOf(request, principal);
      if (isListenRequest(request)) {
        policy ??= new PolicyEngine(
          toolPolicies(defaultToolList(options.store.fieldTypes !== undefined)),
        );
        const listened = await serveListen({
          request,
          principal,
          authInfo,
          factory,
          policy,
          options,
          onerror: options.onerror,
        });
        if (listened) return listened;
      }
      return handler.fetch(request, { authInfo });
    },
    close: () => handler.close(),
  };
}

/** The links of one request: the configured origin, else the request's own. */
function uploadsFor(options: HttpOptions, requestOrigin: unknown): UploadLinkDeps | undefined {
  const u = options.uploads;
  const origin = u?.baseUrl ?? (typeof requestOrigin === "string" ? requestOrigin : undefined);
  if (!u || !origin) return undefined;
  return { link: (upload) => u.link(upload), verifiable: u.verifiable, origin: trimSlash(origin) };
}

const trimSlash = (origin: string) => (origin.endsWith("/") ? origin.slice(0, -1) : origin);

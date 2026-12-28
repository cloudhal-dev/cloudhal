/**
 * `/api/instance` — what this Studio deployment offers (for UI that adapts to it), and
 * `/api/skills` — the skills agents see over MCP. Both require a signed-in user.
 */
import {
  ABILITIES,
  type AgentMode,
  AUTO_PUBLISH_LIMIT,
  DEFAULT_AGENT_MODE,
  ELEVATION_MAX_MINUTES,
  ELEVATION_MIN_MINUTES,
  ELEVATION_NOTICE_MINUTES,
  INVITE_ADMIN_MAX_HOURS,
  INVITE_DEFAULT_HOURS,
  INVITE_MAX_HOURS,
  INVITE_MIN_HOURS,
  type LoadedSkill,
  MODE_CAPS,
  REMOTE_AGENT_MODES,
  ROLES,
  type Role,
  roleScopes,
  type Scope,
  scopesForMode,
} from "@cloudhal/agent-runtime";
import type { AnalyticsFeature } from "@cloudhal/analytics/service";
import { type CommentsDeps, commentsAvailable } from "@cloudhal/mcp-server/comments";
import { type SchedulesDeps, schedulesAvailable } from "@cloudhal/mcp-server/schedules";
import {
  LATE_LIMIT_SECONDS,
  MAX_HORIZON_DAYS,
  MAX_RELEASE_ITEMS,
  REQUEST_HORIZON_DAYS,
} from "@cloudhal/schedules";
import { type Context, Hono } from "hono";
import type { PasswordlessSummary } from "../auth/way-back.ts";
import type { Env } from "../context.ts";
import type { PlaygroundInfo } from "../playground.ts";

export interface InstanceInfo {
  signUp: "first-user" | "closed" | "open" | "unknown";
  features: {
    agentKeys: boolean;
    mcp: boolean;
    /** RFC-0044: remote MCP clients connect by URL through OAuth (the authorization server runs). */
    mcpOauth: boolean;
    activity: boolean;
    previewLinks: boolean;
    deployTransfer: boolean;
    approvals: boolean;
    /** Agents can ask for a time-boxed elevation; a person grants it in Approvals (ADR-0016). */
    elevationRequests: boolean;
    /** Staff roles, members and invites (RFC-0005). */
    members: boolean;
    /**
     * RFC-0060 §6: members can add passkeys and sign in with them. True only where the runtime has
     * a usable RP ID; Studio still hides the UI where the browser has no WebAuthn.
     */
    passkeys: boolean;
    /**
     * Site analytics (RFC-0006 §8): `store` where events are recorded, `reader` whether they can be
     * read (`none`: recorded but not readable yet, e.g. no Analytics SQL binding), the live window,
     * the daily live-query budget and how daily totals are made.
     */
    analytics: AnalyticsFeature;
    /** Reader comments (RFC-0007 §12). */
    comments: CommentsFeature;
    /** Schedules (RFC-0008 §13). */
    schedules: SchedulesFeature;
    /** RFC-0036 §5: set only in playground mode (the session's end, Reset and Deploy links). */
    playground?: PlaygroundInfo;
    /**
     * RFC-0045: the store accepts reference and repeater fields (`SiteGraphStoreOptions.fieldTypes`),
     * so Studio's fields builder offers them; the store still decides per site.
     */
    referenceFields: boolean;
  };
  /** The agent modes an API key can hold and what each defaults to (ADR-0015). */
  agentModes: AgentModesInfo;
  /** The server's role rules (RFC-0005 §10.1), so Studio applies them instead of copying them. */
  roles: RolesInfo;
  /** Invite rules (RFC-0005 §7). */
  invites: InvitesInfo;
  /**
   * How a forgotten password is reset: by an Administrator's link, and by email when the server
   * can send (RFC-0011; Studio then offers "Forgot password?").
   */
  passwordReset: ("admin" | "email")[];
  /**
   * RFC-0060 P7: accounts that sign in with passkeys only, for people who hold `members:manage`
   * (absent for everybody else). `lockedOut` of them can't sign in now, because passkeys are off
   * here or were made for another Studio host: send them reset links.
   */
  passwordless?: PasswordlessSummary;
}

export interface CommentsFeature {
  /** The deployment serves comments (`comments.available`); sites still turn them on one by one. */
  available: boolean;
  /** Bot protections a site can choose. */
  protection: ("pow" | "turnstile")[];
  /** Optional AI labels (rollout step 9); not in this build. */
  aiLabels: boolean;
  /** Commenter emails and Turnstile secrets can be read and stored (`CLOUDHAL_COMMENTS_KEY`). */
  keys: boolean;
  /** Comment cache tags waiting for a purge, across sites. */
  purge: { pending: number };
}

/** `features.comments`; `available: false` without comment storage. */
export async function commentsFeature(deps: CommentsDeps | undefined): Promise<CommentsFeature> {
  const on = commentsAvailable(deps);
  let pending = 0;
  if (on)
    for (const siteId of await deps.store.purgeQueue.sites())
      pending += (await deps.store.purgeQueue.queued(siteId)).length;
  return {
    available: on,
    protection: on ? ["pow", "turnstile"] : [],
    aiLabels: false,
    keys: on && Boolean(deps.keys),
    purge: { pending },
  };
}

export interface SchedulesFeature {
  available: boolean;
  /** What wakes the scheduler (`null` when this server does not know). */
  scheduler: "cron" | "alarm" | "node" | "request" | null;
  /**
   * The renderer of every site confirmed it enforces time gates (§7.7): on Cloudflare the site
   * Worker's `GET /__cloudhal/features` handshake over `SITE`; on Node always. `false` means writers
   * answer `gates_unsupported` (deploy the current site Worker).
   */
  gates: boolean;
  /** Automations run (`CLOUDHAL_AUTOMATIONS` is not `off`). */
  automations: boolean;
  /** "Publish now" runs here (core-ts's `ReleaseService`). */
  publishNow: boolean;
  limits: {
    maxItems: number;
    horizonDays: number;
    requestHorizonDays: number;
    lateMinutes: number;
  };
}

/**
 * Whether the renderer of every site enforces time gates (RFC-0008 §7.7): the same check the
 * writers make (`SiteGraphStore.gatesEnforced`, the site Worker's handshake on Cloudflare,
 * memoised per isolate once confirmed). A deployment without sites asks its renderer once.
 */
export async function gatesEnforcedEverywhere(store: {
  listSites(): Promise<readonly { id: string }[]>;
  gatesEnforced(siteId: string): Promise<boolean>;
}): Promise<boolean> {
  const sites = await store.listSites();
  if (sites.length === 0) return store.gatesEnforced("");
  for (const site of sites) if (!(await store.gatesEnforced(site.id))) return false;
  return true;
}

/**
 * `features.schedules`; `available: false` without schedule storage. `gates` is the renderer's
 * answer (`gatesEnforcedEverywhere`), reported only where schedules are served.
 */
export function schedulesFeature(
  deps: SchedulesDeps | undefined,
  gates: boolean,
): SchedulesFeature {
  const on = schedulesAvailable(deps);
  return {
    available: on,
    scheduler: on ? (deps.scheduler?.mode ?? null) : null,
    gates: on && gates,
    automations: on && deps.automationsEnabled !== false,
    publishNow: on,
    limits: {
      maxItems: MAX_RELEASE_ITEMS,
      horizonDays: MAX_HORIZON_DAYS,
      requestHorizonDays: REQUEST_HORIZON_DAYS,
      lateMinutes: LATE_LIMIT_SECONDS / 60,
    },
  };
}

export interface RolesInfo {
  /** Highest rank first. */
  names: Role[];
  scopes: Record<Role, Scope[]>;
  /** The most autonomous mode a role's keys may hold. */
  modeCaps: Record<Role, AgentMode>;
  /** Ability → the scope it needs (`owner`: the Owner only). */
  abilities: typeof ABILITIES;
}

export interface InvitesInfo {
  defaultHours: number;
  minHours: number;
  maxHours: number;
  /** Administrator invites expire sooner. */
  adminMaxHours: number;
  /** `["link"]`, or `["link", "email"]` with a mail sender. */
  delivery: ("link" | "email")[];
}

export function rolesInfo(): RolesInfo {
  return {
    names: [...ROLES],
    scopes: Object.fromEntries(ROLES.map((r) => [r, roleScopes(r)])) as Record<Role, Scope[]>,
    modeCaps: { ...MODE_CAPS },
    abilities: ABILITIES,
  };
}

export function invitesInfo(email: boolean): InvitesInfo {
  return {
    defaultHours: INVITE_DEFAULT_HOURS,
    minHours: INVITE_MIN_HOURS,
    maxHours: INVITE_MAX_HOURS,
    adminMaxHours: INVITE_ADMIN_MAX_HOURS,
    delivery: email ? ["link", "email"] : ["link"],
  };
}

export interface AgentModesInfo {
  /** Modes an owner can give an API key, in order of increasing autonomy (never `bypass`). */
  modes: AgentMode[];
  default: AgentMode;
  /** Scopes a key gets in each mode when the owner does not choose them. */
  scopes: Partial<Record<AgentMode, Scope[]>>;
  /** Largest publish `auto` mode lets through without a person. */
  autoPublishLimit: number;
  /** Bounds of a time-boxed elevation (ADR-0016). */
  elevation: { minMinutes: number; maxMinutes: number; noticeMinutes: number };
}

/** The server's mode rules, so clients do not copy them. */
export function agentModesInfo(): AgentModesInfo {
  return {
    modes: [...REMOTE_AGENT_MODES],
    default: DEFAULT_AGENT_MODE,
    scopes: Object.fromEntries(REMOTE_AGENT_MODES.map((m) => [m, scopesForMode(m)])),
    autoPublishLimit: AUTO_PUBLISH_LIMIT,
    elevation: {
      minMinutes: ELEVATION_MIN_MINUTES,
      maxMinutes: ELEVATION_MAX_MINUTES,
      noticeMinutes: ELEVATION_NOTICE_MINUTES,
    },
  };
}

export interface SkillSummary {
  name: string;
  description: string;
  scopes: string[];
  approval: string[];
  requiresCapabilities: string[];
  references: string[];
  resource: string;
}

export function instanceRoutes(
  info: (c: Context<Env>) => InstanceInfo | Promise<InstanceInfo>,
  skills: LoadedSkill[],
): Hono<Env> {
  return new Hono<Env>()
    .get("/instance", async (c) => c.json(await info(c)))
    .get("/skills", async (c) =>
      c.json(
        await Promise.all(
          skills.map(
            async (s): Promise<SkillSummary> => ({
              name: s.manifest.name,
              description: s.manifest.description,
              scopes: s.cloudhal.scopes,
              approval: s.cloudhal.approval,
              requiresCapabilities: s.cloudhal.requiresCapabilities,
              references: await s.references(),
              resource: `skill://${s.manifest.name}/SKILL.md`,
            }),
          ),
        ),
      ),
    );
}

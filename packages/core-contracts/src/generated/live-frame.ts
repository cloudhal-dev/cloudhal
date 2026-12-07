/* eslint-disable */
/* biome-ignore-all lint: generated */
/**
 * GENERATED FILE — DO NOT EDIT.
 * Source: packages/core-contracts/schemas/*.schema.json  (run `pnpm gen`)
 */

/**
 * RFC-0058 §2: one frame a live room (a document's WorkspaceRoom or a site's SiteLobby) sends or accepts, on a WebSocket or on the server-sent events and POST fallback. A protocol message: nothing stores it. Phase A's frames: `hello` and `presence` from clients; `welcome`, `presenceDelta`, `notice` and `build` from rooms. Later phases add variants. Every outgoing frame carries the room's `seq`, so a reconnecting client can say what it saw last.
 */
export type LiveFrame =
  | LiveHelloFrame
  | LivePresenceFrame
  | LiveWelcomeFrame
  | LivePresenceDeltaFrame
  | LiveNoticeFrame
  | LiveBuildFrame;
/**
 * Version of this contract. Readers reject unknown versions; migrations move documents forward one version at a time.
 */
export type SchemaVersion = 1;
/**
 * The room's frame sequence number, increasing per room.
 */
export type LiveSeq = number;
/**
 * The room's document version (RFC-0058 §4): the number of steps it has committed.
 */
export type LiveVersion = number;
/**
 * Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.
 */
export type Id = string;
/**
 * RFC-0058 §2: the kinds of node a live room serves.
 */
export type LiveNodeKind = "entry" | "page" | "menu" | "term" | "site";
/**
 * BCP 47 language tag, e.g. en, tr, en-US.
 */
export type Locale = string;
/**
 * RFC-0058 §3: what someone is doing. People send `viewing`, `editing` and `idle`; the room derives `stalled`; agents' activity comes from the tool they called.
 */
export type LiveActivity =
  "viewing" | "editing" | "reviewing" | "drafting" | "waiting_approval" | "idle" | "stalled";
/**
 * Who performed an action. Humans and agents share one actor model so the policy engine treats them uniformly.
 */
export type ActorKind = "human" | "agent" | "system";
/**
 * RFC 3339 / ISO 8601 instant in UTC.
 */
export type Timestamp = string;

/**
 * Client → room, first frame on a connection: what it saw last, if it is reconnecting.
 */
export interface LiveHelloFrame {
  schemaVersion: SchemaVersion;
  kind: "hello";
  lastSeq?: LiveSeq;
  version?: LiveVersion;
}
/**
 * Client → room: where the person is and what they are doing. Clients send at most 10 per second; the room coalesces. The room fills the actor and the time from the connection, never from the frame.
 */
export interface LivePresenceFrame {
  schemaVersion: SchemaVersion;
  kind: "presence";
  at: LiveLocator;
  activity: LiveActivity;
}
/**
 * RFC-0058 §1: where someone is, coarse to fine. `range` offsets are positions in the room's document at the frame's `version`.
 */
export interface LiveLocator {
  siteId: Id;
  node: {
    kind: LiveNodeKind;
    id: Id;
  };
  locale?: Locale;
  /**
   * The field: `title`, `summary`, `fields.price`, `body`, `sections`.
   */
  field?: string;
  block?: string;
  /**
   * A JSON Pointer inside a section or surface.
   */
  pointer?: string;
  range?: {
    anchor: number;
    head: number;
  };
}
/**
 * Room → client, the answer to `hello`: everyone present now. A lobby's entries are located at node level only.
 */
export interface LiveWelcomeFrame {
  schemaVersion: SchemaVersion;
  kind: "welcome";
  seq: LiveSeq;
  version?: LiveVersion;
  /**
   * @maxItems 1000
   */
  presence: LivePresence[];
}
/**
 * RFC-0058 §1: one presence entry, one per actor per node. Ephemeral: never stored in D1, snapshots or archives.
 */
export interface LivePresence {
  actor: LiveActor;
  at: LiveLocator;
  activity: LiveActivity;
  /**
   * For agents, filled by the server from the tool being called ("edit_body · 3 ops"); never agent-written prose.
   */
  step?: string;
  since: Timestamp;
}
/**
 * RFC-0058 §1: who a live room shows, a person or an agent. Never an email. Signed by the server (an agent's comes from its credential, a person's from the session); clients never supply it. Agents always show their principal, mode and run.
 */
export interface LiveActor {
  kind: ActorKind;
  id: Id;
  name: string;
  color: string;
  /**
   * An asset URL for a person's avatar. Never shown for agents, which carry a fixed agent glyph.
   */
  avatar?: string;
  principal?: Actor;
  /**
   * Agents: the run the call belongs to (a session run from `open_run`, or an automation's run), so presence can be grouped by run.
   */
  runId?: string;
  /**
   * Agents: the agent mode the policy engine applied (ADR-0015).
   */
  mode?: "plan" | "manual" | "edits" | "auto" | "bypass";
  /**
   * The channel (`studio`, `rest`, `mcp`, `schedule`, `cli`), and for MCP the client's name after a space.
   */
  client?: string;
}
/**
 * Agents: the person or automation the agent acts for.
 */
export interface Actor {
  kind: ActorKind;
  id: Id;
  name?: string;
}
/**
 * Room → client: entries that appeared or changed, and actors that left. Batched every 50 ms.
 */
export interface LivePresenceDeltaFrame {
  schemaVersion: SchemaVersion;
  kind: "presenceDelta";
  seq: LiveSeq;
  /**
   * @maxItems 1000
   */
  upsert: LivePresence[];
  /**
   * Entries that ended, by actor and node (a lobby's entries span nodes).
   *
   * @maxItems 1000
   */
  remove: LivePresenceKey[];
}
export interface LivePresenceKey {
  actorId: Id;
  node: {
    kind: LiveNodeKind;
    id: Id;
  };
}
/**
 * Room → client: something the client must act on, by code: `live_off` (the site turned live off; use REST), `reload` (the editor schema changed), `rejoin` (the join is about to expire), `slow_down` (over a frame limit), `full` (the room or lobby is at its connection cap; poll instead). Later phases add codes.
 */
export interface LiveNoticeFrame {
  schemaVersion: SchemaVersion;
  kind: "notice";
  seq?: LiveSeq;
  code: string;
  retryAfterMs?: number;
}
/**
 * Room → client: an RFC-0020 build event (AG-UI `STATE_SNAPSHOT`, `STATE_DELTA`, `CUSTOM`) for the page's Build view, wrapped unchanged.
 */
export interface LiveBuildFrame {
  schemaVersion: SchemaVersion;
  kind: "build";
  seq?: LiveSeq;
  /**
   * The build event as RFC-0020 defines it; its `type` names the event.
   */
  event: {
    [k: string]: unknown | undefined;
  };
}

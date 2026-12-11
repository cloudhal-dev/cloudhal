/**
 * RFC-0058 §3 and §10's presence timers and limits, in one place so the rooms, the lobby and
 * their tests agree. Milliseconds throughout.
 */

/** A person with no heartbeat for this long shows as `stalled`. */
export const PERSON_STALL_MS = 45_000;
/** A person with no heartbeat for this long is removed (WordPress found shorter windows break in background tabs). */
export const PERSON_REMOVE_MS = 120_000;

/** An agent's entry lives this long after its last call, unless its run is open. */
export const AGENT_LINGER_MS = 90_000;
/** An agent whose run is open shows as `stalled` after this long without calls. */
export const AGENT_STALL_MS = 5 * 60_000;
/**
 * An agent whose run is open is removed after this long without calls anyway: an idle session
 * run closes itself after 30 minutes (RFC-0058 §6b.1), so the room never keeps one longer.
 */
export const AGENT_RUN_IDLE_MS = 30 * 60_000;

/** Presence updates applied per connection per second; extra frames are coalesced (§10). */
export const PRESENCE_PER_SECOND = 10;
/**
 * The gap between two applied presence updates of one connection, and between two presence
 * batches sent to one person's connection (§8: at most ten a second per viewer, phase D6).
 */
export const PRESENCE_GAP_MS = 1000 / PRESENCE_PER_SECOND;
/** Carets outside a person's viewport the room still sends them in full, the nearest first (§8). */
export const NEAREST_CARETS = 10;

/** A room pushes its roll-up to the lobby at most this often (§2). */
export const ROLLUP_GAP_MS = 1_000;
/** A room with anyone present re-pushes its roll-up this often, so the lobby knows it is alive. */
export const ROLLUP_REFRESH_MS = 60_000;
/** The lobby drops a node whose room has not pushed for this long (the room is gone). */
export const LOBBY_NODE_TTL_MS = 150_000;

/** The most entries one `welcome` or `presenceDelta` frame carries (the contract's `maxItems`). */
export const FRAME_ITEMS = 1_000;
/** The largest client frame a room parses (§10). */
export const MAX_CLIENT_FRAME_BYTES = 256 * 1024;
/** Client frames one connection may send per second (§10); past it `slow_down`, then 1008. */
export const CLIENT_FRAMES_PER_SECOND = 30;
/** How often a list past the lobby's cap polls `GET …/live` (§2). */
export const LOBBY_POLL_MS = 15_000;

/** The runtime batches outgoing frames this often (§2). */
export const FLUSH_MS = 50;
/** Clients ping every 20 s; the runtime answers without waking the room (§2). */
export const CLIENT_PING_MS = 20_000;
/** The text of a client's ping, and of the runtime's automatic answer. */
export const PING_TEXT = "ping";
export const PONG_TEXT = "pong";

/** People's connections one room holds (§10); a further one is told `full` and closed. */
export const ROOM_PEOPLE_CAP = 100;
/** Connections one site lobby holds (§10); past it, lists poll. */
export const LOBBY_CONNECTION_CAP = 500;
/** Build listeners (the Build view's streams) one page room holds (RFC-0020 §6). */
export const BUILD_LISTENER_CAP = 20;

/* Phase B: claims, work items, fairness and landing (RFC-0058 §6, §6a, §10). */

/** A claim lives at most this long without activity (§6 `ttlSec ≤ 900`, §10 "TTL ≤ 15 min"). */
export const CLAIM_TTL_MAX_SEC = 900;
/** Open claims (queued ones included) one actor may hold on one node (§10). */
export const CLAIMS_PER_ACTOR = 5;
/** Locators in one claim's or work item's scope (the contract's `maxItems`). */
export const CLAIM_SCOPE_MAX = 50;
/** Actors waiting on one scope (§6a.4, §10 "Claim queue"). */
export const CLAIM_QUEUE_CAP = 50;
/** An agent's exclusive claim covers at most this many blocks (§6, §10). */
export const AGENT_EXCLUSIVE_BLOCKS = 20;
/** `claim_conflict` names at most this many nearest free scopes (§6b.4). */
export const NEAREST_FREE_SCOPES = 5;
/**
 * A renewal on activity is sent to clients only once it moves `expiresAt` by this much (or by a
 * quarter of the claim's TTL, if less): activity renews a claim on every op, clients need not
 * hear each one.
 */
export const CLAIM_RENEW_SHOWN_MS = 60_000;

/** Work items one node's plan holds (§6a.5, §10). */
export const WORK_ITEMS_PER_NODE = 200;
/** A work item is kept this long after its last change (§6a.5, §10). */
export const WORK_ITEM_KEEP_MS = 7 * 24 * 60 * 60_000;

/** An agent's live writes: ops per second and burst (§6a.7, §10; configurable per site). */
export const AGENT_OPS_PER_SECOND = 5;
export const AGENT_OPS_BURST = 20;
/** A person's live writes per connection: ops per second and burst (§10). */
export const PERSON_OPS_PER_SECOND = 30;
export const PERSON_OPS_BURST = 100;
/**
 * The per-document budget all agents on one node share (§6a.7). Phase 0 measured one room at
 * about 1,000 ops/s (§11b) and a Durable Object's soft limit is about 1,000 requests/s (§6a.8),
 * so agents together stay at the room's measured rate; people's ops are never charged to it.
 */
export const DOCUMENT_AGENT_OPS_PER_SECOND = 1_000;
export const DOCUMENT_AGENT_OPS_BURST = 2_000;
/**
 * A run that is told `slow_down` this many times inside `SLOW_DOWN_WINDOW_MS` "keeps going over"
 * and is flagged for a run branch (§6a.7).
 */
export const SLOW_DOWN_STRIKES = 10;
export const SLOW_DOWN_WINDOW_MS = 60_000;
/** `live.maxAgents`: agent identities one principal runs at once on a site (§6a.7, §10). */
export const MAX_AGENTS_PER_PRINCIPAL = 50;
/** The largest `retryAfterMs` a `slow_down` notice carries (the contract's maximum). */
export const RETRY_AFTER_MAX_MS = 3_600_000;

/** A run touching more than this many blocks of one body lands as a run branch (§6). */
export const RUN_BRANCH_BLOCKS = 20;

/* Phase B4a: room-sequenced agent writes and group commit (RFC-0058 §4, §6a.3, §9). */

/** The op log is written to room storage this often; an agent's reply waits for its batch. */
export const OPLOG_FLUSH_MS = 250;
/** A checkpoint is taken after this long without a write (§4). */
export const CHECKPOINT_QUIET_MS = 2_000;
/** …or once this many ops wait (§4). */
export const CHECKPOINT_EVERY_OPS = 50;
/** …and at least this often while writes continue (§4). */
export const CHECKPOINT_MAX_MS = 30_000;
/** A checkpoint the store refused (not a conflict) is tried again after this long. */
export const CHECKPOINT_RETRY_MS = 30_000;
/**
 * A live body whose checkpoints the store has refused this long is written as a recovery revision
 * that skips the body's checks (§4, phase D3b), at the first try after it.
 */
export const RECOVERY_AFTER_MS = 60 * 60_000;
/** A room stays live this long after an agent's last write (§6a.3). */
export const ROOM_AGENT_LIVE_MS = 10 * 60_000;
/** A session segment ends after this long without a write: the room's closing snapshot (§4). */
export const SEGMENT_QUIET_MS = 10 * 60_000;
/** The same actor's identical call within this long is a duplicate retry, refused (§6a.3). */
export const WRITE_DUPLICATE_MS = 60_000;
/** Answers a room remembers by `requestId`, so a retried request is applied once (§9). */
export const WRITE_ANSWERS_KEPT = 256;

/* Phase B5: listening agents (RFC-0058 §6a.1, §6a.6, §10). */

/** Listening agents one room holds (§10); a further listen is refused (`listen_full`). */
export const ROOM_LISTENER_CAP = 500;
/** A listener hears what changed outside its scopes at most this often (§6a.6's `digest`). */
export const DIGEST_MS = 1_000;
/** Scope locators one listen may name (each is a block, a field or a JSON Pointer). */
export const LISTEN_SCOPES_MAX = 16;
/** A listen stream ends after this long and is opened again, authorized again (§2's rejoin). */
export const LISTEN_TTL_MS = 15 * 60_000;
/** A listening agent shows in presence: its relay touches the room this often (`AGENT_LINGER_MS` keeps it). */
export const LISTEN_TOUCH_MS = 60_000;

/* Phase C2: live fields and sequenced page patches (RFC-0058 §4, §5). */

/**
 * A `fieldSet` whose `baseHash` is stale is refused (`field_moved`) only while someone else's
 * change to the field is younger than this (§4); an older stale hash applies, last writer wins.
 */
export const FIELD_MOVED_MS = 5_000;
/** The most fields one `fieldDelta` frame or `merged_live` notice names (the contract's `maxItems`). */
export const FIELD_ITEMS = 100;
/**
 * Committed page patches a room can rebase a stale `patch` over (§4). A patch based on an older
 * `rev` is answered `resync`: the client reloads the draft, as a body client past the step window does.
 */
export const PAGE_REBASE_WINDOW = 1_000;

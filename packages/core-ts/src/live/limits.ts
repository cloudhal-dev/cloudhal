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
/** The gap between two applied presence updates of one connection. */
export const PRESENCE_GAP_MS = 1000 / PRESENCE_PER_SECOND;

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

/**
 * An article's body through its live room (RFC-0058 §4, §8, §9; phase D5). The editor's side is
 * `@cloudhal/ui/editor`'s `EditorLiveBody` (ProseMirror, the commit client): this class only routes
 * the room's JSON to it and back, so Studio's main bundle never loads the editor.
 *
 * - **When**: the site is at `bodies`, the person edits, and the room's `welcome` carries a `body`
 *   (the room holds the body live). Without one — below `bodies`, no room, a body over the block
 *   cap, or `rejected {code: "room_unavailable"}` — the editor saves the body over REST as before.
 * - **Down**: `welcome.body.doc` starts the editor over from the room's document (kept, with the
 *   frames after it, for an editor that connects later); a `welcome` without `doc` is a catch-up (the `bodySteps` since the editor's
 *   `bodyVersion` follow) and the batch in flight goes again. `accepted` and `bodySteps` go to the
 *   editor. `rejected {code: "resync"}`, or frames that skip versions, join again with
 *   `hello {bodyVersion}` (`onHello`).
 * - **Up**: the editor's batches as `steps` frames. `notice {code: "slow_down"}` applied nothing:
 *   the batch in flight goes again after `retryAfterMs`.
 * - **Saved** (`state`): `saving` while the person's steps are on their way or committed but not
 *   yet in a stored checkpoint; `saved` once `notice {code: "saved", version}` (or a recovery
 *   revision, `recovery_saved`) covers the person's last committed step, deletions included. A
 *   refused checkpoint (`save_refused`) is shown until a later one is stored.
 */
import type { LiveFrame, LiveWelcomeBody } from "@cloudhal/core-contracts";
import type { StepBatch } from "@cloudhal/core-ts/body-doc";
import type {
  LiveBodyHost,
  LiveBodyPort,
  LiveBodyRefusal,
  LiveCommittedFrame,
} from "@cloudhal/ui/editor";

export type BodySyncState = "idle" | "saving" | "saved";

export interface BodySyncDeps {
  /** A frame up (`steps`); false while not connected. */
  send: (frame: { kind: string } & Record<string, unknown>) => boolean;
  /** Joins the room again (its `hello` then says `bodyVersion`). */
  resync: () => void;
  /** Something `state`, `live` or `saveRefused` read changed. */
  changed: () => void;
  /** The room (or the editor) left a change out; it is marked on its block. */
  refused: (refusal: LiveBodyRefusal) => void;
  /** The room stored the body as a recovery revision (its checkpoint was refused). */
  recovery: (rev: number) => void;
  /** This editor's client id (tests pass a fixed one). */
  clientId?: string;
  /** The `title` of a refused block's mark. */
  refusedLabel?: string;
}

const CLIENT_ID_LENGTH = 22;
/** Frames kept after the room's document for an editor that connects later. */
const REPLAY_FRAMES = 1_000;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";

/** A random client id (`[A-Za-z0-9_-]`), new per editor. */
function newClientId(): string {
  const bytes = new Uint8Array(CLIENT_ID_LENGTH);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => ALPHABET[b & 63]).join("");
}

const committed = (frame: LiveFrame): LiveCommittedFrame | undefined => {
  if (frame.kind === "accepted")
    return {
      kind: "accepted",
      version: frame.version,
      steps: frame.steps,
      clientId: frame.clientId,
      batchId: frame.batchId,
      ...(frame.refused !== undefined ? { refused: frame.refused } : {}),
      ...(frame.code !== undefined ? { code: frame.code } : {}),
    };
  if (frame.kind === "bodySteps")
    return {
      kind: "bodySteps",
      version: frame.version,
      steps: frame.steps,
      ...(frame.clientId !== undefined ? { clientId: frame.clientId } : {}),
      ...(frame.batchId !== undefined ? { batchId: frame.batchId } : {}),
    };
  return undefined;
};

export class BodySync {
  readonly host: LiveBodyHost;
  readonly #deps: BodySyncDeps;
  #port: LiveBodyPort | undefined;
  /**
   * The room's last document and the frames after it (at most `REPLAY_FRAMES`), so an editor that
   * connects (again: a remount) starts from it without joining the room again.
   */
  #replay: { body: Required<LiveWelcomeBody>; frames: LiveCommittedFrame[] } | undefined;
  #available = false;
  #sessions = 0;
  /** The newest version a stored checkpoint holds, and the person's last committed step. */
  #saved = -1;
  #own: number | undefined;
  #saveRefused: number | undefined;
  #slow: ReturnType<typeof setTimeout> | undefined;
  #stopped = false;

  constructor(deps: BodySyncDeps) {
    this.#deps = deps;
    this.host = {
      clientId: deps.clientId ?? newClientId(),
      connect: (port) => this.#connect(port),
      send: (batch: StepBatch) => !this.#stopped && deps.send({ kind: "steps", ...batch }),
      changed: () => this.#changed(),
      refused: (refusal) => deps.refused(refusal),
      gap: () => deps.resync(),
      ...(deps.refusedLabel ? { refusedLabel: deps.refusedLabel } : {}),
    };
  }

  /** The room holds the body live for this person. */
  get live(): boolean {
    return this.#available && !this.#stopped;
  }

  /** The room could not store its last checkpoint (and has not stored one since). */
  get saveRefused(): boolean {
    return this.#saveRefused !== undefined;
  }

  get state(): BodySyncState {
    const s = this.#port?.status();
    if (s && (s.unconfirmed > 0 || s.inflight !== undefined)) return "saving";
    if (this.#own === undefined) return "idle";
    return this.#own <= this.#saved ? "saved" : "saving";
  }

  /** `hello`'s part: the version the editor holds, so a rejoin catches up from it. */
  hello = (): Record<string, unknown> => {
    const s = this.#port?.status();
    return s ? { bodyVersion: s.version } : {};
  };

  /** A room frame (an `onDoc` listener); true when it is the body's and shown here. */
  receive = (frame: LiveFrame): boolean | undefined => {
    if (this.#stopped) return undefined;
    if (frame.kind === "welcome") return this.#welcome(frame.body);
    const c = committed(frame);
    if (c) {
      if (this.#replay && this.#replay.frames.push(c) > REPLAY_FRAMES) this.#replay = undefined;
      this.#port?.receive(c);
      return true;
    }
    if (frame.kind === "rejected") return this.#rejected(frame.code);
    if (frame.kind === "notice") return this.#notice(frame);
    return undefined;
  };

  stop(): void {
    this.#stopped = true;
    if (this.#slow !== undefined) clearTimeout(this.#slow);
    this.#port = undefined;
    this.#replay = undefined;
  }

  // ── Inside ────────────────────────────────────────────────────────────────────────────────

  #changed(): void {
    const own = this.#port?.status()?.own;
    if (own !== undefined && (this.#own === undefined || own > this.#own)) this.#own = own;
    this.#deps.changed();
  }

  #session(): string {
    this.#sessions += 1;
    return `s${this.#sessions}`;
  }

  #connect(port: LiveBodyPort): () => void {
    this.#port = port;
    const replay = this.#replay;
    if (replay) {
      port.begin(replay.body, this.#session());
      for (const frame of replay.frames) port.receive(frame);
    } else if (this.#available) {
      // Too much happened since the room's document: ask for it again.
      this.#deps.resync();
    }
    return () => {
      if (this.#port === port) this.#port = undefined;
    };
  }

  #welcome(body: LiveWelcomeBody | undefined): boolean | undefined {
    const was = this.#available;
    this.#available = body !== undefined;
    if (body === undefined) {
      this.#replay = undefined;
      if (was) this.#deps.changed();
      return undefined;
    }
    // A room that starts over from a stored body knows nothing of the steps after it.
    if (this.#own !== undefined && body.version < this.#own) this.#own = undefined;
    if (body.doc !== undefined) {
      const full = { version: body.version, doc: body.doc };
      this.#replay = { body: full, frames: [] };
      this.#port?.begin(full, this.#session());
    } else if (this.#port) this.#port.resend();
    // A catch-up (its `bodySteps` follow, kept with the replay): with no editor to take it and
    // nothing to replay, the document again.
    else if (!this.#replay) this.#deps.resync();
    this.#deps.changed();
    return undefined;
  }

  #rejected(code: string): boolean | undefined {
    if (!this.#available) return undefined;
    if (code === "resync") {
      this.#deps.resync();
      return true;
    }
    if (code === "room_unavailable") {
      this.#available = false;
      this.#deps.changed();
      return true;
    }
    return undefined;
  }

  #notice(frame: Extract<LiveFrame, { kind: "notice" }>): boolean | undefined {
    const { code, version } = frame;
    if (code === "slow_down") {
      if (this.#slow !== undefined) clearTimeout(this.#slow);
      this.#slow = setTimeout(() => {
        this.#slow = undefined;
        this.#port?.resend();
      }, frame.retryAfterMs ?? 1_000);
      return undefined;
    }
    if (typeof version !== "number") return undefined;
    if (code === "saved" || code === "recovery_saved") {
      this.#saved = Math.max(this.#saved, version);
      if (this.#saveRefused !== undefined && version >= this.#saveRefused)
        this.#saveRefused = undefined;
      if (code === "recovery_saved" && typeof frame.rev === "number")
        this.#deps.recovery(frame.rev);
      this.#deps.changed();
      return true;
    }
    if (code === "save_refused") {
      this.#saveRefused = version;
      this.#deps.changed();
      return true;
    }
    return undefined;
  }
}

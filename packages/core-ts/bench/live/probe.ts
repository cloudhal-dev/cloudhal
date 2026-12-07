/**
 * RFC-0058 phase 0's probe Worker: just enough of a room to measure what the RFC left open. Not
 * product code: no auth, no policy. Bundled by `build.ts` and run on Miniflare (`miniflare.ts`)
 * and on a 2-instance workerd cluster over SeaweedFS (`cluster.ts`), CI-only.
 *
 * - `GET /noop`, `GET /parse?blocks=N`: parse an N-block body with the editor's schema and codec
 *   (Open question 1). workerd's clock does not move during CPU work, so the driver times these
 *   from outside, against `/noop`.
 * - `/room/<name>/…` goes to the `SpikeRoom` Durable Object:
 *   - `read`, `sql-write`, `kv-write[?unconfirmed=1]`: commit and output-gate latency (Open
 *     question 2);
 *   - `big?bytes=N`, `big-read`: one large write (workerd#8275);
 *   - `reset?blocks=N&log=sql|unconfirmed&keep=N`, `doc`, `agent` (POST `{ops:[{block,text}]}`): the
 *     room core with a durable op log, for the swarm runs (§6a.8);
 *   - `ws`: a hibernatable socket taking `ping`, `bcast`, `hello` and `steps` frames; the room
 *     sends `accepted` for every commit and `saved {version}` once the op log holds it.
 */
import { DurableObject } from "cloudflare:workers";
import { Node as PMNode } from "@tiptap/pm/model";
import {
  type BatchAnswer,
  BodyAuthority,
  bodyExtensions,
  bodySchema,
  createMarkdownCodec,
  replaceBlockSteps,
  type StepBatch,
} from "../../src/body-doc/index.ts";

interface Env {
  ROOMS: DurableObjectNamespace<SpikeRoom>;
}

const codec = createMarkdownCodec(bodyExtensions());

/** A body of `n` paragraphs, each a few words (the shape the swarm edits). */
export function spikeBody(n: number): string {
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(`Block ${i}: the quick brown fox jumps over the lazy dog.`);
  return `${out.join("\n\n")}\n`;
}

function loadDoc(blocks: number): PMNode {
  const loaded = codec.load(spikeBody(blocks));
  return PMNode.fromJSON(bodySchema(), loaded.doc);
}

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/noop") return json({ ok: true });
    if (url.pathname === "/parse") {
      const blocks = Number(url.searchParams.get("blocks") ?? 5000);
      const doc = loadDoc(blocks);
      return json({ blocks, nodes: doc.childCount, size: doc.content.size });
    }
    const match = /^\/room\/([\w-]{1,64})(\/.*)$/.exec(url.pathname);
    if (!match) return json({ error: "not_found" }, 404);
    const stub = env.ROOMS.get(env.ROOMS.idFromName(match[1] as string));
    return stub.fetch(new Request(new URL(`${match[2]}${url.search}`, url), request));
  },
};

interface Frame {
  kind: string;
  [key: string]: unknown;
}

export class SpikeRoom extends DurableObject<Env> {
  #authority: BodyAuthority | undefined;
  #log: "sql" | "unconfirmed" = "sql";
  #pending: { version: number; batch: string }[] = [];
  #flush: ReturnType<typeof setTimeout> | undefined;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    sql.exec("CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v BLOB)");
    sql.exec(
      "CREATE TABLE IF NOT EXISTS ops (version INTEGER PRIMARY KEY, steps TEXT, batch TEXT)",
    );
    sql.exec("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)");
  }

  /** The room core, rebuilt from the op log after a restart or a move to another instance. */
  #room(): BodyAuthority {
    if (this.#authority) return this.#authority;
    const sql = this.ctx.storage.sql;
    const meta = new Map(
      sql
        .exec<{ k: string; v: string }>("SELECT k, v FROM meta")
        .toArray()
        .map((r) => [r.k, r.v]),
    );
    const blocks = Number(meta.get("blocks") ?? 50);
    this.#log = meta.get("log") === "unconfirmed" ? "unconfirmed" : "sql";
    const keep = Number(meta.get("keep") ?? 10_000);
    const room = new BodyAuthority(loadDoc(blocks), 0, { keep });
    room.restore(
      sql
        .exec<{ steps: string; batch: string }>("SELECT steps, batch FROM ops ORDER BY version")
        .toArray()
        .map((r) => ({
          steps: JSON.parse(r.steps) as unknown[],
          ...(JSON.parse(r.batch) as { clientId: string; batchId: string }),
        })),
    );
    this.#authority = room;
    return room;
  }

  /** Commit an answer to the op log: now (agents wait for it) or within 250 ms (people). */
  #record(answer: BatchAnswer, now: boolean): void {
    if (answer.kind !== "accepted" || answer.steps.length === 0) return;
    const row = {
      version: answer.version + answer.steps.length,
      batch: JSON.stringify({
        steps: answer.steps,
        batchId: answer.batchId,
        clientId: answer.clientId,
      }),
    };
    if (now && this.#log === "sql") {
      this.#write([row]);
      return;
    }
    this.#pending.push(row);
    this.#flush ??= setTimeout(() => {
      this.#flush = undefined;
      const rows = this.#pending.splice(0);
      this.#write(rows);
    }, 250);
  }

  /**
   * The op log. `sql` rows hold outgoing messages until the bucket commit (output gates) and are
   * replayed after a move; `unconfirmed` writes skip the gate and are not replayed (swarm only).
   */
  #write(rows: { version: number; batch: string }[]): void {
    if (this.#log === "unconfirmed") {
      for (const r of rows)
        void this.ctx.storage.put(`op:${r.version}`, r.batch, { allowUnconfirmed: true });
      return;
    }
    const sql = this.ctx.storage.sql;
    for (const r of rows) {
      const { steps, batchId, clientId } = JSON.parse(r.batch) as {
        steps: unknown[];
        batchId: string;
        clientId: string;
      };
      sql.exec(
        "INSERT OR REPLACE INTO ops (version, steps, batch) VALUES (?, ?, ?)",
        r.version,
        JSON.stringify(steps),
        JSON.stringify({ batchId, clientId }),
      );
    }
    // The output gate holds this frame until the rows above are committed: "Saved" means stored.
    const last = rows.at(-1);
    if (last) this.#broadcast({ kind: "saved", version: last.version });
  }

  #broadcast(frame: unknown, except?: WebSocket): void {
    const text = JSON.stringify(frame);
    for (const ws of this.ctx.getWebSockets()) if (ws !== except) ws.send(text);
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const sql = this.ctx.storage.sql;
    switch (url.pathname) {
      case "/read":
        return json({ ok: true });
      case "/sql-write":
        sql.exec("INSERT OR REPLACE INTO kv (k, v) VALUES ('w', ?)", String(Date.now()));
        return json({ ok: true });
      case "/kv-write":
        await this.ctx.storage.put("w", Date.now(), {
          allowUnconfirmed: url.searchParams.has("unconfirmed"),
        });
        return json({ ok: true });
      case "/big": {
        const bytes = Number(url.searchParams.get("bytes") ?? 2_097_152);
        sql.exec(
          "INSERT OR REPLACE INTO kv (k, v) VALUES ('big', ?)",
          new Uint8Array(bytes).fill(7).buffer,
        );
        return json({ ok: true, bytes });
      }
      case "/big-read": {
        const row = sql
          .exec<{ n: number }>("SELECT length(v) AS n FROM kv WHERE k = 'big'")
          .toArray()[0];
        return json({ bytes: row?.n ?? 0 });
      }
      case "/reset":
        return this.#reset(url);
      case "/doc": {
        const room = this.#room();
        return json({ version: room.version, doc: room.doc.toJSON() });
      }
      case "/agent":
        return this.#agent(request);
      case "/ws": {
        const pair = new WebSocketPair();
        this.ctx.acceptWebSocket(pair[1]);
        return new Response(null, { status: 101, webSocket: pair[0] });
      }
      default:
        return json({ error: "not_found" }, 404);
    }
  }

  #reset(url: URL): Response {
    const sql = this.ctx.storage.sql;
    const blocks = Number(url.searchParams.get("blocks") ?? 50);
    const log = url.searchParams.get("log") === "unconfirmed" ? "unconfirmed" : "sql";
    const keep = Number(url.searchParams.get("keep") ?? 10_000);
    sql.exec("DELETE FROM ops");
    sql.exec(
      "INSERT OR REPLACE INTO meta (k, v) VALUES ('blocks', ?), ('log', ?), ('keep', ?)",
      String(blocks),
      log,
      String(keep),
    );
    this.#authority = undefined;
    this.#pending = [];
    const room = this.#room();
    return json({ version: room.version, blocks: room.doc.childCount });
  }

  /** An agent's call: whole-paragraph rewrites, turned into the smallest steps (§4). */
  async #agent(request: Request): Promise<Response> {
    const { ops, clientId, batchId } = (await request.json()) as {
      ops: { block: number; text: string }[];
      clientId: string;
      batchId: string;
    };
    const room = this.#room();
    const schema = bodySchema();
    const steps: unknown[] = [];
    let doc = room.doc;
    for (const op of ops) {
      if (op.block >= doc.childCount) continue;
      const old = doc.child(op.block);
      const next = schema.nodes.paragraph?.create(old.attrs, op.text ? schema.text(op.text) : null);
      if (!next) continue;
      for (const s of replaceBlockSteps(doc, op.block, next)) {
        doc = s.apply(doc).doc as PMNode;
        steps.push(s.toJSON());
      }
    }
    const answer = room.receive({ version: room.version, steps, clientId, batchId });
    this.#record(answer, true);
    if (answer.kind === "accepted" && answer.steps.length) this.#broadcast(answer);
    return json(answer);
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const frame = JSON.parse(String(message)) as Frame;
    if (frame.kind === "ping") {
      ws.send(JSON.stringify({ ...frame, kind: "pong" }));
      return;
    }
    if (frame.kind === "bcast") {
      this.#broadcast(frame, ws);
      return;
    }
    const room = this.#room();
    if (frame.kind === "hello") {
      const since = room.since(Number(frame.version ?? 0));
      const steps = (since ?? []).map((c) => ({
        step: c.step.toJSON(),
        clientId: c.clientId,
        batchId: c.batchId,
      }));
      ws.send(JSON.stringify({ kind: "welcome", version: room.version, steps, resync: !since }));
      return;
    }
    if (frame.kind === "steps") {
      const answer = room.receive(frame as unknown as StepBatch);
      this.#record(answer, false);
      if (answer.kind === "accepted") this.#broadcast(answer);
      else ws.send(JSON.stringify(answer));
    }
  }

  override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    ws.close(code === 1005 ? 1000 : code, "bye");
  }
}

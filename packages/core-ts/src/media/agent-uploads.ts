/**
 * Agents' signed upload links (RFC-0048 §2.4, §2.5, §6): the `purpose = 'agent'` rows of
 * `media_uploads`. `create_upload` opens a row bound to one file (size, type, SHA-256), the link's
 * PUT stages the bytes (`open` → `receiving` → `received`, each step a CAS), and `complete_upload`
 * inserts the asset node in one guarded batch (`received` → `completed`). A refused PUT reopens the
 * row, at most three times; received bytes stay leased until `completeBy`, then the existing media
 * garbage collection takes them. No interactive transaction anywhere (AGENTS.md rule 4).
 * Worker-safe.
 */
import { type Actor, type Asset, assertValid } from "@cloudhal/core-contracts";
import {
  BlobIntegrityError,
  readAllBytes,
  type SqlStatement,
  sha256OfBytes,
} from "@cloudhal/storage";
import { type AssetEngine, canonicalAsset, checkAssetRules } from "../assets.ts";
import { InvariantError, NotFoundError } from "../errors.ts";
import { nodeHash } from "../hash.ts";
import { ID_PREFIX } from "../ids.ts";
import { type GraphStatement, graphBatch } from "../node-marks.ts";
import { insertNodeStatement } from "../node-sql.ts";
import { inspectUpload } from "./ingest.ts";
import {
  type AssetFields,
  assetDraft,
  checkQuota,
  refusePurged,
  releaseLeaseStatement,
  type StagedContent,
  stageBuffered,
  stageStream,
  streamType,
} from "./stage.ts";
import { MEDIA_TYPES, mediaPrefix } from "./types.ts";

/** At most this many refused PUTs per link (RFC-0048 §2.4). */
export const AGENT_UPLOAD_ATTEMPTS = 3;

export type AgentUploadState = "open" | "receiving" | "received" | "completed" | "abandoned";

/** What `create_upload` declares; the PUT must match it exactly. */
export interface AgentUploadRequest {
  readonly bytes: number;
  readonly mediaType: string;
  /** Required (RFC-0048 open question 1): the SHA-256 of the file as it will be sent. */
  readonly sha256: string;
  readonly filename?: string | undefined;
  /** Applied to the asset `complete_upload` creates. */
  readonly fields?: AssetFields | undefined;
}

export interface AgentUpload {
  readonly id: string;
  readonly siteId: string;
  readonly actor: { readonly kind: string; readonly id: string };
  readonly bytes: number;
  readonly mediaType: string;
  readonly sha256: string;
  readonly filename?: string;
  readonly fields: AssetFields;
  readonly state: AgentUploadState;
  readonly attempts: number;
  /** The PUT must start before this. */
  readonly expiresAt: string;
  /** Received bytes wait for `complete_upload` until this (their lease ends here). */
  readonly completeBy: string;
  readonly createdAt: string;
  /** What the PUT stored (state `received` and later). */
  readonly received?: StagedContent;
  /** The asset `complete_upload` created or found. */
  readonly assetId?: string;
}

export interface AgentUploadLimits {
  /** Time to start the PUT (10 minutes). */
  readonly ttlMs: number;
  /** Time from creation to complete (60 minutes). */
  readonly completeMs: number;
  /** Open uploads per actor (all sites) and per site (all actors). */
  readonly maxOpenPerActor: number;
  readonly maxOpenPerSite: number;
  /** This path's cap per file (25 MB by default). */
  readonly maxBytes: number;
  /** The caller's clock (the API's); the store's otherwise. */
  readonly now?: Date | undefined;
}

type Row = {
  id: string;
  site_id: string;
  actor_kind: string;
  actor_id: string;
  sha256: string | null;
  bytes: number;
  media_type: string;
  options: string;
  state: string;
  attempts: number;
  expires_at: string;
  complete_by: string | null;
  created_at: string;
  received: string | null;
  asset_id: string | null;
};

/** Live rows hold a slot: `open` until `expiresAt`, `receiving`/`received` until `completeBy`. */
const LIVE =
  "((state = 'open' AND expires_at > ?) OR (state IN ('receiving', 'received') AND complete_by > ?))";

const parse = <T>(text: string | null, fallback: T): T => {
  if (!text) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
};

function toUpload(r: Row): AgentUpload {
  const options = parse<{ filename?: string; fields?: AssetFields }>(r.options, {});
  const received = parse<StagedContent | undefined>(r.received, undefined);
  return {
    id: r.id,
    siteId: r.site_id,
    actor: { kind: r.actor_kind, id: r.actor_id },
    bytes: r.bytes,
    mediaType: r.media_type,
    sha256: r.sha256 ?? "",
    ...(options.filename ? { filename: options.filename } : {}),
    fields: options.fields ?? {},
    state: r.state as AgentUploadState,
    attempts: r.attempts,
    expiresAt: r.expires_at,
    completeBy: r.complete_by ?? r.expires_at,
    createdAt: r.created_at,
    ...(received ? { received } : {}),
    ...(r.asset_id ? { assetId: r.asset_id } : {}),
  };
}

/** Counts bytes as they pass and errors past `max`, so a long body never reaches the store. */
function counted(stream: ReadableStream<Uint8Array>, max: number) {
  const seen = { total: 0, over: false };
  const body = stream.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        seen.total += chunk.byteLength;
        if (seen.total > max) {
          seen.over = true;
          controller.error(new BlobIntegrityError(`the body is longer than ${max} bytes`));
          return;
        }
        controller.enqueue(chunk);
      },
    }),
  );
  return { body, seen };
}

const sizeMismatch = (expected: number, actual: number | undefined) =>
  new InvariantError(
    "size_mismatch",
    `the body must be exactly ${expected} bytes, as declared to create_upload`,
    { expected, ...(actual === undefined ? {} : { actual }) },
  );

export class AgentUploads {
  readonly #a: AssetEngine;

  constructor(assets: AssetEngine) {
    this.#a = assets;
  }

  get #k() {
    return this.#a.stageKernel;
  }

  #at(now?: Date): string {
    return now?.toISOString() ?? this.#k.stamp();
  }

  /**
   * Opens one upload link's row. One batch: drops rows a day past expiry, marks rows past
   * `completeBy` abandoned, and inserts the row only while the actor and the site stay under their
   * open limits and the site quota holds the declared bytes beside what is stored and reserved.
   */
  async open(
    siteId: string,
    actor: Pick<Actor, "kind" | "id">,
    req: AgentUploadRequest,
    o: AgentUploadLimits,
  ): Promise<AgentUpload> {
    const sha256 = req.sha256.toLowerCase();
    const info = MEDIA_TYPES[req.mediaType];
    if (!/^[0-9a-f]{64}$/.test(sha256))
      throw new InvariantError("invalid_asset", "sha256 must be 64 hex digits");
    if (!info || info.peopleOnly)
      throw new InvariantError("unsupported_type", `${req.mediaType} is not accepted from agents`);
    if (!Number.isInteger(req.bytes) || req.bytes <= 0)
      throw new InvariantError(
        "invalid_asset",
        "bytes must be the file's size, a positive integer",
      );
    const cap = Math.min(info.cap, o.maxBytes);
    if (req.bytes > cap)
      throw new InvariantError(
        "too_large",
        `${info.label} files may be at most ${cap} bytes here`,
        {
          bytes: req.bytes,
          limit: cap,
        },
      );
    if (!(await this.#k.sql.get("SELECT id FROM nodes WHERE id = ? AND kind = 'site'", [siteId])))
      throw new NotFoundError("site", siteId);
    await refusePurged(this.#k.sql, siteId, [sha256]);
    const at = this.#at(o.now);
    const ms = Date.parse(at);
    const upload: AgentUpload = {
      id: this.#k.newId(ID_PREFIX.upload),
      siteId,
      actor: { kind: actor.kind, id: actor.id },
      bytes: req.bytes,
      mediaType: req.mediaType,
      sha256,
      ...(req.filename ? { filename: req.filename.slice(0, 255) } : {}),
      fields: req.fields ?? {},
      state: "open",
      attempts: 0,
      expiresAt: new Date(ms + o.ttlMs).toISOString(),
      completeBy: new Date(ms + Math.max(o.ttlMs, o.completeMs)).toISOString(),
      createdAt: at,
    };
    const quota = this.#k.quotaBytes;
    const results = await this.#k.sql.batch([
      {
        sql: "DELETE FROM media_uploads WHERE expires_at < ?",
        params: [new Date(ms - 24 * 3_600_000).toISOString()],
      },
      {
        sql: "UPDATE media_uploads SET state = 'abandoned' WHERE purpose = 'agent' AND state IN ('open', 'receiving', 'received') AND expires_at <= ? AND complete_by <= ?",
        params: [at, at],
      },
      {
        sql: `INSERT INTO media_uploads (id, site_id, actor_kind, actor_id, sha256, bytes, media_type, options, state, expires_at, created_at, purpose, attempts, complete_by)
              SELECT ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, 'agent', 0, ?
              WHERE (SELECT count(*) FROM media_uploads WHERE purpose = 'agent' AND actor_kind = ? AND actor_id = ? AND ${LIVE}) < ?
                AND (SELECT count(*) FROM media_uploads WHERE purpose = 'agent' AND site_id = ? AND ${LIVE}) < ?
                AND (? <= 0 OR (SELECT coalesce(sum(bytes), 0) FROM media_blobs WHERE site_id = ? AND state IN ('uploading', 'stored'))
                  + (SELECT coalesce(sum(bytes), 0) FROM media_uploads WHERE purpose = 'agent' AND site_id = ? AND ((state = 'open' AND expires_at > ?) OR (state = 'receiving' AND complete_by > ?)))
                  + ? <= ?)`,
        params: [
          upload.id,
          siteId,
          actor.kind,
          actor.id,
          sha256,
          upload.bytes,
          upload.mediaType,
          JSON.stringify({ filename: upload.filename, fields: upload.fields }),
          upload.expiresAt,
          at,
          upload.completeBy,
          actor.kind,
          actor.id,
          at,
          at,
          o.maxOpenPerActor,
          siteId,
          at,
          at,
          o.maxOpenPerSite,
          quota,
          siteId,
          siteId,
          at,
          at,
          upload.bytes,
          quota,
        ],
      },
    ]);
    if (results[2]?.changes === 1) return upload;
    throw await this.#openRefusal(siteId, actor, o, at);
  }

  async #openRefusal(
    siteId: string,
    actor: Pick<Actor, "kind" | "id">,
    o: AgentUploadLimits,
    at: string,
  ): Promise<InvariantError> {
    const sql = this.#k.sql;
    const mine = await sql.get<{ n: number }>(
      `SELECT count(*) AS n FROM media_uploads WHERE purpose = 'agent' AND actor_kind = ? AND actor_id = ? AND ${LIVE}`,
      [actor.kind, actor.id, at, at],
    );
    if ((mine?.n ?? 0) >= o.maxOpenPerActor)
      return new InvariantError(
        "too_many_uploads",
        `this key holds ${o.maxOpenPerActor} open uploads; finish them or let them expire first`,
        { scope: "key", limit: o.maxOpenPerActor },
      );
    const site = await sql.get<{ n: number }>(
      `SELECT count(*) AS n FROM media_uploads WHERE purpose = 'agent' AND site_id = ? AND ${LIVE}`,
      [siteId, at, at],
    );
    if ((site?.n ?? 0) >= o.maxOpenPerSite)
      return new InvariantError(
        "too_many_uploads",
        `this site has ${o.maxOpenPerSite} open uploads; try again once some finish`,
        { scope: "site", limit: o.maxOpenPerSite },
      );
    return new InvariantError(
      "quota_exceeded",
      "this site's media storage cannot hold this file beside the uploads in progress; delete unused files or ask the operator for more space",
      { quota: this.#k.quotaBytes },
    );
  }

  async get(id: string): Promise<AgentUpload | undefined> {
    const r = await this.#k.sql.get<Row>(
      "SELECT * FROM media_uploads WHERE id = ? AND purpose = 'agent'",
      [id],
    );
    return r ? toUpload(r) : undefined;
  }

  /** Live agent uploads an actor opened since `since` (all sites), for the daily limit. */
  async stats(
    actor: Pick<Actor, "kind" | "id">,
    since: string,
    now?: Date,
  ): Promise<{ count: number; bytes: number }> {
    const at = this.#at(now);
    const r = await this.#k.sql.get<{ n: number; b: number }>(
      `SELECT count(*) AS n, coalesce(sum(bytes), 0) AS b FROM media_uploads WHERE purpose = 'agent' AND actor_kind = ? AND actor_id = ? AND created_at >= ? AND ${LIVE}`,
      [actor.kind, actor.id, since, at, at],
    );
    return { count: r?.n ?? 0, bytes: r?.b ?? 0 };
  }

  /**
   * The link's PUT (RFC-0048 §2.5): claims the row before reading a byte, stages exactly the
   * declared bytes (size, sniffed type and SHA-256 checked; images buffered and stripped), and
   * records what was stored. A refusal reopens the row with one more attempt.
   */
  async receive(id: string, stream: ReadableStream<Uint8Array>, now?: Date): Promise<AgentUpload> {
    const cancel = () => stream.cancel().catch(() => {});
    const upload = await this.get(id);
    if (!upload) {
      await cancel();
      throw new NotFoundError("upload", id);
    }
    const at = this.#at(now);
    const sql = this.#k.sql;
    const claim = await sql.run(
      "UPDATE media_uploads SET state = 'receiving' WHERE id = ? AND purpose = 'agent' AND state = 'open' AND expires_at > ? AND attempts < ?",
      [id, at, AGENT_UPLOAD_ATTEMPTS],
    );
    if (claim.changes !== 1) {
      await cancel();
      throw claimRefusal(upload, at);
    }
    let staged: StagedContent;
    try {
      staged = await this.#stage(upload, stream);
    } catch (e) {
      await sql.run(
        "UPDATE media_uploads SET state = 'open', attempts = attempts + 1 WHERE id = ? AND state = 'receiving'",
        [id],
      );
      throw e;
    }
    const done = await sql.run(
      "UPDATE media_uploads SET state = 'received', received = ? WHERE id = ? AND state = 'receiving'",
      [JSON.stringify(staged), id],
    );
    if (done.changes !== 1)
      throw new InvariantError("retry", "the upload changed while its bytes were received");
    return { ...upload, state: "received", received: staged };
  }

  async #stage(u: AgentUpload, stream: ReadableStream<Uint8Array>): Promise<StagedContent> {
    const k = this.#k;
    const { body, seen } = counted(stream, u.bytes);
    const info = MEDIA_TYPES[u.mediaType];
    if (info?.kind === "image") {
      const bytes = await readAllBytes(body, u.bytes).catch(() => {
        throw sizeMismatch(u.bytes, seen.over ? undefined : seen.total);
      });
      if (bytes.byteLength !== u.bytes) throw sizeMismatch(u.bytes, bytes.byteLength);
      const actual = await sha256OfBytes(bytes);
      if (actual !== u.sha256) throw checksumMismatch(u.sha256, actual);
      const inspected = await inspectUpload({
        bytes,
        declaredType: u.mediaType,
        filename: u.filename,
        actor: "agent",
        maxBytes: u.bytes,
      });
      await refusePurged(k.sql, u.siteId, [inspected.sha256, u.sha256]);
      await checkQuota(k, u.siteId, inspected.sha256, inspected.bytes.byteLength);
      return stageBuffered(k, u.siteId, inspected, u.completeBy);
    }
    const type = streamType({ size: u.bytes, sha256: u.sha256, declaredType: u.mediaType });
    try {
      await refusePurged(k.sql, u.siteId, [u.sha256]);
      await checkQuota(k, u.siteId, u.sha256, u.bytes);
    } catch (e) {
      await body.cancel().catch(() => {});
      throw e;
    }
    try {
      return await stageStream(k, {
        siteId: u.siteId,
        stream: body,
        size: u.bytes,
        sha256: u.sha256,
        ...type,
        leaseUntil: u.completeBy,
      });
    } catch (e) {
      if (seen.over || (e instanceof BlobIntegrityError && seen.total !== u.bytes))
        throw sizeMismatch(u.bytes, seen.over ? undefined : seen.total);
      if (e instanceof BlobIntegrityError) throw checksumMismatch(u.sha256, undefined);
      throw e;
    }
  }

  /**
   * `complete_upload`: the asset node for received bytes, inserted in one batch guarded on the
   * row (`received`, before `completeBy`) and the stored blob, with the row's `completed` and the
   * lease's release anchored on the new node's hash. Repeating it answers the same asset.
   */
  async complete(
    id: string,
    actor: Actor,
    now?: Date,
  ): Promise<{ asset: Asset; existing: boolean }> {
    const upload = await this.get(id);
    if (!upload || upload.actor.kind !== actor.kind || upload.actor.id !== actor.id)
      throw new NotFoundError("upload", id);
    const at = this.#at(now);
    if (upload.state === "completed" && upload.assetId) return this.#completed(upload);
    if (upload.state === "abandoned" || upload.completeBy <= at) throw expired(upload);
    if (upload.state !== "received" || !upload.received) {
      if (upload.state === "open" && upload.expiresAt <= at) throw expired(upload);
      throw new InvariantError("upload_pending", "the bytes have not arrived yet", {
        expiresAt: upload.expiresAt,
        attempts: upload.attempts,
      });
    }
    const staged = upload.received;
    await checkQuota(this.#k, upload.siteId, staged.sha256, staged.bytes);
    const asset = canonicalAsset({
      ...assetDraft(staged, {
        siteId: upload.siteId,
        filename: upload.filename,
        uploadedBy: actor,
        source: { kind: "upload" },
        fields: upload.fields,
      }),
      schemaVersion: 1,
      id: this.#k.newId(ID_PREFIX.asset),
      rev: 0,
      createdAt: at,
      updatedAt: at,
    } as Asset);
    assertValid("asset", asset);
    checkAssetRules(asset);
    const prefix = mediaPrefix(asset.sha256);
    const insert = await insertNodeStatement("asset", asset, at, {
      sql: `NOT EXISTS (SELECT 1 FROM nodes WHERE site_id = ? AND kind = 'asset' AND key >= ? AND key < ?)
        AND EXISTS (SELECT 1 FROM media_blobs WHERE site_id = ? AND sha256 = ? AND state = 'stored' AND bytes = ? AND media_type = ?)
        AND EXISTS (SELECT 1 FROM media_uploads WHERE id = ? AND state = 'received' AND complete_by > ?)`,
      params: [
        asset.siteId,
        prefix,
        `${prefix}g`,
        asset.siteId,
        asset.sha256,
        asset.bytes,
        asset.mediaType,
        id,
        at,
      ],
    });
    const hash = await nodeHash(asset);
    const statements: GraphStatement[] = [
      insert,
      {
        sql: "UPDATE media_uploads SET state = 'completed', asset_id = ? WHERE id = ? AND state = 'received' AND EXISTS (SELECT 1 FROM nodes WHERE id = ? AND hash = ?)",
        params: [asset.id, id, asset.id, hash],
      },
      releaseLeaseStatement(asset.siteId, asset.sha256),
    ];
    const results = await graphBatch(this.#k.sql, statements, { actor, at });
    if (results[0]?.changes === 1) return { asset, existing: false };
    return this.#afterRace(upload, staged, at);
  }

  /** The insert matched nothing: the content has an asset already, or the row or blob moved. */
  async #afterRace(
    upload: AgentUpload,
    staged: StagedContent,
    at: string,
  ): Promise<{ asset: Asset; existing: boolean }> {
    const same = await this.#a.getAssetBySha256(upload.siteId, staged.sha256);
    if (same) {
      const statements: SqlStatement[] = [
        {
          sql: "UPDATE media_uploads SET state = 'completed', asset_id = ? WHERE id = ? AND state = 'received' AND EXISTS (SELECT 1 FROM nodes WHERE id = ? AND kind = 'asset')",
          params: [same.id, upload.id, same.id],
        },
        releaseLeaseStatement(upload.siteId, staged.sha256),
      ];
      await this.#k.sql.batch(statements);
    }
    const now = await this.get(upload.id);
    if (now?.state === "completed" && now.assetId) return this.#completed(now);
    if (!now || now.completeBy <= at || now.state === "abandoned") throw expired(upload);
    if (await this.#a.getAssetByPrefix(upload.siteId, mediaPrefix(staged.sha256)))
      throw new InvariantError(
        "invalid_asset",
        "another file of this site shares this content's URL prefix",
      );
    const blob = await this.#a.blobState(upload.siteId, staged.sha256);
    if (blob?.state === "purged")
      throw new InvariantError("purged", "this content was taken down on this site");
    throw new InvariantError(
      "retry",
      "the received bytes are no longer stored; PUT the file again or call create_upload",
    );
  }

  async #completed(upload: AgentUpload): Promise<{ asset: Asset; existing: boolean }> {
    const asset = upload.assetId ? await this.#a.getAsset(upload.assetId) : undefined;
    if (!asset) throw new NotFoundError("asset", upload.assetId ?? upload.id);
    return { asset, existing: true };
  }
}

function checksumMismatch(expected: string, actual: string | undefined): InvariantError {
  return new InvariantError(
    "checksum_mismatch",
    "the received bytes do not have the SHA-256 declared to create_upload",
    { expected, ...(actual ? { actual } : {}) },
  );
}

function expired(u: AgentUpload): InvariantError {
  return new InvariantError("upload_expired", "the upload expired; call create_upload again", {
    expiresAt: u.expiresAt,
    completeBy: u.completeBy,
  });
}

/** Why a PUT could not claim the row: spent, expired, out of attempts, or in use. */
function claimRefusal(u: AgentUpload, at: string): InvariantError {
  if (u.state === "open" && u.attempts >= AGENT_UPLOAD_ATTEMPTS)
    return new InvariantError(
      "too_many_attempts",
      `${AGENT_UPLOAD_ATTEMPTS} PUTs were refused; call create_upload again`,
      { attempts: u.attempts },
    );
  if ((u.state === "open" || u.state === "abandoned") && u.expiresAt <= at) return expired(u);
  if (u.state === "abandoned") return expired(u);
  return new InvariantError("upload_used", "this upload link was used already", {
    state: u.state,
  });
}

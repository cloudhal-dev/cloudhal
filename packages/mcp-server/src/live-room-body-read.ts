/**
 * What an agent reads of a body people edit live (RFC-0058 §4 "Agents", phase D4): `get_body` and
 * `get_entry` show the room's document, not the last checkpoint, so the ids and hashes an agent
 * reads are the ones its `edit_body` is checked against.
 *
 * - `markdown` is what a checkpoint now would write (the codec's minimal-diff save; the room's
 *   next checkpoint still compares against the stored body).
 * - Each block has the id agents use (`agentBlocks`: its stored id, or the virtual id of a block
 *   people made since the last checkpoint), the SHA-256 of its markdown, and who last changed it.
 * - `rev` is the room's last checkpoint (what `edit_body` takes as current), `version` the body's.
 * - A body whose blocks do not line up with its markdown (`BodyCheckpoint.blocks` absent) is not
 *   read here: the caller shows the stored one.
 *
 * The workerd room answers it as JSON (`GET /body`), checked on arrival (`parseLiveBodyRead`).
 */
import type { Actor, BodyBlock } from "@cloudhal/core-contracts";
import { agentBlocks, type BodyAuthority } from "@cloudhal/core-ts/body-doc";

/** One block of a live body as an agent reads it. */
export interface LiveBodyBlock {
  id: string;
  hash: string;
  markdown: string;
  by?: Actor;
  via?: BodyBlock["via"];
  at?: string;
}

export interface LiveBodyRead {
  /** The `rev` of the room's last checkpoint. */
  rev: number;
  /** The body's version in the room (`LiveBodyVersion`). */
  version: number;
  markdown: string;
  blocks: LiveBodyBlock[];
}

/** The live body as the room holds it now (see the module comment). */
export async function readLiveBody(
  a: BodyAuthority,
  rev: number,
): Promise<LiveBodyRead | undefined> {
  const preview = a.preview();
  const written = preview.blocks;
  if (!written) return undefined;
  const { ids, hashes } = await agentBlocks(a.doc, preview.texts);
  const blocks: LiveBodyBlock[] = [];
  let k = 0;
  ids.forEach((id, i) => {
    const markdown = preview.texts[i] ?? "";
    if (markdown === "") return;
    const cp = written[k++];
    blocks.push({
      id: id as string,
      hash: hashes[i] as string,
      markdown,
      ...(cp?.by ? { by: cp.by } : {}),
      ...(cp?.via ? { via: cp.via } : {}),
      ...(cp?.at ? { at: cp.at } : {}),
    });
  });
  return { rev, version: a.version, markdown: preview.markdown, blocks };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isBlock = (b: unknown): b is LiveBodyBlock =>
  isRecord(b) &&
  typeof b.id === "string" &&
  typeof b.hash === "string" &&
  typeof b.markdown === "string";

/** A room's answer to `GET /body`: the read, or `undefined` (not live, or not an answer). */
export function parseLiveBodyRead(body: unknown): LiveBodyRead | undefined {
  if (!isRecord(body) || !isRecord(body.read)) return undefined;
  const r = body.read;
  if (!Number.isInteger(r.rev) || !Number.isInteger(r.version) || typeof r.markdown !== "string")
    return undefined;
  if (!Array.isArray(r.blocks) || !r.blocks.every(isBlock)) return undefined;
  return r as unknown as LiveBodyRead;
}

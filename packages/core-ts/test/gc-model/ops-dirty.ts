/**
 * Operations the model runs only with the dirty set on (#944), so the seeds of the sweep's own runs
 * stay what they are: files, whose media rows a patched bucket carries over (RFC-0059 §4.2), and an
 * older build at work on the same site (A7). It deletes nothing here: the one deletion nobody can
 * see has a test of its own (`dirty-set-mixed.test.ts`).
 */
import type { Asset } from "@cloudhal/core-contracts";
import { sha256Hex } from "../../src/hash.ts";
import { readHolds } from "../../src/holds.ts";
import { mediaBlobKey } from "../../src/media/stage.ts";
import { OldBuild } from "../old-build.ts";
import { anyNode, type Op } from "./ops-content.ts";
import { type Pair, person, robot, type World } from "./world.ts";

const files = async (p: Pair, siteId: string): Promise<Asset[]> =>
  (await p.store.listAssets(siteId, { limit: 100 })).assets;

const upload: Op = async (w, p, siteId) => {
  const word = w.word();
  const text = `%PDF-1.4\n${word}\n%%EOF`;
  const bytes = new TextEncoder().encode(text);
  w.media.set(mediaBlobKey(siteId, await sha256Hex(text)), bytes);
  const { asset } = await p.store.ingestAsset({
    siteId,
    bytes,
    declaredType: "application/pdf",
    filename: `${word}.pdf`,
    uploadedBy: person,
    source: { kind: "upload" },
  });
  return `${asset.id}, ${(await p.snap(siteId, { actor: robot, reason: "agentMutation" })).id}`;
};

const caption: Op = async (w, p, siteId) => {
  const asset = w.pick(await files(p, siteId));
  if (!asset) return undefined;
  await p.store.updateAsset({ ...asset, title: { en: `File ${w.word()}` } });
  return asset.id;
};

const discard: Op = async (w, p, siteId) => {
  const asset = w.pick(await files(p, siteId));
  if (!asset) return undefined;
  await p.store.deleteAsset(asset);
  return asset.id;
};

/** An agent's saves without a change between them, as `recordSave` merges or repeats them. */
const saves: Op = async (w, p, siteId) => {
  const actor = w.chance(0.5) ? robot : person;
  const { id } = await p.store.recordSave(siteId, { actor, reason: "agentMutation" });
  return id;
};

const older: Op = async (w, p, siteId) => {
  const old = new OldBuild(p.io.sql, p.io.blobs, () => w.date().toISOString());
  const did: string[] = [];
  const held = await readHolds(p.io.sql, siteId);
  let was: { id: string; body: string } | undefined;
  for (let i = w.int(1, 4); i > 0; i--) {
    const at = await anyNode(w, p, siteId);
    const roll = w.rand();
    if (roll < 0.35) did.push(`snapshot ${await old.snapshot(siteId)}`);
    else if (roll < 0.5 && was) {
      did.push(`back ${was.id}`);
      await old.update(was.id, was);
      was = undefined;
    } else if (at && !held.has(at.node.id)) {
      was = { id: at.node.id, ...(await old.update(at.node.id, `Old ${w.word()}`)) };
      did.push(`edit ${at.node.id}`);
    }
  }
  return did.length > 0 ? did.join(", ") : undefined;
};

export const DIRTY_OPS: Record<string, { weight: number; run: Op }> = {
  upload: { weight: 4, run: upload },
  caption: { weight: 5, run: caption },
  discard: { weight: 4, run: discard },
  saves: { weight: 5, run: saves },
  olderBuild: { weight: 4, run: older },
};

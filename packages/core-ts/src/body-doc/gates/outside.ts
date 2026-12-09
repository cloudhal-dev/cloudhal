/**
 * The gates' outside writer (RFC-0058 §5, phase D2): a REST save made on the body a checkpoint
 * stored, landing a few ticks later while people keep typing. It changes, adds or removes one
 * paragraph; the room brings it in as steps (`receiveExternal`), or keeps its own version of a
 * block both changed. Its words go through the room's word accounting like anyone's (gate 3).
 */
import type { BodyCheckpoint } from "../collab/checkpoint.ts";

export interface OutsideWrite {
  /** The stored body after the write. */
  after: string;
  /** Ids of the stored body's blocks, when the checkpoint had them all. */
  beforeIds?: string[];
}

export function outsideWrite(
  checkpoint: BodyCheckpoint,
  rand: () => number,
  word: () => string,
): OutsideWrite | undefined {
  const blocks = checkpoint.blocks;
  if (!blocks || blocks.length === 0) return undefined;
  const texts = blocks.map((b) => b.markdown);
  const i = Math.floor(rand() * texts.length);
  const r = rand();
  if (r < 0.5) texts[i] = `${texts[i]}${word()}`;
  else if (r < 0.8) texts.splice(i + 1, 0, `${word()}${word()}${word()}`);
  else if (texts.length > 1) texts.splice(i, 1);
  else return undefined;
  const ids = blocks.map((b) => b.id);
  const known = ids.every((id): id is string => id !== null);
  return {
    after: `${texts.join("\n\n")}\n`,
    ...(known && rand() < 0.5 ? { beforeIds: ids } : {}),
  };
}

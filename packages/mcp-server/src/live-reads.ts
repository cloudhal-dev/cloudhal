/**
 * Agents read a body people edit live as its room holds it (RFC-0058 §4 "Agents", phase D4).
 *
 * At the site's live level `bodies`, `get_body` (an entry's) and `get_entry` ask the entry's room
 * (`LiveRooms.readBody`) after the store's read has checked the call: while the body is live, the
 * reply's markdown and blocks are the room's (people's unsaved typing included), with the ids and
 * hashes `edit_body` is checked against. A block people made since the last checkpoint has the
 * virtual id an unindexed body's blocks have. `rev` stays the last checkpoint's, which is what
 * `edit_body` takes as current.
 *
 * Nothing changes when the body is not live, the room does not answer within `LIVE_READ_BUDGET_MS`,
 * or it answers for another `rev` than the store's (a write is landing): the store's read stands.
 */
import { liveAtLeast } from "@cloudhal/core-ts";
import { splitMarkdown } from "@cloudhal/core-ts/body-doc";
import { siteCatalogOf } from "@cloudhal/core-ts/surfaces";
import { blockView } from "./body-tools.ts";
import type { ToolContext, ToolDefinition } from "./common.ts";
import { liveLevel, withinBudget } from "./live.ts";
import type { LiveBodyRead } from "./live-room-body-read.ts";

/** How long a read waits for the room before it shows the store's body. */
export const LIVE_READ_BUDGET_MS = 2_000;

const READS = new Set(["get_body", "get_entry"]);

/** The room's read of the entry the call names, when its body is live. */
async function liveRead(
  a: Record<string, unknown>,
  ctx: ToolContext,
): Promise<LiveBodyRead | undefined> {
  const read = ctx.live?.readBody;
  const { siteId, entryId } = a;
  if (!read || typeof siteId !== "string" || typeof entryId !== "string") return undefined;
  if (a.pageId !== undefined || a.sectionId !== undefined) return undefined;
  if (!liveAtLeast(await liveLevel(ctx, siteId), "bodies")) return undefined;
  return withinBudget(
    () => read(siteId, { kind: "entry", id: entryId }),
    undefined,
    LIVE_READ_BUDGET_MS,
  );
}

type Out = Record<string, unknown>;

async function bodyOut(out: Out, read: LiveBodyRead, ctx: ToolContext, siteId: string) {
  const registry = (await siteCatalogOf(ctx.store, siteId)).blocks;
  const blocks = read.blocks.map((b) => {
    const type = splitMarkdown(b.markdown).units[0]?.type ?? "paragraph";
    return blockView({ ...b, type }, registry);
  });
  return { ...out, markdown: read.markdown, blocks };
}

function entryOut(out: Out, read: LiveBodyRead): Out {
  const entry = out.entry as { body: Record<string, unknown> } & Out;
  const blocks = read.blocks.map(({ markdown: _markdown, ...b }) => b);
  return { ...out, entry: { ...entry, body: { ...entry.body, value: read.markdown, blocks } } };
}

/** `get_body` and `get_entry` show a live body as the room holds it (see the module comment). */
export function withLiveReads(def: ToolDefinition): ToolDefinition {
  if (!READS.has(def.name)) return def;
  return {
    ...def,
    handler: async (a, ctx) => {
      const out = (await def.handler(a, ctx)) as Out;
      const read = await liveRead(a, ctx);
      const rev = def.name === "get_body" ? out.rev : (out.entry as Out | undefined)?.rev;
      if (!read || read.rev !== rev) return out;
      if (def.name === "get_entry") return entryOut(out, read);
      return bodyOut(out, read, ctx, a.siteId as string);
    },
  };
}

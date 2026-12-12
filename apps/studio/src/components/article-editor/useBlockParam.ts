/**
 * The article editor's `?block=<id>` (RFC-0058 E8): a link that opens the article at one body
 * block, as the run review's "Open in editor" does. Once the body editor holds blocks, the block
 * is revealed once, as Follow reveals one (E1, `reveal`): by its stored id in a live body, and by
 * its place only while the editor holds as many top-level blocks as the stored index. Markdown
 * mode cannot show a block, so nothing then.
 *
 * The parameter is read from the address when the editor opens (the route validates it,
 * `router.tsx`), so the hook works the same under any router or none.
 */
import type { BodyBlock } from "@cloudhal/core-contracts";
import type { RevealRequest } from "@cloudhal/ui/editor";
import { useEffect, useRef, useState } from "react";
import { BLOCK_ID } from "../../lib/entry-href.ts";
import { editorShape } from "../live/useFollow.ts";

/** How often, and how many times, the hook looks for the editor before giving up. */
const WAIT_MS = 100;
const WAIT_TRIES = 100;

/** The address's `block`, when it names a stored block id. */
export function blockParam(search: string): string | undefined {
  const block = new URLSearchParams(search).get("block");
  return block && BLOCK_ID.test(block) ? block : undefined;
}

export function useBlockParam(
  blocks: readonly BodyBlock[] | undefined,
  search: () => string = () => (typeof location === "undefined" ? "" : location.search),
): RevealRequest | undefined {
  const [block] = useState(() => blockParam(search()));
  const [reveal, setReveal] = useState<RevealRequest>();
  const done = useRef(false);
  useEffect(() => {
    if (!block || !blocks || done.current) return;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      const shape = typeof document === "undefined" ? undefined : editorShape(document);
      if (shape && (shape.mode === "markdown" || shape.blocks > 0)) {
        done.current = true;
        if (shape.mode === "markdown") return;
        const index = blocks.findIndex((b) => b.id === block);
        const byPlace = index >= 0 && shape.blocks === blocks.length;
        setReveal({ blockId: block, ...(byPlace ? { index } : {}), nonce: 1 });
        return;
      }
      if (++tries < WAIT_TRIES) timer = setTimeout(look, WAIT_MS);
    };
    look();
    return () => clearTimeout(timer);
  }, [block, blocks]);
  return reveal;
}

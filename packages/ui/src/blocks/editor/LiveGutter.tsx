/**
 * The live body's gutter (RFC-0058 §8, phase D6): beside each top-level block someone is in, their
 * chips (people's initials, agents' glyph, in their colours; `PresenceStack`), on the editor's
 * inline-end side so it reads the same in right-to-left languages. Rows come from
 * `live-carets.ts`'s layout; every word from the host.
 */
import { PresenceStack } from "../PresenceStack.tsx";
import type { LiveGutterRow } from "./live-carets.ts";
import type { LiveCaretsHost } from "./types.ts";

export function LiveGutter({
  rows,
  carets,
}: {
  rows: readonly LiveGutterRow[];
  /** The host's words (`gutterLabel`, `more`) and `onSelect`; without it there is no gutter. */
  carets: Pick<LiveCaretsHost, "gutterLabel" | "more" | "onSelect"> | undefined;
}) {
  if (!carets || rows.length === 0) return null;
  return (
    <div className="pointer-events-none absolute inset-y-0 end-1 w-12" data-live-gutter>
      {rows.map((row) => (
        <div
          key={row.key}
          className="pointer-events-auto absolute end-0 flex justify-end"
          // The block's place, measured from the document: a layout value, not a design token.
          style={{ insetBlockStart: row.top }}
          data-live-gutter-block={row.key}
        >
          <PresenceStack
            size="sm"
            max={2}
            label={carets.gutterLabel}
            more={carets.more}
            {...(carets.onSelect ? { onSelect: carets.onSelect } : {})}
            members={row.members.map((m) => ({
              id: m.id,
              kind: m.kind,
              color: m.color,
              label: m.label,
              ...(m.initials ? { initials: m.initials } : {}),
              ...(m.state ? { state: m.state } : {}),
            }))}
          />
        </div>
      ))}
    </div>
  );
}

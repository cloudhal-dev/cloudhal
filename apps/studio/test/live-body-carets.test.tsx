/**
 * RFC-0058 D6 in Studio: the body editor's `carets` host from the entry's room (everyone else in
 * the body, with the presence words; the person's caret and viewport back to the room), and the
 * form's focus reporting leaving a live body's editor to report itself.
 */
import type { LivePresence } from "@cloudhal/core-contracts";
import type { LiveCaretsHost } from "@cloudhal/ui/editor";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useBodyCarets } from "../src/components/article-editor/useBodyCarets.ts";
import { type LiveRoomState, useFocusPresence } from "../src/lib/use-live.ts";
import { wrap } from "./roles-fixtures.tsx";

afterEach(cleanup);

const ENTRY = "ent_carets0001";
const node = { kind: "entry" as const, id: ENTRY };
const person = (id: string, name: string, at: Partial<LivePresence["at"]>): LivePresence => ({
  actor: { kind: "human", id, name, color: "#2563eb", client: "studio" },
  at: { siteId: "site_1", node, ...at },
  activity: "editing",
  since: "2026-12-11T09:00:00.000Z",
});

function roomOf(over: Partial<LiveRoomState> = {}): LiveRoomState {
  return {
    status: "live",
    presence: [],
    runs: [],
    claims: [],
    workItems: [],
    level: "bodies",
    access: "edit",
    siteId: "site_1",
    node,
    report: vi.fn(),
    view: vi.fn(),
    release: () => false,
    onHello: () => () => {},
    onDoc: () => () => {},
    send: () => false,
    resync: () => {},
    onEvent: () => () => {},
    ...over,
  } as LiveRoomState;
}

let seen: LiveCaretsHost | undefined;
function Carets({ room, on }: { room: LiveRoomState; on: boolean }) {
  seen = useBodyCarets(room, "user_self00001", on);
  return <p>{seen ? `${seen.members.length} · ${seen.gutterLabel}` : "off"}</p>;
}

describe("the body's carets host", () => {
  it("lists everyone else placed in the body, and sends the person's caret and viewport", async () => {
    const range = { anchor: 4, head: 9 };
    const room = roomOf({
      presence: [
        person("user_self00001", "Me", { field: "body", block: "blk_aaaaaaaa", range }),
        person("user_ada000001", "Ada Lovelace", { field: "body", block: "blk_aaaaaaaa", range }),
        person("user_bea000001", "Bea", { field: "body", block: "blk_bbbbbbbb" }),
        // Not in the body, or nowhere in it: no caret, no block.
        person("user_cy0000001", "Cy", { field: "title" }),
        person("user_dee000001", "Dee", { field: "body" }),
      ],
    });
    render(wrap(<Carets room={room} on />));
    await screen.findByText("2 · In this block");
    const host = seen as LiveCaretsHost;
    expect(host.members.map((m) => [m.name, m.block, m.range, m.initials])).toEqual([
      ["Ada Lovelace", "blk_aaaaaaaa", range, "AL"],
      ["Bea", "blk_bbbbbbbb", undefined, "B"],
    ]);
    expect(host.members[0]?.label).toBe("Ada Lovelace · Editing");
    host.report({ block: "blk_bbbbbbbb", range: { anchor: 20, head: 20 } });
    expect(room.report).toHaveBeenCalledWith(
      { field: "body", block: "blk_bbbbbbbb", range: { anchor: 20, head: 20 } },
      "editing",
    );
    host.viewport({ from: "blk_aaaaaaaa", to: "blk_bbbbbbbb" });
    expect(room.view).toHaveBeenCalledWith({ from: "blk_aaaaaaaa", to: "blk_bbbbbbbb" });
    expect(host.more([host.members[0] as never, host.members[1] as never]).text).toBe("+2");
  });

  it("is off while the body is not live", async () => {
    render(wrap(<Carets room={roomOf()} on={false} />));
    await screen.findByText("off");
    expect(seen).toBeUndefined();
  });
});

function Form({ room }: { room: LiveRoomState }) {
  const focus = useFocusPresence(room);
  return (
    <form {...focus}>
      <div data-live-field="summary">
        <input aria-label="Summary" />
      </div>
      <div data-live-field="body">
        <div data-live-carets="">
          <textarea aria-label="Body" />
        </div>
      </div>
    </form>
  );
}

describe("focus reporting beside a live body", () => {
  it("leaves the body's editor to report its own block and caret", async () => {
    const room = roomOf();
    render(<Form room={room} />);
    fireEvent.focus(screen.getByRole("textbox", { name: "Summary" }));
    await waitFor(() => expect(room.report).toHaveBeenCalledWith({ field: "summary" }, "editing"));
    vi.mocked(room.report).mockClear();
    fireEvent.focus(screen.getByRole("textbox", { name: "Body" }));
    expect(room.report).not.toHaveBeenCalled();
  });
});

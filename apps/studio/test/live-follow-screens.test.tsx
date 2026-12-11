/**
 * RFC-0058 E2 on screen: Follow from the article editor's header stack and the activity panel's
 * run rows. An agent with somewhere to go is a button that hands the editor a reveal request (a
 * new nonce each press) or scrolls to its field, and a polite region says where it went; an agent
 * with nowhere to go, or only a block while the editor is in Markdown mode, is a picture whose
 * words say why; people's chips are unchanged; below `presence` nothing changes. The Body card
 * passes the request to the editor.
 */
import type { BodyBlock, LivePresence } from "@cloudhal/core-contracts";
import type { RevealRequest } from "@cloudhal/ui/editor";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArticleBodyField } from "../src/components/article-editor/ArticleBodyField.tsx";
import { RoomPresence } from "../src/components/live/RoomPresence.tsx";
import { useFollow } from "../src/components/live/useFollow.ts";
import type { LiveRoomState } from "../src/lib/use-live.ts";
import { asRole, serve, wrap } from "./roles-fixtures.tsx";

const editorProps = vi.hoisted(() => ({ last: undefined as Record<string, unknown> | undefined }));
vi.mock("../src/components/BodyEditor.tsx", () => ({
  BodyEditor: (props: Record<string, unknown>) => {
    editorProps.last = props;
    return null;
  },
}));
vi.mock("../src/components/BodyProposals.tsx", () => ({ BodyProposals: () => null }));

const scrolled: Element[] = [];
beforeEach(() => {
  scrolled.length = 0;
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this);
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ENTRY = "ent_article01";
const blk = (n: number) => `blk_block${String(n).padStart(4, "0")}`;
const BLOCKS: BodyBlock[] = [0, 1, 2].map((i) => ({ id: blk(i), hash: "a".repeat(64) }));

function here(
  id: string,
  at: Partial<LivePresence["at"]> = {},
  kind: "agent" | "human" = "agent",
): LivePresence {
  const agent = kind === "agent";
  return {
    actor: {
      kind,
      id,
      name: agent ? "Claude" : "Ada Lovelace",
      color: "#8a3ffc",
      ...(agent
        ? {
            mode: "auto",
            runId: "run_root0001",
            principal: { kind: "human", id: "user_dee000001", name: "Dee" },
          }
        : {}),
    },
    at: { siteId: "site_1", node: { kind: "entry", id: ENTRY }, ...at },
    activity: "editing",
    since: "2026-12-11T10:00:00.000Z",
  } as LivePresence;
}

const AGENT = "agk_claude0001";
const AGENT_LABEL = "Claude for Dee · Auto · Editing";

function roomOf(over: Partial<LiveRoomState> = {}): LiveRoomState {
  return {
    status: "live",
    presence: [],
    runs: [],
    claims: [],
    workItems: [],
    level: "presence",
    access: "edit",
    siteId: "site_1",
    node: { kind: "entry", id: ENTRY },
    report: () => {},
    view: () => {},
    release: () => true,
    onHello: () => () => {},
    onDoc: () => () => {},
    send: () => false,
    resync: () => {},
    onEvent: () => () => {},
    ...over,
  };
}

const reveals: (RevealRequest | undefined)[] = [];

/** The header and a stand-in body: a title field and an editor with `count` top-level blocks. */
function Editor({
  room,
  mode = "rich",
  count = 3,
  live = false,
}: {
  room: LiveRoomState;
  mode?: "rich" | "markdown";
  count?: number;
  live?: boolean;
}) {
  const follow = useFollow({ room, blocks: BLOCKS, live });
  reveals.push(follow.reveal);
  return (
    <>
      <RoomPresence room={room} follow={follow} />
      <div data-live-field="title" data-testid="title" />
      <div data-live-field="body" ref={follow.bodyRef}>
        <div className="ch-md-editor" data-mode={mode}>
          <div className="ProseMirror">
            {Array.from({ length: count }, (_, i) => (
              <p key={blk(i)}>{i}</p>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

const lastReveal = () => reveals[reveals.length - 1];
const region = () => document.querySelector("[data-live-follow]") as HTMLElement;

describe("Follow in the header stack", () => {
  beforeEach(() => {
    reveals.length = 0;
    serve(...asRole("editor"));
  });

  it("reveals the agent's block with a new nonce per press and says where it went", async () => {
    const room = roomOf({
      presence: [
        here(AGENT, { field: "body", block: blk(1) }),
        here("user_ada000001", {}, "human"),
      ],
    });
    render(wrap(<Editor room={room} />));
    const chip = await screen.findByRole("button", {
      name: `${AGENT_LABEL} · Show where it's working`,
    });
    // People's chips stay pictures with their own words.
    expect(screen.getByRole("img", { name: "Ada Lovelace · Editing" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Claude/ })).toHaveLength(1);
    fireEvent.click(chip);
    expect(lastReveal()).toEqual({ index: 1, nonce: 1 });
    expect(region()).toHaveAttribute("role", "status");
    expect(region()).toHaveTextContent("Showing the block Claude is working in");
    fireEvent.click(chip);
    expect(lastReveal()).toEqual({ index: 1, nonce: 2 });
  });

  it("finds a live body's block by id", async () => {
    const room = roomOf({
      level: "bodies",
      presence: [here(AGENT, { block: "blk_fresh0000001" })],
    });
    render(wrap(<Editor room={room} live />));
    fireEvent.click(await screen.findByRole("button", { name: /Show where it's working/ }));
    expect(lastReveal()).toEqual({ blockId: "blk_fresh0000001", nonce: 1 });
  });

  it("scrolls to the agent's field", async () => {
    render(wrap(<Editor room={roomOf({ presence: [here(AGENT, { field: "title" })] })} />));
    fireEvent.click(await screen.findByRole("button", { name: /Show where it's working/ }));
    expect(scrolled).toEqual([screen.getByTestId("title")]);
    expect(lastReveal()).toBeUndefined();
    expect(region()).toHaveTextContent("Showing the title field, where Claude is working");
  });

  it("leaves an agent with nowhere to go a picture that says why", async () => {
    render(wrap(<Editor room={roomOf({ presence: [here(AGENT)] })} />));
    expect(
      await screen.findByRole("img", {
        name: `${AGENT_LABEL} · Not working in a part of this article you can go to`,
      }),
    ).toBeInTheDocument();
    expect(screen.queryAllByRole("button", { name: /Claude/ })).toHaveLength(0);
  });

  it("does not find a block by place when the editor holds a different count", async () => {
    const room = roomOf({ presence: [here(AGENT, { block: blk(1) })] });
    render(wrap(<Editor room={room} count={4} />));
    expect(await screen.findByRole("img", { name: /Not working in a part/ })).toBeInTheDocument();
  });

  it("asks for Rich text in Markdown mode, and follows again once it is back", async () => {
    const room = roomOf({ presence: [here(AGENT, { block: blk(2) })] });
    const { rerender } = render(wrap(<Editor room={room} mode="markdown" />));
    expect(
      await screen.findByRole("img", {
        name: `${AGENT_LABEL} · Switch to Rich text to see where it's working`,
      }),
    ).toBeInTheDocument();
    rerender(wrap(<Editor room={room} mode="rich" />));
    // The mode switch reaches Follow through the editor's `data-mode`.
    fireEvent.click(await screen.findByRole("button", { name: /Show where it's working/ }));
    expect(lastReveal()).toEqual({ index: 2, nonce: 1 });
  });

  it("changes nothing below presence", async () => {
    const room = roomOf({ level: "off", presence: [here(AGENT, { block: blk(1) })] });
    render(wrap(<Editor room={room} />));
    expect(await screen.findByRole("img", { name: AGENT_LABEL })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Claude/ })).toBeNull();
    expect(region()).toBeNull();
  });
});

describe("Follow from a run row", () => {
  beforeEach(() => {
    reveals.length = 0;
    serve(...asRole("editor"));
  });

  it("follows the run's first agent with somewhere to go and closes the panel", async () => {
    const quiet = {
      ...here("agk_aaaa000001"),
      actor: { ...here("agk_aaaa000001").actor, name: "Aaron" },
    };
    const room = roomOf({
      level: "coordination",
      runs: [{ runId: "run_root0001", label: "Translation run" }],
      presence: [quiet as LivePresence, here(AGENT, { field: "body", block: blk(0) })],
    });
    render(wrap(<Editor room={room} />));
    fireEvent.click(await screen.findByRole("button", { name: /Live activity/ }));
    const panel = await screen.findByRole("dialog");
    const run = panel.querySelector('[data-live-run="run_root0001"]') as HTMLElement;
    const chip = within(run).getByRole("button", { name: /Claude.*Show where it's working/ });
    fireEvent.click(chip);
    expect(lastReveal()).toEqual({ index: 0, nonce: 1 });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(region()).toHaveTextContent("Showing the block Claude is working in");
  });
});

describe("the Body card", () => {
  it("hands Follow's request to the editor and its container to Follow", async () => {
    const followRef = vi.fn();
    const reveal = { index: 2, nonce: 3 };
    const entry = {
      id: ENTRY,
      locale: "en",
      body: { format: "markdown", value: "a\n\nb\n\nc" },
    } as unknown as Parameters<typeof ArticleBodyField>[0]["entry"];
    await act(async () => {
      render(
        wrap(
          <ArticleBodyField
            siteId="site_1"
            entry={entry}
            host={undefined}
            defaultLocale="en"
            dirty={false}
            saving={false}
            readOnly={false}
            live={{
              host: undefined,
              carets: undefined,
              state: "idle",
              saveRefused: false,
              reveal,
              followRef,
            }}
            onChange={() => {}}
            onSave={() => {}}
            onDecided={() => {}}
          />,
        ),
      );
    });
    await waitFor(() => expect(editorProps.last?.reveal).toEqual(reveal));
    expect(followRef).toHaveBeenCalledWith(document.querySelector('[data-live-field="body"]'));
  });
});

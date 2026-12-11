/**
 * RFC-0058 E3 on screen: Follow in the page editor's header stack. A pointer scrolls its section
 * wrapper into view and moves focus to the section card's heading; a block in a rich-text section
 * is revealed in that section's editor alone (a new nonce each press); a field target scrolls to
 * its `[data-live-field]`; an agent with nowhere to go stays a picture; below `presence` nothing
 * changes. The section list is the real one, with a stand-in body editor.
 */
import type { BodyBlock, LivePresence, Page, Section } from "@cloudhal/core-contracts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RoomPresence } from "../src/components/live/RoomPresence.tsx";
import { SectionList } from "../src/components/page-editor/SectionList.tsx";
import type { PageEditorState } from "../src/components/page-editor/usePageEditor.ts";
import { usePageFollow } from "../src/components/page-editor/usePageFollow.ts";
import type { LiveRoomState } from "../src/lib/use-live.ts";
import { asRole, serve, wrap } from "./roles-fixtures.tsx";

/** The stand-in editor draws one top-level block per paragraph and keeps its last `reveal`. */
const reveals = vi.hoisted(() => new Map<string, unknown>());
vi.mock("../src/components/BodyEditor.tsx", () => ({
  BodyEditor: (props: { value: string; reveal?: unknown }) => {
    reveals.set(props.value, props.reveal);
    return (
      <div className="ch-md-editor" data-mode="rich">
        <div className="ProseMirror">
          {props.value.split("\n\n").map((p) => (
            <p key={p}>{p}</p>
          ))}
        </div>
      </div>
    );
  },
}));
vi.mock("../src/components/BodyProposals.tsx", () => ({ BodyProposals: () => null }));

const scrolled: Element[] = [];
beforeEach(() => {
  scrolled.length = 0;
  reveals.clear();
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this);
  };
  serve(...asRole("editor"));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const PAGE_ID = "pag_home00001";
const AGENT = "agk_claude0001";
const AGENT_LABEL = "Claude for Dee · Auto · Editing";
const blk = (n: number) => `blk_block${String(n).padStart(4, "0")}`;
const stored = (ns: number[]): BodyBlock[] => ns.map((n) => ({ id: blk(n), hash: "a".repeat(64) }));
const FIRST = "a\n\nb\n\nc";
const SECOND = "d\n\ne";

const SECTIONS: Section[] = [
  { id: "sec_hero00001", kind: "hero", heading: "Welcome" },
  {
    id: "sec_text00001",
    kind: "richText",
    format: "markdown",
    body: FIRST,
    blocks: stored([0, 1, 2]),
  },
  {
    id: "sec_text00002",
    kind: "richText",
    format: "markdown",
    body: SECOND,
    blocks: stored([3, 4]),
  },
] as Section[];

const PAGE = {
  schemaVersion: 1,
  id: PAGE_ID,
  siteId: "site_1",
  locale: "en",
  path: "/",
  title: "Home",
  status: "draft",
  rev: 1,
  sections: SECTIONS,
} as unknown as Page;

function here(at: Partial<LivePresence["at"]>): LivePresence {
  return {
    actor: {
      kind: "agent",
      id: AGENT,
      name: "Claude",
      color: "#8a3ffc",
      mode: "auto",
      runId: "run_root0001",
      principal: { kind: "human", id: "user_dee000001", name: "Dee" },
    },
    at: { siteId: "site_1", node: { kind: "page", id: PAGE_ID }, ...at },
    activity: "editing",
    since: "2026-12-11T10:00:00.000Z",
  } as LivePresence;
}

function roomOf(presence: LivePresence[], level = "presence"): LiveRoomState {
  return {
    status: "live",
    presence,
    runs: [],
    claims: [],
    workItems: [],
    level,
    access: "edit",
    siteId: "site_1",
    node: { kind: "page", id: PAGE_ID },
    report: () => {},
    view: () => {},
    release: () => true,
    onHello: () => () => {},
    onDoc: () => () => {},
    send: () => false,
    resync: () => {},
    onEvent: () => () => {},
  } as LiveRoomState;
}

/** The header's stack, two page fields and the real section list over a stand-in editor state. */
function Editor({ room }: { room: LiveRoomState }) {
  const follow = usePageFollow({ room, sections: PAGE.sections });
  const ed = {
    follow,
    setDraft: () => {},
    blockTypes: [],
    blockTitle: (name: string) => name,
    doc: { patchRefusals: [], dismiss: () => {} },
    site: { data: { defaultLocale: "en" } },
    host: undefined,
    save: { error: null },
    setRemoveIndex: () => {},
    dirty: false,
    query: { refetch: () => {} },
    proposals: { marks: [] },
    marks: {},
    changes: {
      sectionMark: () => undefined,
      marksFor: () => undefined,
      revealFor: () => undefined,
    },
  } as unknown as PageEditorState;
  return (
    <>
      <RoomPresence room={room} follow={follow} />
      <div data-live-field="path" data-testid="path" />
      <div data-live-field="seo.title" data-testid="seo-title" />
      <SectionList ed={ed} draft={PAGE} siteId="site_1" readOnly={false} />
    </>
  );
}

const region = () => document.querySelector("[data-live-follow]") as HTMLElement;
const chip = () =>
  screen.findByRole("button", { name: `${AGENT_LABEL} · Show where it's working` });

describe("Follow in the page editor", () => {
  it("scrolls a pointer's section into view and moves focus to its heading", async () => {
    render(wrap(<Editor room={roomOf([here({ pointer: "/sections/2/body" })])} />));
    fireEvent.click(await chip());
    const wrapper = document.querySelector('[data-live-pointer="/sections/2"]');
    expect(scrolled).toEqual([wrapper]);
    const heading = document.activeElement as HTMLElement;
    expect(heading.tagName).toBe("H3");
    expect(heading).toHaveAttribute("tabindex", "-1");
    expect(wrapper?.closest("[aria-labelledby]")?.contains(heading)).toBe(true);
    expect(region()).toHaveTextContent("Showing section 3, where Claude is working");
    expect([...reveals.values()].every((r) => r === undefined)).toBe(true);
  });

  it("reveals a section's block in that section's editor only", async () => {
    render(wrap(<Editor room={roomOf([here({ field: "sections", block: blk(4) })])} />));
    const button = await chip();
    fireEvent.click(button);
    expect(reveals.get(SECOND)).toEqual({ index: 1, nonce: 1 });
    expect(reveals.get(FIRST)).toBeUndefined();
    expect(region()).toHaveTextContent("Showing the block Claude is working in");
    fireEvent.click(button);
    expect(reveals.get(SECOND)).toEqual({ index: 1, nonce: 2 });
    expect(scrolled).toEqual([]);
  });

  it("scrolls to the path and SEO fields", async () => {
    const { unmount } = render(wrap(<Editor room={roomOf([here({ field: "path" })])} />));
    fireEvent.click(await chip());
    expect(scrolled).toEqual([screen.getByTestId("path")]);
    expect(region()).toHaveTextContent("Showing the path field, where Claude is working");
    unmount();
    scrolled.length = 0;
    render(wrap(<Editor room={roomOf([here({ pointer: "/seo/title" })])} />));
    fireEvent.click(await chip());
    expect(scrolled).toEqual([screen.getByTestId("seo-title")]);
  });

  it("leaves an agent with nowhere to go a picture that says why", async () => {
    render(wrap(<Editor room={roomOf([here({ field: "sections" })])} />));
    expect(
      await screen.findByRole("img", {
        name: `${AGENT_LABEL} · Not working in a part of this page you can go to`,
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Claude/ })).toBeNull();
  });

  it("changes nothing at off", async () => {
    render(wrap(<Editor room={roomOf([here({ pointer: "/sections/1" })], "off")} />));
    expect(await screen.findByRole("img", { name: AGENT_LABEL })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Claude/ })).toBeNull();
    expect(region()).toBeNull();
  });
});

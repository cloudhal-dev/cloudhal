/**
 * RFC-0058 E8 without a screen: the run review's choices (`lib/run-review.ts`), its gate and
 * header (`run-header.ts`), and the editor's `?block=` (`useBlockParam`, `entryBlockHref`,
 * `useLatestReveal` with three hosts).
 */
import type { BodyBlock } from "@cloudhal/core-contracts";
import type { RevealRequest } from "@cloudhal/ui/editor";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useLatestReveal } from "../src/components/article-editor/useArticleChanges.ts";
import { blockParam, useBlockParam } from "../src/components/article-editor/useBlockParam.ts";
import { reviewGate, runHeader } from "../src/components/run-review/run-header.ts";
import type { ProposalBlockGroup } from "../src/lib/api.ts";
import { entryBlockHref } from "../src/lib/entry-href.ts";
import {
  changeOf,
  chooseAll,
  chooseOne,
  countOf,
  decisionOf,
  groupKey,
  mergeChoice,
} from "../src/lib/run-review.ts";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

const blk = (n: number) => `blk_${String(n).padStart(8, "0")}`;
const edit = (n: number, ops: number[]): ProposalBlockGroup => ({
  kind: "block",
  block: blk(n),
  ops,
  now: "Old.",
  after: "New.",
});
const insert = (op: number, follows: string | null): ProposalBlockGroup => ({
  kind: "insert",
  follows,
  ops: [op],
  after: "Added.",
});
const stale = (n: number, ops: number[]): ProposalBlockGroup => ({
  ...edit(n, ops),
  problem: { reason: "changed", message: "changed since" },
});

describe("the run review's choices", () => {
  const groups = [edit(1, [0, 2]), insert(1, blk(1)), stale(2, [3]), edit(3, [4])];

  it("names groups by block or insert, and says what each does", () => {
    expect(groups.map(groupKey)).toEqual([
      `block:${blk(1)}`,
      "insert:1",
      `block:${blk(2)}`,
      `block:${blk(3)}`,
    ]);
    expect(changeOf(insert(0, null))).toBe("added");
    expect(changeOf({ kind: "block", deleted: true })).toBe("deleted");
    expect(changeOf({ kind: "block", follows: blk(4) })).toBe("moved");
    expect(changeOf(edit(1, [0]))).toBe("edited");
  });

  it("ticks every applicable group on the first read, never a stale one", () => {
    const choice = mergeChoice(undefined, groups);
    expect(countOf(groups, choice)).toEqual({ ticked: 3, total: 3 });
    // All: every applicable operation, named (never the stale group's 3).
    expect(decisionOf(groups, choice)).toEqual({ kind: "accept", ops: [0, 1, 2, 4] });
  });

  it("accepts the union of some groups, and rejects when none is ticked", () => {
    let choice = mergeChoice(undefined, groups);
    choice = chooseOne(choice, groups[1] as ProposalBlockGroup, false);
    choice = chooseOne(choice, groups[3] as ProposalBlockGroup, false);
    expect(decisionOf(groups, choice)).toEqual({ kind: "accept", ops: [0, 2] });
    expect(countOf(groups, choice)).toEqual({ ticked: 1, total: 3 });
    // A stale group cannot be ticked.
    expect(
      chooseOne(choice, groups[2] as ProposalBlockGroup, true).ticked.has(`block:${blk(2)}`),
    ).toBe(false);
    choice = chooseAll(choice, groups, false);
    expect(decisionOf(groups, choice)).toEqual({ kind: "reject" });
    choice = chooseAll(choice, groups, true);
    expect(countOf(groups, choice)).toEqual({ ticked: 3, total: 3 });
  });

  it("keeps the person's choice when the branch grows, and ticks only the new groups", () => {
    let choice = mergeChoice(undefined, groups);
    choice = chooseOne(choice, groups[0] as ProposalBlockGroup, false);
    // Unchanged reads give back the same object (no re-render loop).
    expect(mergeChoice(choice, groups)).toBe(choice);
    // The branch grew: a new insert, and block 1 gained an operation (still unticked).
    const grown = [edit(1, [0, 2, 5]), ...groups.slice(1), insert(6, blk(3))];
    const merged = mergeChoice(choice, grown);
    expect(merged.ticked.has(`block:${blk(1)}`)).toBe(false);
    expect(merged.ticked.has("insert:6")).toBe(true);
    expect(decisionOf(grown, merged)).toEqual({ kind: "accept", ops: [1, 4, 6] });
    // A group that went stale since leaves the choice.
    const went = mergeChoice(merged, [stale(3, [4]), insert(6, blk(3))]);
    expect(decisionOf([stale(3, [4]), insert(6, blk(3))], went)).toEqual({
      kind: "accept",
      ops: [6],
    });
  });
});

describe("the run review's gate and header", () => {
  it("is on from coordination, off below, pending until the lobby answers", () => {
    expect(reviewGate({ status: "connecting", level: undefined })).toBe("pending");
    expect(reviewGate({ status: "off", level: undefined })).toBe("off");
    expect(reviewGate({ status: "live", level: "presence" })).toBe("off");
    expect(reviewGate({ status: "live", level: "coordination" })).toBe("on");
    expect(reviewGate({ status: "live", level: "bodies" })).toBe("on");
  });

  it("names the run, and its agent from a child run's presence or the branches", () => {
    const lobby = {
      runs: [{ runId: "run_root0001", label: "Spring edit" }],
      presence: [
        {
          actor: {
            kind: "agent",
            id: "agk_one000001",
            name: "Writer",
            runId: "run_child001",
            mode: "auto",
            principal: { kind: "human", id: "user_dee000001", name: "Dee" },
          },
        },
      ],
    } as unknown as Parameters<typeof runHeader>[0];
    expect(runHeader(lobby, "run_root0001", { scope: ["run_root0001", "run_child001"] })).toEqual({
      label: "Spring edit",
      agent: "Writer",
      principal: "Dee",
      mode: "auto",
    });
    expect(runHeader(lobby, "run_other001", { agent: "Editor bot" })).toEqual({
      agent: "Editor bot",
    });
  });
});

describe("the editor's ?block=", () => {
  const blocks = [1, 2, 3].map((n) => ({ id: blk(n) })) as unknown as BodyBlock[];

  /** A rich body editor holding `n` top-level blocks, as `editorShape` reads it. */
  const editor = (n: number, mode: "rich" | "markdown" = "rich") => {
    const kids = Array.from({ length: n }, () => "<p>x</p>").join("");
    document.body.innerHTML = `<div class="ch-md-editor" data-mode="${mode}"><div class="ProseMirror">${kids}</div></div>`;
  };

  it("builds and reads the parameter, only for a block id", () => {
    expect(entryBlockHref("site_1", "entry_1", "news", blk(2))).toBe(
      `/sites/site_1/collections/news/entry_1?block=${blk(2)}`,
    );
    expect(entryBlockHref("site_1", "entry_1", undefined, "nope")).toBe(
      "/sites/site_1/collections/posts/entry_1",
    );
    expect(blockParam(`?block=${blk(2)}`)).toBe(blk(2));
    expect(blockParam("?block=../x")).toBeUndefined();
    expect(blockParam("")).toBeUndefined();
  });

  it("reveals the block once the editor holds blocks: by place while the counts agree", async () => {
    editor(3);
    const hook = renderHook(() => useBlockParam(blocks, () => `?block=${blk(2)}`));
    await waitFor(() =>
      expect(hook.result.current).toEqual({ blockId: blk(2), index: 1, nonce: 1 }),
    );
    hook.rerender();
    expect(hook.result.current?.nonce).toBe(1);
  });

  it("reveals by id alone when the editor's blocks differ, and nothing in markdown mode", async () => {
    editor(4);
    const byId = renderHook(() => useBlockParam(blocks, () => `?block=${blk(3)}`));
    await waitFor(() => expect(byId.result.current).toEqual({ blockId: blk(3), nonce: 1 }));
    byId.unmount();
    editor(0, "markdown");
    const md = renderHook(() => useBlockParam(blocks, () => `?block=${blk(3)}`));
    await new Promise((r) => setTimeout(r, 150));
    expect(md.result.current).toBeUndefined();
  });

  it("waits for the editor, and does nothing without the parameter", async () => {
    const late = renderHook(() => useBlockParam(blocks, () => `?block=${blk(1)}`));
    await new Promise((r) => setTimeout(r, 150));
    expect(late.result.current).toBeUndefined();
    editor(3);
    await waitFor(() =>
      expect(late.result.current).toEqual({ blockId: blk(1), index: 0, nonce: 1 }),
    );
    const none = renderHook(() => useBlockParam(blocks, () => ""));
    await new Promise((r) => setTimeout(r, 150));
    expect(none.result.current).toBeUndefined();
  });

  it("joins Follow's and Next change's reveals as a third host", () => {
    type P = { a?: RevealRequest; b?: RevealRequest; c?: RevealRequest };
    const hook = renderHook(({ a, b, c }: P) => useLatestReveal(a, b, c), {
      initialProps: {} as P,
    });
    hook.rerender({ c: { blockId: blk(2), index: 1, nonce: 1 } });
    expect(hook.result.current).toEqual({ blockId: blk(2), index: 1, nonce: 1 });
    hook.rerender({ a: { index: 0, nonce: 1 }, c: { blockId: blk(2), index: 1, nonce: 1 } });
    expect(hook.result.current).toEqual({ index: 0, nonce: 2 });
  });
});

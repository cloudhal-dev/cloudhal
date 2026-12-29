/** RFC-0059 A3 (#945): Compare names who made each change, and says so when nobody was recorded. */
import type { Snapshot } from "@cloudhal/core-contracts";
import { TooltipProvider } from "@cloudhal/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SnapshotDiffDialog } from "../src/components/SnapshotDiffDialog.tsx";
import { I18nProvider } from "../src/i18n/index.tsx";
import { diffRows } from "../src/lib/diff.ts";
import { entry, serve, taxonomyRoutes } from "./taxonomy-fixtures.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ref = (id: string, rev = 1) => ({ id, kind: "contentEntry", rev, hash: `h${rev}` }) as never;
const mira = { kind: "human", id: "user_1", name: "Mira" } as const;
const desk = { kind: "agent", id: "agent_1", name: "News desk" } as const;
const NOTE = "Who made each change is shown only when you compare with an earlier snapshot.";

function open(authors?: unknown[]) {
  serve(
    taxonomyRoutes({
      "/api/sites/site_1/entries": [entry({ title: "Model roundup" })],
      "/api/sites/site_1/snapshots/snap_1/diff/snap_2?assignments=1&menus=1": {
        added: [ref("entry_1")],
        removed: [ref("entry_3")],
        changed: [{ before: ref("entry_2"), after: ref("entry_2", 2) }],
        ...(authors ? { authors } : {}),
      },
    }),
  );
  const snapshot = {
    schemaVersion: 1,
    id: "snap_2",
    siteId: "site_1",
    parentId: "snap_1",
    siteRev: 1,
    reason: "agentMutation",
    label: "Edits",
    actor: { kind: "agent", id: "agent_2", name: "Who took it" },
    nodes: [],
    createdAt: "2026-10-08T09:00:00Z",
  } as unknown as Snapshot;
  render(
    <I18nProvider initialLocale="en">
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <TooltipProvider>
          <SnapshotDiffDialog
            siteId="site_1"
            snapshot={snapshot}
            publishedSnapshotId={undefined}
            onOpenChange={() => {}}
          />
        </TooltipProvider>
      </QueryClientProvider>
    </I18nProvider>,
  );
}

const row = async (id: string) =>
  waitFor(() => {
    const found = document.querySelector<HTMLElement>(`[data-node-id="${id}"]`);
    if (!found) throw new Error(`no row ${id}`);
    return found;
  });
const author = async (id: string) => within(await row(id)).getByTestId("change-author").textContent;

it("names a person, an agent and how many others, and an author nobody recorded", async () => {
  open([
    { id: "entry_1", author: mira },
    { id: "entry_2", author: desk, others: 2 },
    { id: "entry_3", author: null },
  ]);
  expect(await author("entry_1")).toBe("Last changed byPersonMira");
  expect(await author("entry_2")).toBe(
    "Last changed byAgentNews desk2 others changed it before that",
  );
  expect(await author("entry_3")).toBe("Who changed it was not recorded");
  // Whoever took the snapshot is not offered as an author.
  expect(screen.queryByText("Who took it")).toBeNull();
  expect(screen.queryByText(NOTE)).toBeNull();
});

it("says why there are no authors when the server gives none", async () => {
  open();
  await row("entry_1");
  expect(screen.getByText(NOTE)).toBeInTheDocument();
  expect(screen.queryByTestId("change-author")).toBeNull();
});

it("keeps an unknown author apart from one that is not there", () => {
  const rows = diffRows({
    added: [ref("entry_1"), ref("entry_2")],
    removed: [],
    changed: [],
    authors: [{ id: "entry_1", author: null }],
  });
  expect(rows.added.map((r) => r.author)).toEqual([null, undefined]);
});

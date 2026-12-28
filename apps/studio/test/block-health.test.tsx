/**
 * RFC-0051 §4 in Studio: the block health screen (rows, the draft/live switch, Repair) and the
 * editors' banner (shown only with broken blocks; Repair waits for a save).
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BrokenBlocksBanner } from "../src/components/BrokenBlocks.tsx";
import type { BrokenBlock, BrokenBlocksPage } from "../src/lib/api/block-health.ts";
import { BlockHealthPage } from "../src/routes/BlockHealthPage.tsx";
import { asRole, on, serve, wrap } from "./roles-fixtures.tsx";

vi.mock("@tanstack/react-router", async (orig) => ({
  ...(await orig<typeof import("@tanstack/react-router")>()),
  useParams: () => ({ siteId: "site_1" }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const block = (over: Partial<BrokenBlock> = {}): BrokenBlock => ({
  nodeId: "page_1",
  nodeKind: "page",
  title: "Home",
  where: "sections/sec_1",
  componentId: "sec_1",
  component: "testimonial",
  reason: "props",
  issues: ["/tone: unknown property"],
  migratable: true,
  ...over,
});

const page = (blocks: BrokenBlock[], over: Partial<BrokenBlocksPage> = {}): BrokenBlocksPage => ({
  siteId: "site_1",
  state: "draft",
  catalogVersion: "1.0",
  unconfirmed: false,
  blocks,
  scanned: 3,
  nodes: 3,
  ...over,
});

const REPAIRED = {
  siteId: "site_1",
  dryRun: false,
  repaired: [{ nodeId: "page_1", nodeKind: "page", title: "Home", fixed: ["sec_1"] }],
  left: [],
  skipped: [],
  written: 1,
  scanned: 3,
  nodes: 3,
  snapshotId: "snap_1",
};

describe("block health screen", () => {
  it("lists broken blocks with where, block, problem and fix, and repairs the drafts", async () => {
    let repaired = false;
    const fetch = serve(
      ...asRole("owner"),
      on("GET", "/api/sites/site_1/broken-blocks", () => ({
        status: 200,
        body: repaired
          ? page([])
          : page([
              block(),
              block({
                nodeId: "post_1",
                nodeKind: "contentEntry",
                title: "Launch",
                where: "body",
                componentId: "::chart#0",
                component: "chart",
                reason: "unknown",
                issues: ["no catalog has chart"],
                migratable: false,
              }),
            ]),
      })),
      on("POST", "/api/sites/site_1/broken-blocks/repair", () => {
        repaired = true;
        return { status: 200, body: REPAIRED };
      }),
    );
    vi.stubGlobal("fetch", fetch);
    render(wrap(<BlockHealthPage />));
    expect(await screen.findByText("Home")).toBeTruthy();
    expect(screen.getByText("Launch").closest("a")?.getAttribute("href")).toBe(
      "/sites/site_1/collections/posts/post_1",
    );
    expect(screen.getByText("Settings don't fit")).toBeTruthy();
    expect(screen.getByText("Unknown block")).toBeTruthy();
    expect(screen.getByText("Fix by hand")).toBeTruthy();
    expect(screen.getByText("3 of 3 pages, articles and the footer checked")).toBeTruthy();
    fireEvent.click(screen.getByTestId("repair-all-blocks"));
    expect(await screen.findByText("1 page or article repaired")).toBeTruthy();
    expect(await screen.findByText("Every block draws")).toBeTruthy();
  });

  it("repairs a site that takes many calls, going on from each nextCursor", async () => {
    let calls = 0;
    const cursors: unknown[] = [];
    const fetch = serve(
      ...asRole("owner"),
      on("GET", "/api/sites/site_1/broken-blocks", { status: 200, body: page([block()]) }),
      on("POST", "/api/sites/site_1/broken-blocks/repair", () => {
        calls++;
        return {
          status: 200,
          body: { ...REPAIRED, ...(calls < 60 && { nextCursor: `c${calls}` }) },
        };
      }),
    );
    vi.stubGlobal("fetch", fetch);
    render(wrap(<BlockHealthPage />));
    await screen.findByText("Home");
    fireEvent.click(screen.getByTestId("repair-all-blocks"));
    expect(await screen.findByText("60 pages and articles repaired")).toBeTruthy();
    for (const [u, i] of fetch.mock.calls)
      if (String(u).endsWith("/broken-blocks/repair"))
        cursors.push(JSON.parse(String((i as RequestInit).body)).cursor);
    expect(cursors).toEqual([undefined, ...Array.from({ length: 59 }, (_, n) => `c${n + 1}`)]);
  });

  it("says when the theme's own blocks were not judged", async () => {
    vi.stubGlobal(
      "fetch",
      serve(
        ...asRole("owner"),
        on("GET", "/api/sites/site_1/broken-blocks", {
          status: 200,
          body: page([], { unconfirmed: true }),
        }),
      ),
    );
    render(wrap(<BlockHealthPage />));
    expect(await screen.findByText("The site hasn't confirmed its blocks yet")).toBeTruthy();
  });
});

describe("editor banner", () => {
  const server = () =>
    serve(
      ...asRole("owner"),
      on("GET", "/api/sites/site_1/broken-blocks", { status: 200, body: page([block()]) }),
      on("POST", "/api/sites/site_1/broken-blocks/repair", { status: 200, body: REPAIRED }),
    );

  it("offers Repair for this node only, and refreshes after it", async () => {
    const fetch = server();
    vi.stubGlobal("fetch", fetch);
    render(
      wrap(
        <BrokenBlocksBanner
          siteId="site_1"
          kind="page"
          node={{ id: "page_1", rev: 2 }}
          dirty={false}
        />,
      ),
    );
    expect(await screen.findByText("1 block here doesn't draw")).toBeTruthy();
    expect(fetch.mock.calls.some(([u]) => String(u).includes("nodeId=page_1"))).toBe(true);
    fireEvent.click(screen.getByTestId("repair-blocks"));
    await waitFor(() =>
      expect(
        fetch.mock.calls.some(
          ([u, i]) =>
            String(u).endsWith("/broken-blocks/repair") &&
            (i as RequestInit).body === JSON.stringify({ nodeIds: ["page_1"] }),
        ),
      ).toBe(true),
    );
    expect(await screen.findByText("1 page or article repaired")).toBeTruthy();
  });

  it("waits for a save while the draft has unsaved edits", async () => {
    vi.stubGlobal("fetch", server());
    render(
      wrap(
        <BrokenBlocksBanner siteId="site_1" kind="page" node={{ id: "page_1", rev: 2 }} dirty />,
      ),
    );
    const button = await screen.findByTestId("repair-blocks");
    expect((button as HTMLButtonElement).disabled).toBe(true);
    // Kumo shows a disabled button's `title` as its tooltip
    expect(button.parentElement?.hasAttribute("data-base-ui-tooltip-trigger")).toBe(true);
  });

  it("shows nothing when every block draws", async () => {
    const fetch = serve(
      ...asRole("owner"),
      on("GET", "/api/sites/site_1/broken-blocks", { status: 200, body: page([]) }),
    );
    vi.stubGlobal("fetch", fetch);
    const { container } = render(
      wrap(
        <BrokenBlocksBanner
          siteId="site_1"
          kind="page"
          node={{ id: "page_1", rev: 2 }}
          dirty={false}
        />,
      ),
    );
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(container.textContent).not.toContain("doesn't draw");
  });
});

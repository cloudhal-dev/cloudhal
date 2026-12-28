import type { Snapshot } from "@cloudhal/core-contracts";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  ActorBadge,
  DecisionBadge,
  ImagePreview,
  OutcomeBadge,
  PreviewPanel,
  SearchResultPreview,
  SnapshotTimeline,
  type SnapshotTimelineLabels,
  StatusBadge,
  ToggletipBadge,
} from "../src/index.ts";

const labels: SnapshotTimelineLabels = {
  empty: "No snapshots yet",
  live: "Live",
  folded: "Folded",
  foldedReason: "Its content is gone",
  publish: "Publish",
  rollBack: "Roll back",
  compare: "Compare",
  columns: { snapshot: "Snapshot", actor: "By", changes: "Changes", when: "When" },
  reasons: {
    manual: "Manual",
    agentMutation: "Agent",
    publish: "Publish",
    rollback: "Rollback",
    scheduled: "Scheduled",
    import: "Import",
  },
};

const snap = (id: string, createdAt: string): Snapshot => ({
  schemaVersion: 1,
  id,
  siteId: "site_test000001",
  siteRev: 1,
  reason: "manual",
  actor: { kind: "human", id: "user_test000001", name: "Halil" },
  nodes: [],
  summary: { added: 1, changed: 0, removed: 0 },
  createdAt,
});

describe("StatusBadge", () => {
  it("renders the lifecycle label", () => {
    render(<StatusBadge status="review" label="In review" />);
    expect(screen.getByText("In review").closest("[data-status]")).toHaveAttribute(
      "data-status",
      "review",
    );
  });
});

describe("ToggletipBadge", () => {
  it("is a keyboard toggletip whose name carries the reason", () => {
    render(
      <ToggletipBadge
        label="Label"
        reason="Reason"
        icon={<svg data-testid="badge-icon" aria-hidden />}
      />,
    );
    const button = screen.getByRole("button", { name: /Label\s?\.\s?Reason/ });
    expect(button).toHaveAttribute("type", "button");
    expect(button).toHaveAttribute("data-base-ui-tooltip-trigger");
    expect(within(button).getByTestId("badge-icon")).toBeInTheDocument();
  });

  it("opens its reason on a press too (tooltips never open on touch) and closes on the next", async () => {
    // This file renders without cleanup between tests, so the words are this test's own.
    render(<ToggletipBadge label="Pressed" reason="Why it is pressed" />);
    const button = screen.getByRole("button", { name: /Pressed/ });
    // Only the screen-reader copy, never a bare reason, before the press.
    expect(screen.queryByText("Why it is pressed")).toBeNull();
    fireEvent.click(button);
    const shown = await screen.findByText("Why it is pressed");
    expect(button).not.toContainElement(shown);
    expect(shown).toHaveClass("max-w-72");
    // Leaving with the pointer keeps a pressed-open toggletip; a second press closes it.
    fireEvent.mouseLeave(button);
    expect(screen.getByText("Why it is pressed")).toBeInTheDocument();
    fireEvent.click(button);
    await waitFor(() => expect(screen.queryByText("Why it is pressed")).toBeNull());
  });
});

describe("SnapshotTimeline", () => {
  it("offers Publish for newer snapshots and Roll back for older ones", () => {
    const onPublish = vi.fn();
    const onRollback = vi.fn();
    const newest = snap("snap_newest00001", "2026-10-08T10:00:00Z");
    const live = snap("snap_live0000001", "2026-10-08T09:00:00Z");
    const old = snap("snap_old00000001", "2026-10-08T08:00:00Z");
    render(
      <SnapshotTimeline
        snapshots={[newest, live, old]}
        publishedSnapshotId={live.id}
        onPublish={onPublish}
        onRollback={onRollback}
        labels={labels}
        renderTime={(iso) => iso}
      />,
    );
    expect(screen.getByText("Live")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Publish"));
    expect(onPublish).toHaveBeenCalledWith(newest);
    fireEvent.click(screen.getByText("Roll back"));
    expect(onRollback).toHaveBeenCalledWith(old);
  });

  it("shows an empty state with its call to action", () => {
    render(
      <SnapshotTimeline
        snapshots={[]}
        labels={labels}
        renderTime={(iso) => iso}
        emptyContents={<button type="button">Create snapshot</button>}
      />,
    );
    expect(screen.getByText("No snapshots yet")).toBeInTheDocument();
    expect(screen.getByText("Create snapshot")).toBeInTheDocument();
  });

  it("renders the time through renderTime and marks the live row", () => {
    const live = snap("snap_live0000001", "2026-10-08T09:00:00Z");
    const { container } = render(
      <SnapshotTimeline
        snapshots={[live]}
        publishedSnapshotId={live.id}
        onPublish={vi.fn()}
        labels={labels}
        renderTime={(iso) => <time dateTime={iso}>an hour ago</time>}
      />,
    );
    const view = within(container);
    expect(view.getByText("an hour ago")).toHaveAttribute("datetime", live.createdAt);
    expect(view.getByText("Halil")).toBeInTheDocument();
    const row = view.getByText("Live").closest("[data-snapshot-id]");
    expect(row).toHaveAttribute("data-live", "true");
    expect(view.queryByText("Publish")).not.toBeInTheDocument();
  });

  it("marks a folded snapshot and offers only a rollback, unless it went into the live one", () => {
    const at = "2026-10-08T09:00:00Z";
    const live = snap("snap_live0000001", at);
    const folded = (id: string, squashedInto: string) =>
      ({
        ...snap(id, at),
        schemaVersion: 2,
        parentId: "snap_p",
        squashedInto,
      }) as never as Snapshot;
    const { container, unmount } = render(
      <SnapshotTimeline
        snapshots={[
          folded("snap_newer000001", "snap_x"),
          live,
          folded("snap_older000001", "snap_y"),
          folded("snap_inlive00001", live.id),
        ]}
        publishedSnapshotId={live.id}
        onPublish={vi.fn()}
        onRollback={vi.fn()}
        onCompare={vi.fn()}
        renderFoldedInto={(into) => <span>into {into}</span>}
        labels={labels}
        renderTime={(iso) => iso}
      />,
    );
    const row = (id: string) =>
      within(container.querySelector(`[data-snapshot-id=${id}]`) as HTMLElement);
    expect(container.querySelectorAll("[data-folded]")).toHaveLength(3);
    const newer = row("snap_newer000001");
    expect(newer.getByText("Folded")).toBeInTheDocument();
    expect(newer.getByText("into snap_x")).toBeInTheDocument();
    for (const name of ["Publish", "Compare"]) {
      expect(newer.getByRole("button", { name })).toBeDisabled();
    }
    expect(row("snap_older000001").getByRole("button", { name: "Roll back" })).toBeEnabled();
    expect(row("snap_inlive00001").queryByRole("button", { name: "Roll back" })).toBeNull();
    unmount();
  });

  it("asks the page which rows are older when the live one is not among them", () => {
    const { container, unmount } = render(
      <SnapshotTimeline
        snapshots={[snap("snap_paged000001", "2026-10-08T09:00:00Z")]}
        publishedSnapshotId="snap_elsewhere01"
        onPublish={vi.fn()}
        onRollback={vi.fn()}
        isOlderThanLive={() => true}
        labels={labels}
        renderTime={(iso) => iso}
      />,
    );
    expect(within(container).getByRole("button", { name: "Roll back" })).toBeInTheDocument();
    expect(within(container).queryByRole("button", { name: "Publish" })).toBeNull();
    unmount();
  });

  it("offers Compare only when there is something to compare with", () => {
    const onCompare = vi.fn();
    const first = snap("snap_first000001", "2026-10-08T08:00:00Z");
    const second = { ...snap("snap_second00001", "2026-10-08T09:00:00Z"), parentId: first.id };
    render(
      <SnapshotTimeline
        snapshots={[second, first]}
        onCompare={onCompare}
        labels={labels}
        renderTime={(iso) => iso}
      />,
    );
    const buttons = screen.getAllByText("Compare");
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0] as HTMLElement);
    expect(onCompare).toHaveBeenCalledWith(second);
  });
});

describe("audit badges", () => {
  it("carry machine-readable values and localised labels", () => {
    render(
      <>
        <DecisionBadge decision="deny" label="Reddedildi" />
        <OutcomeBadge outcome="pending" label="Pending" />
        <ActorBadge kind="agent" label="Agent" />
      </>,
    );
    expect(screen.getByText("Reddedildi").closest("[data-decision]")).toHaveAttribute(
      "data-decision",
      "deny",
    );
    expect(screen.getByText("Pending").closest("[data-outcome]")).toHaveAttribute(
      "data-outcome",
      "pending",
    );
    expect(screen.getByText("Agent").closest("[data-actor-kind]")).toHaveAttribute(
      "data-actor-kind",
      "agent",
    );
  });
});

describe("PreviewPanel", () => {
  const previewLabels = {
    title: "Preview",
    frameTitle: "Preview of /about",
    device: "Device",
    desktop: "Desktop",
    tablet: "Tablet",
    mobile: "Mobile",
    reload: "Reload preview",
    openInNewTab: "Open in new tab",
    loading: "Loading preview",
  };

  it("renders a fully sandboxed frame that reloads per version", () => {
    const { rerender } = render(
      <PreviewPanel src="/api/sites/s/pages/p/preview" version={3} labels={previewLabels} />,
    );
    const frame = screen.getByTitle("Preview of /about");
    expect(frame.tagName).toBe("IFRAME");
    expect(frame).toHaveAttribute("sandbox", "");
    expect(frame.getAttribute("src")).toBe("/api/sites/s/pages/p/preview?v=3.0");
    expect(screen.getByRole("status", { name: "Loading preview" })).toBeInTheDocument();
    fireEvent.load(frame);
    expect(screen.queryByRole("status", { name: "Loading preview" })).toBeNull();

    rerender(
      <PreviewPanel src="/api/sites/s/pages/p/preview" version={4} labels={previewLabels} />,
    );
    expect(screen.getByTitle("Preview of /about").getAttribute("src")).toContain("v=4.0");
    expect(screen.getByRole("link", { name: "Open in new tab" })).toHaveAttribute(
      "target",
      "_blank",
    );
  });

  it("renders tablet/mobile at their real width", () => {
    const { container } = render(
      <PreviewPanel src="/preview" labels={previewLabels} defaultDevice="mobile" />,
    );
    expect(container.querySelector("[data-device]")).toHaveAttribute("data-device", "mobile");
    expect((container.querySelector("iframe") as HTMLIFrameElement).style.width).toBe("390px");
  });
});

describe("ImagePreview", () => {
  const imageLabels = { empty: "No image", loading: "Loading image", error: "Broken image" };
  it("walks through empty, loading, loaded and broken, reporting each state", () => {
    const onStatusChange = vi.fn();
    const onLoad = vi.fn();
    const { container, rerender } = render(
      <ImagePreview
        src={undefined}
        alt="A cat"
        labels={imageLabels}
        onStatusChange={onStatusChange}
      />,
    );
    const frame = () => container.querySelector("[data-image-status]") as HTMLElement;
    expect(frame()).toHaveAttribute("data-image-status", "empty");
    expect(screen.getByText("No image")).toBeInTheDocument();
    rerender(
      <ImagePreview
        src="https://cdn.example/a.jpg"
        alt="A cat"
        labels={imageLabels}
        onLoad={onLoad}
        onStatusChange={onStatusChange}
      />,
    );
    expect(frame()).toHaveAttribute("data-image-status", "loading");
    const img = container.querySelector("img") as HTMLImageElement;
    expect(img).toHaveAttribute("alt", "A cat");
    expect(img).toHaveAttribute("referrerpolicy", "no-referrer");
    Object.defineProperty(img, "naturalWidth", { value: 1200 });
    Object.defineProperty(img, "naturalHeight", { value: 630 });
    fireEvent.load(img);
    expect(frame()).toHaveAttribute("data-image-status", "loaded");
    expect(onLoad).toHaveBeenCalledWith({ width: 1200, height: 630 });
    rerender(
      <ImagePreview
        src="https://cdn.example/gone.jpg"
        alt="A cat"
        labels={imageLabels}
        errorHint="Check the address."
        onStatusChange={onStatusChange}
      />,
    );
    fireEvent.error(container.querySelector("img") as HTMLImageElement);
    expect(frame()).toHaveAttribute("data-image-status", "error");
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("Broken image")).toBeInTheDocument();
    expect(screen.getByText("Check the address.")).toBeInTheDocument();
    expect(onStatusChange.mock.calls.map(([s]) => s)).toEqual([
      "empty",
      "loading",
      "loaded",
      "loading",
      "error",
    ]);
  });
});

describe("SearchResultPreview", () => {
  it("renders the result as plain text, the placeholder muted", () => {
    render(
      <SearchResultPreview
        siteName="Demo"
        breadcrumb="example.com › about"
        title="<b>About</b>"
        description="Nothing set"
        placeholder
      />,
    );
    const result = screen.getByTestId("search-result-preview");
    expect(result).toHaveTextContent("example.com › about");
    expect(result.querySelector("b")).toBeNull();
    expect(screen.getByText("Nothing set")).toHaveClass("italic");
  });
});

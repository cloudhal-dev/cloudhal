/**
 * #256, the dashboard-block follow-ups to #228: StatTile's "No data" state and link, the
 * scrolling StatTileGroup row, CopyId, UsageMeterRow without a limit, and the external docs pill.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CopyId,
  isCutOff,
  PageLayout,
  StatTile,
  StatTileGroup,
  UsageMeterRow,
  usageState,
} from "../src/index.ts";

afterEach(cleanup);

describe("StatTile: no data (#256)", () => {
  it("draws a flat baseline with the chip for noData and for a series of fewer than two points", () => {
    const { container } = render(
      <StatTileGroup label="Errors">
        <StatTile label="A" value={0} locale="en" noData noDataLabel="No data" />
        <StatTile label="B" value={null} locale="en" sparkline={[3]} noDataLabel="No data" />
        <StatTile label="C" value={0} locale="en" sparkline={[0, 0, 0]} noDataLabel="No data" />
        <StatTile label="D" value={5} locale="en" sparkline={[1, 2, 3]} />
      </StatTileGroup>,
    );
    const tile = (label: string) =>
      container.querySelector(`[data-stat-tile="${label}"]`)?.parentElement as HTMLElement;
    for (const empty of ["A", "B"]) {
      expect(tile(empty).querySelector("[data-stat-no-data]")).not.toBeNull();
      expect(within(tile(empty)).getByText("No data")).toBeInTheDocument();
      expect(tile(empty).querySelector("[data-sparkline]")).toBeNull();
    }
    // An all-zero series is a real measurement: its line stays, no chip.
    expect(tile("C").querySelector("[data-sparkline]")).not.toBeNull();
    expect(tile("C").querySelector("[data-stat-no-data]")).toBeNull();
    expect(tile("D").querySelector("[data-stat-no-data]")).toBeNull();
  });

  it("renders exactly as before without the new props", () => {
    const { container } = render(
      <StatTileGroup>
        <StatTile label="Visits" value={8900} locale="en" />
      </StatTileGroup>,
    );
    expect(container.querySelector("[data-stat-no-data]")).toBeNull();
    expect(container.querySelector("[data-stat-link]")).toBeNull();
  });
});

describe("StatTile: link (#256)", () => {
  it("the label is a stretched link; tab order: link, then hint button", () => {
    render(
      <StatTileGroup>
        <StatTile
          label="Requests"
          value={12}
          locale="en"
          href="/workers/api/metrics"
          hint="All requests, cached or not"
          hintLabel="About requests"
        />
      </StatTileGroup>,
    );
    const link = screen.getByRole("link", { name: "Requests" });
    expect(link).toHaveAttribute("href", "/workers/api/metrics");
    expect(link.className).toContain("after:absolute");
    // dt/dd semantics stay: the link is inside the dt, not wrapping the tile.
    expect(link.closest("dt")).not.toBeNull();
    const hint = screen.getByRole("button", { name: "About requests" });
    expect(link.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(hint.className).toContain("z-1");
  });
});

describe("StatTileGroup layout row (#256)", () => {
  const tiles = Array.from({ length: 8 }, (_, i) => `Figure ${i + 1}`).map((label, i) => (
    <StatTile key={label} label={label} value={i} locale="en" />
  ));

  it("is one scrolling row in a named, keyboard-reachable region; the grid stays the default", () => {
    const { container, rerender } = render(
      <StatTileGroup label="Metrics" layout="row" scrollLabels={{ previous: "Back", next: "More" }}>
        {tiles}
      </StatTileGroup>,
    );
    const region = screen.getByRole("region", { name: "Metrics" });
    expect(region).toHaveAttribute("tabindex", "0");
    expect(region.className).toContain("overflow-x-auto");
    const dl = region.querySelector("dl") as HTMLElement;
    expect(dl.className).toContain("grid-flow-col");
    expect(dl.children).toHaveLength(8);
    rerender(<StatTileGroup label="Metrics">{tiles}</StatTileGroup>);
    expect(screen.queryByRole("region")).toBeNull();
    expect((container.querySelector("dl") as HTMLElement).className).toContain("grid-cols-2");
  });

  it("shows the next button, named by its prop, while there is more to scroll, and scrolls", async () => {
    const scrollBy = vi.fn();
    const sizes = { scrollWidth: 1600, clientWidth: 600, scrollLeft: 0 };
    const restore: (() => void)[] = [];
    for (const [key, value] of Object.entries(sizes)) {
      const proto = HTMLElement.prototype;
      const before = Object.getOwnPropertyDescriptor(proto, key);
      Object.defineProperty(proto, key, { configurable: true, get: () => value });
      restore.push(() => before && Object.defineProperty(proto, key, before));
    }
    const beforeScrollBy = HTMLElement.prototype.scrollBy;
    HTMLElement.prototype.scrollBy = scrollBy as never;
    try {
      render(
        <StatTileGroup
          label="Metrics"
          layout="row"
          scrollLabels={{ previous: "Back", next: "More" }}
        >
          {tiles}
        </StatTileGroup>,
      );
      // At the start: only "next".
      expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
      const next = await screen.findByRole("button", { name: "More" });
      await act(async () => {
        fireEvent.click(next);
      });
      expect(scrollBy).toHaveBeenCalledTimes(1);
      const first = scrollBy.mock.calls[0]?.[0] as { left: number } | undefined;
      expect(first?.left ?? 0).toBeGreaterThan(0);
    } finally {
      for (const r of restore) r();
      HTMLElement.prototype.scrollBy = beforeScrollBy;
    }
  });
});

describe("CopyId (#256)", () => {
  const labels = { copyAction: "Copy job id", copied: "Job id copied" };
  const value = "job_8f86b3f1032e94db7ae9584a1b2c3d4e5f60718293a4b5c6";
  /** The element CopyId measures, with its widths stubbed: never the environment's layout. */
  const measure = (root: HTMLElement, scrollWidth: number, clientWidth: number) => {
    const text = (root.querySelector(".truncate") ?? root) as HTMLElement;
    Object.defineProperty(text, "scrollWidth", { configurable: true, value: scrollWidth });
    Object.defineProperty(text, "clientWidth", { configurable: true, value: clientWidth });
  };
  /** Hover (not focus: Base UI opens on focus only for `:focus-visible`, which depends on the DOM). */
  const hover = (el: HTMLElement) =>
    act(async () => {
      fireEvent.pointerEnter(el, { pointerType: "mouse" });
      fireEvent.mouseEnter(el);
      fireEvent.mouseMove(el);
    });
  const copies = () => document.body.textContent?.split(value).length ?? 0;

  it("measures: cut off, not cut off, and no layout at all", () => {
    const el = document.createElement("span");
    measure(el, 400, 120);
    expect(isCutOff(el)).toBe(true);
    measure(el, 120, 120);
    expect(isCutOff(el)).toBe(false);
    measure(el, 0, 0);
    expect(isCutOff(el)).toBe(false);
    expect(isCutOff(null)).toBe(false);
  });

  it("copies with Kumo's labels, and with no layout opens no tooltip and does not throw", async () => {
    const { container } = render(<CopyId value={value} labels={labels} />);
    expect(screen.getByRole("button", { name: "Copy job id" })).toBeInTheDocument();
    measure(container.firstElementChild as HTMLElement, 0, 0);
    await hover(container.firstElementChild as HTMLElement);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });
    // The id once, in the copy control; no tooltip copy.
    expect(copies()).toBe(2);
  });

  it("shows the whole id in a tooltip when it is cut off, and not when it fits", async () => {
    const fits = render(<CopyId value={value} labels={labels} />);
    measure(fits.container.firstElementChild as HTMLElement, 120, 120);
    await hover(fits.container.firstElementChild as HTMLElement);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });
    expect(copies()).toBe(2);
    fits.unmount();
    const cut = render(<CopyId value={value} labels={labels} />);
    measure(cut.container.firstElementChild as HTMLElement, 400, 120);
    await hover(cut.container.firstElementChild as HTMLElement);
    // Kumo's hover delay: wait for the tooltip instead of reading at once.
    await waitFor(() => expect(copies()).toBe(3), { timeout: 3000 });
  });
});

describe("UsageMeterRow without a limit (#256)", () => {
  it("renders label, toggletip and value, with no meter and no badge", () => {
    const { container } = render(
      <UsageMeterRow
        label="Databases"
        limit={null}
        valueText="3"
        info={{ text: "No quota on this plan", label: "About databases" }}
      />,
    );
    expect(container.querySelector('[role="meter"]')).toBeNull();
    const row = container.firstElementChild as HTMLElement;
    expect(row).toHaveAttribute("data-usage-state", "none");
    expect(screen.getByText("Databases")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "About databases. No quota on this plan" }),
    ).toBeInTheDocument();
  });

  it("keeps metered rows as they are: 80 % warning, danger at the limit, a zero quota", () => {
    expect(usageState(1, 0)).toBe("danger");
    expect(usageState(80, 100)).toBe("warning");
    expect(usageState(100, 100)).toBe("danger");
    const { container } = render(
      <UsageMeterRow
        label="Requests"
        used={0.4}
        limit={0.5}
        valueText="0.4 / 0.5 GB"
        warningLabel="Near the limit"
        dangerLabel="Limit reached"
      />,
    );
    expect(container.querySelector('[role="meter"]')).not.toBeNull();
    expect(screen.getByText("Near the limit")).toBeInTheDocument();
  });
});

describe("PageLayout docs pill: external docs (#256)", () => {
  it("opens an absolute URL in a new tab with the outbound marker and the new-tab words", () => {
    render(
      <PageLayout
        title="Workers"
        docsHref="https://docs.example.com/workers"
        docsLabel="View docs"
        docsNewTabLabel="(opens in a new tab)"
      />,
    );
    const pill = screen.getByRole("link", { name: /View docs/ });
    expect(pill).toHaveAttribute("target", "_blank");
    expect(pill.getAttribute("rel")).toContain("noopener");
    expect(pill.getAttribute("rel")).toContain("noreferrer");
    expect(pill.querySelectorAll("svg").length).toBeGreaterThanOrEqual(2);
    expect(pill.textContent).toContain("(opens in a new tab)");
  });

  it("keeps a path as before, and docsExternal overrides either way", () => {
    const { rerender } = render(
      <PageLayout title="Workers" docsHref="/docs/workers" docsLabel="View docs" />,
    );
    expect(screen.getByRole("link", { name: "View docs" })).not.toHaveAttribute("target");
    rerender(
      <PageLayout title="Workers" docsHref="/docs/workers" docsLabel="View docs" docsExternal />,
    );
    expect(screen.getByRole("link", { name: /View docs/ })).toHaveAttribute("target", "_blank");
    rerender(
      <PageLayout
        title="Workers"
        docsHref="https://docs.example.com/workers"
        docsLabel="View docs"
        docsExternal={false}
      />,
    );
    expect(screen.getByRole("link", { name: "View docs" })).not.toHaveAttribute("target");
  });
});

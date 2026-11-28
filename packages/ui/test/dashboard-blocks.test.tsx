/**
 * The dashboard-pattern blocks (#228): ListToolbar's fixed slots, StatusIndicator,
 * UsageMeterRow, PageLayout's docs pill and its resource mode, with the keyboard and focus order
 * across the resource tabs (DESIGN.md §2a, §2aj).
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  Button,
  ListToolbar,
  PageCrumbsSlot,
  PageFrameProvider,
  PageLayout,
  type ResourceMode,
  StatusIndicator,
  TopBarSwitcher,
  UsageMeterRow,
  usageState,
} from "../src/index.ts";

afterEach(cleanup);

/** The elements Tab visits, in order (tabindex ≥ 0, not disabled, document order). */
function tabOrder(root: HTMLElement): HTMLElement[] {
  const candidates = root.querySelectorAll<HTMLElement>(
    "a[href], button, input, select, textarea, [tabindex]",
  );
  return [...candidates].filter(
    (el) =>
      el.tabIndex >= 0 &&
      !(el as HTMLButtonElement).disabled &&
      el.getAttribute("aria-hidden") !== "true" &&
      !el.closest('[aria-hidden="true"]'),
  );
}
const nameOf = (el: HTMLElement) =>
  el.getAttribute("aria-label") ?? el.textContent?.trim() ?? el.tagName;

describe("ListToolbar", () => {
  it("keeps its slots in one order: search, filters, actions, sort, refresh last", () => {
    const onRefresh = vi.fn();
    const { container } = render(
      <ListToolbar
        search=""
        onSearch={() => {}}
        placeholder="Search Workers"
        sort={<Button>Sort</Button>}
        refresh={{ onRefresh, label: "Refresh" }}
        actions={<Button>Clear filters</Button>}
        filters={<Button>Status</Button>}
      />,
    );
    const order = tabOrder(container).map(nameOf);
    expect(order.slice(-4)).toEqual(["Status", "Clear filters", "Sort", "Refresh"]);
    expect(order.indexOf("Search Workers")).toBeLessThan(order.indexOf("Status"));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("draws facets and the sort as one named Toolbar group, from data, refresh last (#255)", async () => {
    const onKind = vi.fn();
    const onSort = vi.fn();
    const onRefresh = vi.fn();
    const { container } = render(
      <ListToolbar
        search=""
        onSearch={() => {}}
        placeholder="Search Workers"
        filters={<Button>Clear filters</Button>}
        facets={[
          {
            label: "Kind",
            value: "all",
            items: { all: "All kinds", worker: "Workers", page: "Pages" },
            onValueChange: onKind,
          },
          {
            label: "Status",
            value: "all",
            items: { all: "All states", ready: "Ready" },
            onValueChange: () => {},
          },
        ]}
        sortBy={{
          label: "Sort by",
          value: "modified",
          items: { modified: "Last modified", name: "Name" },
          onValueChange: onSort,
        }}
        refresh={{ onRefresh, label: "Refresh", loading: true }}
        controlsLabel="Filters"
      />,
    );
    // One named group holds the facets and the sort, in that order; nothing threw
    // (Toolbar.Button outside a Toolbar would).
    const group = screen.getByRole("toolbar", { name: "Filters" });
    expect(group).toHaveAttribute("data-list-controls");
    const parts = within(group)
      .getAllByRole("combobox")
      .map((el) => el.getAttribute("aria-label"));
    expect(parts).toEqual(["Kind", "Status", "Sort by"]);
    // Refresh is last, right after the group and outside it, so it stays a Tab stop.
    const refresh = screen.getByRole("button", { name: "Refresh" });
    expect(refresh.closest('[role="toolbar"]')).toBeNull();
    expect(group.compareDocumentPosition(refresh) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Phones: the group scrolls inside itself, never the page.
    expect(group.className.split(" ")).toEqual(
      expect.arrayContaining(["overflow-x-auto", "max-w-full", "min-w-0"]),
    );
    // The free-form slot is never wrapped in a second frame.
    const clear = screen.getByRole("button", { name: "Clear filters" });
    expect(clear.closest('[role="toolbar"]')).toBeNull();
    // Tab order: the search's toolbar, the free-form controls, then the group.
    const order = tabOrder(container).map(nameOf);
    expect(order.indexOf("Clear filters")).toBeLessThan(order.indexOf("Kind"));
    expect(order.at(-1)).toBe("Refresh");
    await act(async () => {
      fireEvent.click(refresh);
    });
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("renders no control group without facets, sort or refresh", () => {
    const { container } = render(
      <ListToolbar
        search=""
        onSearch={() => {}}
        placeholder="Search"
        filters={<Button>X</Button>}
      />,
    );
    expect(container.querySelector("[data-list-controls]")).toBeNull();
  });

  it("is a named search field that reports what is typed", () => {
    const onSearch = vi.fn();
    render(<ListToolbar search="" onSearch={onSearch} placeholder="Search Workers" />);
    fireEvent.change(screen.getByRole("textbox", { name: "Search Workers" }), {
      target: { value: "api" },
    });
    expect(onSearch).toHaveBeenCalledWith("api");
    expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
  });
});

describe("StatusIndicator", () => {
  it("says the state in words; the coloured mark is decorative", () => {
    const { container } = render(<StatusIndicator label="Running" tone="info" active />);
    const root = container.querySelector("[data-status-tone]") as HTMLElement;
    expect(root).toHaveAttribute("data-status-tone", "info");
    expect(root).toHaveAttribute("data-active");
    expect(screen.getByText("Running")).toBeVisible();
    expect(root.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });

  it("draws a dot or a thin bar", () => {
    const { container, rerender } = render(<StatusIndicator label="Ready" tone="success" />);
    expect(container.querySelector(".rounded-full")).not.toBeNull();
    rerender(<StatusIndicator label="Failed" tone="danger" shape="bar" />);
    expect(container.querySelector(".rounded-full")).toBeNull();
    expect(container.querySelector("[data-active]")).toBeNull();
  });
});

describe("UsageMeterRow", () => {
  it("warns at 80 % and is danger at the limit", () => {
    expect(usageState(79, 100)).toBe("normal");
    expect(usageState(80, 100)).toBe("warning");
    expect(usageState(100, 100)).toBe("danger");
    expect(usageState(150, 100)).toBe("danger");
    expect(usageState(5, 10, 0.5)).toBe("warning");
    expect(usageState(0, 0)).toBe("normal");
    expect(usageState(1, 0)).toBe("danger");
  });

  it("is a named meter that reads the value and the state, with an info toggletip", async () => {
    const { container } = render(
      <UsageMeterRow
        label="Requests today"
        used={85_000}
        limit={100_000}
        valueText="85,000 / 100,000"
        info={{ text: "Resets at 00:00 UTC.", label: "About requests today" }}
        warningLabel="Near the limit"
        dangerLabel="Limit reached"
      />,
    );
    const meter = screen.getByRole("meter", { name: "Requests today" });
    expect(meter).toHaveAttribute("aria-valuetext", "85,000 / 100,000, Near the limit");
    expect(container.querySelector("[data-usage-state]")).toHaveAttribute(
      "data-usage-state",
      "warning",
    );
    expect(screen.getByText("Near the limit")).toBeInTheDocument();
    // The explanation is part of the button's name: the tooltip popup describes nothing.
    const info = screen.getByRole("button", {
      name: "About requests today. Resets at 00:00 UTC.",
    });
    await act(async () => {
      fireEvent.click(info);
    });
    expect(await screen.findByText("Resets at 00:00 UTC.")).toBeInTheDocument();
  });

  it("keeps Kumo's own label row first in the meter (the row it hides for sighted users)", () => {
    render(
      <UsageMeterRow
        label="Storage"
        used={2}
        limit={10}
        valueText="2 GB / 10 GB"
        warningLabel="Near the limit"
        dangerLabel="Limit reached"
      />,
    );
    const meter = screen.getByRole("meter", { name: "Storage" });
    expect(meter.firstElementChild?.textContent).toContain("Storage");
    expect(meter).toHaveAttribute("aria-valuetext", "2 GB / 10 GB");
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("UsageMeterRow with a fractional limit", () => {
  it("fills to the real limit: 0.5 of 0.5 is a full, danger bar", () => {
    const { container } = render(
      <UsageMeterRow
        label="Storage"
        used={0.5}
        limit={0.5}
        valueText="0.5 GB / 0.5 GB"
        warningLabel="Near the limit"
        dangerLabel="Limit reached"
      />,
    );
    const meter = screen.getByRole("meter", { name: "Storage" });
    expect(meter).toHaveAttribute("aria-valuemax", "0.5");
    expect(meter).toHaveAttribute("aria-valuenow", "0.5");
    expect(container.querySelector("[data-usage-state]")).toHaveAttribute(
      "data-usage-state",
      "danger",
    );
    expect(meter).toHaveAttribute("aria-valuetext", "0.5 GB / 0.5 GB, Limit reached");
  });
});

describe("PageLayout", () => {
  it("shows the docs pill after the title only with a link and its word", () => {
    const { rerender } = render(
      <PageLayout title="Workers" docsHref="/docs/workers" docsLabel="View docs" />,
    );
    expect(screen.getByRole("link", { name: "View docs" })).toHaveAttribute(
      "href",
      "/docs/workers",
    );
    rerender(<PageLayout title="Workers" docsHref="/docs/workers" />);
    expect(screen.queryByRole("link")).toBeNull();
  });
});

const TABS = [
  { value: "overview", label: "Overview" },
  { value: "metrics", label: "Metrics" },
  { value: "deployments", label: "Deployments" },
  { value: "settings", label: "Settings" },
];

const ENVIRONMENTS = [
  { id: "production", name: "Production" },
  { id: "preview", name: "Preview" },
];

function ResourcePage({
  onTab,
  onEnvironment,
  extra,
}: {
  onTab?: (v: string) => void;
  onEnvironment?: (id: string) => void;
  extra?: Pick<ResourceMode, "variant" | "labels" | "actionsNote">;
}) {
  const [tab, setTab] = useState("overview");
  return (
    <PageLayout
      crumbs={<a href="/workers">Workers</a>}
      title="api-gateway"
      actions={
        <>
          <Button>Edit code</Button>
          <Button variant="primary">Deploy</Button>
        </>
      }
      resource={{
        tabs: TABS,
        tab,
        onTabChange: (v) => {
          setTab(v);
          onTab?.(v);
        },
        switcher: (
          <TopBarSwitcher
            current={ENVIRONMENTS[0] as (typeof ENVIRONMENTS)[number]}
            items={ENVIRONMENTS}
            onSelect={(item) => onEnvironment?.(item.id)}
            extra={<p>All environments</p>}
            ariaLabel="Environment: Production"
          />
        ),
        ...extra,
      }}
    >
      <p>Tab body: {tab}</p>
    </PageLayout>
  );
}

/** The page inside a frame, as an app shell renders it: the crumbs go to its top bar. */
const InFrame = (props: Parameters<typeof ResourcePage>[0]) => (
  <PageFrameProvider>
    <header>
      <PageCrumbsSlot className="hidden flex-1 sm:flex" />
    </header>
    <main>
      <ResourcePage {...props} />
    </main>
  </PageFrameProvider>
);

describe("PageLayout resource mode", () => {
  it("has no large title, keeps a hidden h1, and puts the tabs under the top bar", () => {
    const { container } = render(<ResourcePage />);
    const h1 = screen.getByRole("heading", { level: 1, name: "api-gateway" });
    expect(h1).toHaveClass("sr-only");
    expect(container.querySelector(".text-3xl")).toBeNull();
    const header = container.querySelector("[data-resource-header]") as HTMLElement;
    expect(
      within(header)
        .getAllByRole("tab")
        .map((t) => t.textContent),
    ).toEqual(["Overview", "Metrics", "Deployments", "Settings"]);
    expect(within(header).getByRole("button", { name: "Deploy" })).toBeInTheDocument();
  });

  it("focus order: crumbs, switcher, the tab bar (one stop), the actions (primary last), content", () => {
    const { container } = render(<ResourcePage />);
    const order = tabOrder(container).map(nameOf);
    expect(order).toEqual([
      "Workers",
      "Environment: Production",
      "Overview",
      "Edit code",
      "Deploy",
    ]);
  });

  const keyOn = (el: Element, k: string, up = false) =>
    act(async () => {
      fireEvent.keyDown(el, { key: k, code: k === " " ? "Space" : k });
      if (up) fireEvent.keyUp(el, { key: k, code: k === " " ? "Space" : k });
    });

  it("arrow keys move focus without opening; the keyboard opens a tab; one tab stop", async () => {
    const onTab = vi.fn();
    const { container } = render(<ResourcePage onTab={onTab} />);
    const overview = screen.getByRole("tab", { name: "Overview" });
    await act(async () => overview.focus());
    await keyOn(overview, "ArrowRight");
    const metrics = screen.getByRole("tab", { name: "Metrics" });
    expect(document.activeElement).toBe(metrics);
    // Focus alone opens nothing (Kumo's default manual activation).
    expect(onTab).not.toHaveBeenCalled();
    // The keyboard opens it. A tab is a native button: browsers turn Enter into a click, which
    // happy-dom does not simulate, so the test presses Space (keydown + keyup), which it does.
    await keyOn(metrics, " ", true);
    expect(onTab).toHaveBeenCalledTimes(1);
    expect(onTab).toHaveBeenLastCalledWith("metrics");
    expect(metrics).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Tab body: metrics")).toBeInTheDocument();
    // Still one tab stop for the bar, now on the selected tab.
    const stops = tabOrder(container).filter((el) => el.getAttribute("role") === "tab");
    expect(stops.map(nameOf)).toEqual(["Metrics"]);
    await keyOn(metrics, "End");
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Settings" }));
    await keyOn(document.activeElement as Element, "Home");
    expect(document.activeElement).toBe(overview);
  });

  it("a click opens a tab", async () => {
    const onTab = vi.fn();
    render(<ResourcePage onTab={onTab} />);
    const settings = screen.getByRole("tab", { name: "Settings" });
    await act(async () => {
      fireEvent.click(settings);
    });
    expect(onTab).toHaveBeenCalledWith("settings");
    expect(settings).toHaveAttribute("aria-selected", "true");
  });

  it("draws one rule under the tabs, wide and narrow, and never wraps the row", () => {
    const { container } = render(<ResourcePage />);
    const header = container.querySelector("[data-resource-header]") as HTMLElement;
    const tabsLine = container.querySelector("[data-resource-tabs]") as HTMLElement;
    const classes = (el: Element) => el.className.split(" ");
    // Kumo's own list border is off: the indicator sits on our rule only.
    const list = within(header).getByRole("tablist");
    expect(classes(list)).toContain("border-b-0");
    expect(classes(list)).not.toContain("border-b");
    // Narrow: the tab line carries the rule; the header has none of its own.
    expect(classes(tabsLine)).toEqual(expect.arrayContaining(["border-b", "border-kumo-hairline"]));
    expect(classes(header)).not.toContain("border-b");
    // Wide: the rule moves to the header row, under tabs and actions alike.
    expect(classes(tabsLine)).toContain("@3xl/page:border-b-0");
    expect(classes(header)).toEqual(
      expect.arrayContaining(["@3xl/page:flex-row", "@3xl/page:border-b"]),
    );
    // No wrapping row in either layout (wrapped, the rule left the tabs).
    expect(classes(header)).not.toContain("flex-wrap");
    expect(header.children[1]).toBe(tabsLine);
  });

  it("on phones (#254): the name and the switcher get a line above the tabs, one h1", async () => {
    const { container } = render(<InFrame />);
    const main = container.querySelector("main") as HTMLElement;
    const phone = await within(main).findByText("api-gateway", { selector: "span" });
    const line = phone.closest("[data-resource-phone]") as HTMLElement;
    // Shown below `sm`, where the reference shell hides the crumbs slot; never on wider screens.
    expect(line.className.split(" ")).toContain("sm:hidden");
    expect(phone).toHaveAttribute("aria-hidden", "true");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    // The switcher is in it, and comes before the tabs in the page's focus order.
    const order = tabOrder(main).map(nameOf);
    expect(order).toEqual(["Environment: Production", "Overview", "Edit code", "Deploy"]);
    // The top bar still holds the crumbs and the switcher for wider screens.
    const top = container.querySelector("header") as HTMLElement;
    expect(within(top).getByText("Workers")).toBeInTheDocument();
    expect(within(top).getByRole("button", { name: "Environment: Production" })).toBeVisible();
  });

  it("without a frame there is no phone line: the crumbs and switcher are inline", () => {
    const { container } = render(<ResourcePage />);
    expect(container.querySelector("[data-resource-phone]")).toBeNull();
  });

  it("TopBarSwitcher: a content-sized menu at the start, the current item ticked, extra last", async () => {
    const onEnvironment = vi.fn();
    render(<ResourcePage onEnvironment={onEnvironment} />);
    const trigger = screen.getByRole("button", { name: "Environment: Production" });
    expect(trigger.className.split(" ")).not.toContain("w-full");
    await act(async () => {
      fireEvent.click(trigger);
    });
    const menu = await screen.findByRole("menu");
    expect(menu.className.split(" ")).toContain("min-w-56");
    expect(menu.className).not.toContain("--anchor-width");
    const items = within(menu).getAllByRole("menuitem");
    expect(items.map((i) => i.textContent)).toEqual(["Production", "Preview"]);
    expect(items[0]?.querySelector("svg")).not.toBeNull();
    expect(within(menu).getByText("All environments")).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(items[1] as HTMLElement);
    });
    expect(onEnvironment).toHaveBeenCalledWith("preview");
  });

  it("segmented tabs (#254): Kumo's segmented track, no rule, the scroll labels passed on", () => {
    const { container } = render(
      <ResourcePage
        extra={{
          variant: "segmented",
          labels: { scrollStart: "Sola kaydır", scrollEnd: "Sağa kaydır" },
        }}
      />,
    );
    const header = container.querySelector("[data-resource-header]") as HTMLElement;
    const tabsLine = container.querySelector("[data-resource-tabs]") as HTMLElement;
    const classes = (el: Element) => el.className.split(" ");
    expect(classes(header)).not.toContain("@3xl/page:border-b");
    expect(classes(tabsLine)).not.toContain("border-b");
    const list = within(header).getByRole("tablist");
    expect(classes(list)).not.toContain("border-b-0");
    // The tab keyboard and the focus order stay the same.
    expect(tabOrder(container).map(nameOf)).toEqual([
      "Workers",
      "Environment: Production",
      "Overview",
      "Edit code",
      "Deploy",
    ]);
    // Kumo's scroll buttons are always there, hidden (and out of the tab order) until the track
    // overflows; their names are the labels given, never Kumo's English defaults.
    const scrolls = [...header.querySelectorAll('[data-kumo-part="overflow-control"]')];
    expect(scrolls.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Sola kaydır",
      "Sağa kaydır",
    ]);
    expect(scrolls.every((b) => b.getAttribute("tabindex") === "-1")).toBe(true);
  });

  it("actionsNote (#254): right-aligned after the actions, not focusable; nothing when absent", () => {
    const { container, rerender } = render(
      <ResourcePage extra={{ actionsNote: "Deploy waits for the running build" }} />,
    );
    const note = container.querySelector("[data-resource-actions-note]") as HTMLElement;
    expect(note.textContent).toBe("Deploy waits for the running build");
    expect(note.className.split(" ")).toContain("text-end");
    expect(note.tabIndex).toBe(-1);
    const deploy = screen.getByRole("button", { name: "Deploy" });
    // DOM order: tabs, actions, then the note (and the rule stays on the header row above it).
    expect(deploy.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(note.closest("[data-resource-header]")).toBeNull();
    rerender(<ResourcePage extra={{ actionsNote: null }} />);
    expect(container.querySelector("[data-resource-actions-note]")).toBeNull();
    expect(container.querySelector("[data-resource-page-header]")).toBeNull();
  });
});

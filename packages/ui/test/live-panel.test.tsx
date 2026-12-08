import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  Button,
  LiveList,
  LiveListRow,
  LivePanel,
  LivePanelSection,
  PresenceChip,
  TooltipProvider,
} from "../src/index.ts";

afterEach(cleanup);

const CLAUDE = {
  id: "agent_claude1",
  kind: "agent" as const,
  color: "#7c3aed",
  label: "Claude for Ada · Auto · Drafting",
};

function Panel({ open = false, onOpenChange = () => {} }) {
  return (
    <TooltipProvider>
      <LivePanel
        text="1 claim · 2 agents"
        label="Live activity: 1 claim · 2 agents"
        title="Live activity"
        open={open}
        onOpenChange={onOpenChange}
      >
        <LivePanelSection title="Claims">
          <LiveList label="Claims">
            <LiveListRow
              data-live-claim="clm_1"
              lead={<PresenceChip size="sm" member={CLAUDE} />}
              title="Rewrite the FAQ"
              detail="Claude · Shared · Section 3"
              actions={<Button size="sm">Take over</Button>}
            />
          </LiveList>
        </LivePanelSection>
      </LivePanel>
    </TooltipProvider>
  );
}

describe("LivePanel", () => {
  it("is a ghost trigger named from props that asks to open", () => {
    const onOpenChange = vi.fn();
    render(<Panel onOpenChange={onOpenChange} />);
    const trigger = screen.getByRole("button", { name: "Live activity: 1 claim · 2 agents" });
    expect(trigger).toHaveTextContent("1 claim · 2 agents");
    fireEvent.click(trigger);
    expect(onOpenChange).toHaveBeenCalledWith(true, expect.anything());
  });

  it("shows its sections and rows, every word from props", async () => {
    render(<Panel open />);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Live activity")).toBeInTheDocument();
    const list = within(dialog).getByRole("list", { name: "Claims" });
    const row = within(list).getByRole("listitem");
    expect(row).toHaveAttribute("data-live-claim", "clm_1");
    expect(within(row).getByText("Rewrite the FAQ")).toBeInTheDocument();
    expect(within(row).getByText("Claude · Shared · Section 3")).toBeInTheDocument();
    expect(within(row).getByRole("img", { name: CLAUDE.label })).toHaveAttribute(
      "data-presence-kind",
      "agent",
    );
    expect(within(row).getByRole("button", { name: "Take over" })).toBeInTheDocument();
  });
});

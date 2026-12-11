import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { type PresenceMember, PresenceStack, TooltipProvider } from "../src/index.ts";

const ADA: PresenceMember = {
  id: "user_ada0001",
  kind: "person",
  initials: "AL",
  color: "#2563eb",
  label: "Ada Lovelace · Editing",
};
const GRACE: PresenceMember = {
  id: "user_grace01",
  kind: "person",
  initials: "GH",
  color: "#16a34a",
  label: "Grace Hopper · Idle",
  state: "idle",
};
const CLAUDE: PresenceMember = {
  id: "agent_claude1",
  kind: "agent",
  color: "#7c3aed",
  label: "Claude for Ada Lovelace · Auto · Editing",
};
const STALLED: PresenceMember = {
  id: "agent_stall01",
  kind: "agent",
  color: "#d97706",
  label: "Nightly for Grace Hopper · Edits · Stalled",
  state: "stalled",
};

afterEach(cleanup);

const more = (hidden: readonly PresenceMember[]) => ({
  text: `+${hidden.length}`,
  label: `${hidden.length} more: ${hidden.map((m) => m.label).join(", ")}`,
});

function show(
  members: readonly PresenceMember[],
  max?: number,
  onSelect?: (member: PresenceMember) => void,
) {
  return render(
    <TooltipProvider>
      <PresenceStack
        members={members}
        label="Also here"
        more={more}
        max={max}
        {...(onSelect ? { onSelect } : {})}
      />
    </TooltipProvider>,
  );
}

describe("PresenceStack", () => {
  it("names the list and every chip from props", () => {
    show([ADA, CLAUDE]);
    const list = screen.getByRole("list", { name: "Also here" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByRole("img", { name: "Ada Lovelace · Editing" })).toHaveTextContent("AL");
    // The agent's chip says whom it acts for and its mode, and has no initials.
    const agent = screen.getByRole("img", { name: "Claude for Ada Lovelace · Auto · Editing" });
    expect(agent).toHaveAttribute("data-presence-kind", "agent");
    expect(agent).toHaveTextContent("");
    expect(agent.querySelector("svg")).not.toBeNull();
  });

  it("draws people round and agents square, in their own colours", () => {
    show([ADA, CLAUDE]);
    const person = screen.getByRole("img", { name: ADA.label });
    const agent = screen.getByRole("img", { name: CLAUDE.label });
    expect(person.className).toContain("rounded-full");
    expect(agent.className).toContain("rounded-md");
    expect(person.style.borderColor).not.toBe("");
    expect(agent.style.color).not.toBe("");
  });

  it("dims idle and stalled entries, stalled the most", () => {
    show([ADA, GRACE, STALLED]);
    expect(screen.getByRole("img", { name: ADA.label })).toHaveAttribute(
      "data-presence-state",
      "active",
    );
    const idle = screen.getByRole("img", { name: GRACE.label });
    expect(idle).toHaveAttribute("data-presence-state", "idle");
    expect(idle.className).toContain("opacity-70");
    const stalled = screen.getByRole("img", { name: STALLED.label });
    expect(stalled).toHaveAttribute("data-presence-state", "stalled");
    expect(stalled.className).toContain("opacity-40");
    expect(stalled.className).toContain("border-dashed");
  });

  it("folds the rest into a +n chip that names them", () => {
    show([ADA, GRACE, CLAUDE, STALLED], 3);
    const list = screen.getByRole("list", { name: "Also here" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    const overflow = screen.getByRole("img", { name: `2 more: ${CLAUDE.label}, ${STALLED.label}` });
    expect(overflow).toHaveTextContent("+2");
    expect(overflow).toHaveAttribute("data-presence-more", "2");
    expect(screen.queryByRole("img", { name: CLAUDE.label })).toBeNull();
  });

  it("shows everyone when they fit, and nothing when nobody is there", () => {
    show([ADA, GRACE, CLAUDE, STALLED]);
    expect(screen.getAllByRole("img")).toHaveLength(4);
    expect(document.querySelector("[data-presence-more]")).toBeNull();
    const { container } = render(<PresenceStack members={[]} label="Also here" more={more} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("draws no control without onSelect", () => {
    show([ADA, CLAUDE, GRACE, STALLED], 3);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(document.querySelectorAll("button")).toHaveLength(0);
  });

  it("makes each chip a named, focusable button with onSelect, the +n chip excepted", () => {
    const picked: string[] = [];
    show([ADA, CLAUDE, GRACE, STALLED], 3, (m) => picked.push(m.id));
    const person = screen.getByRole("button", { name: ADA.label });
    const agent = screen.getByRole("button", { name: CLAUDE.label });
    // A native `<button type="button">`: the browser gives it the tab stop and Enter and Space
    // (happy-dom does not synthesize that activation, so the test pins the element instead).
    for (const chip of [person, agent]) {
      expect(chip.tagName).toBe("BUTTON");
      expect(chip).toHaveAttribute("type", "button");
      expect(chip).not.toBeDisabled();
      chip.focus();
      expect(chip).toHaveFocus();
    }
    // Same look and data as the picture chip.
    expect(person).toHaveTextContent("AL");
    expect(person.className).toContain("rounded-full");
    expect(agent.className).toContain("rounded-md");
    expect(agent).toHaveAttribute("data-presence-kind", "agent");
    expect(person.style.borderColor).not.toBe("");
    // The "+n" chip is still a picture with its own name.
    expect(screen.getAllByRole("button")).toHaveLength(2);
    expect(
      screen.getByRole("img", { name: `2 more: ${GRACE.label}, ${STALLED.label}` }),
    ).toBeTruthy();
    fireEvent.click(agent);
    fireEvent.click(person);
    expect(picked).toEqual([CLAUDE.id, ADA.id]);
  });

  it("makes only the selectable members' chips buttons", () => {
    const picked: string[] = [];
    render(
      <TooltipProvider>
        <PresenceStack
          members={[ADA, CLAUDE]}
          label="Also here"
          more={more}
          onSelect={(m) => picked.push(m.id)}
          selectable={(m) => m.kind === "agent"}
        />
      </TooltipProvider>,
    );
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.getByRole("img", { name: ADA.label })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: CLAUDE.label }));
    expect(picked).toEqual([CLAUDE.id]);
  });
});

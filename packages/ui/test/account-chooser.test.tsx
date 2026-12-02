import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AccountChooser, type AccountChooserLabels, TooltipProvider } from "../src/index.ts";

const labels: AccountChooserLabels = {
  list: "Remembered accounts",
  choose: (a) => (a.name ? `Continue as ${a.name} (${a.email})` : `Continue as ${a.email}`),
  forget: (a) => `Forget ${a.email} on this device`,
};

const ACCOUNTS = [
  { email: "ada@example.test", name: "Ada Lovelace", initials: "AL" },
  { email: "nameless@example.test", name: "", initials: "N" },
];

describe("AccountChooser", () => {
  it("names the list, its rows and the Forget buttons from labels", () => {
    const onChoose = vi.fn();
    const onForget = vi.fn();
    render(
      <TooltipProvider>
        <AccountChooser
          accounts={ACCOUNTS}
          onChoose={onChoose}
          onForget={onForget}
          labels={labels}
        />
      </TooltipProvider>,
    );
    const list = screen.getByRole("list", { name: "Remembered accounts" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).getByText("Ada Lovelace")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Continue as nameless@example.test" }));
    expect(onChoose).toHaveBeenCalledWith(ACCOUNTS[1]);
    fireEvent.click(screen.getByRole("button", { name: "Forget ada@example.test on this device" }));
    expect(onForget).toHaveBeenCalledWith(ACCOUNTS[0]);
    expect(onChoose).toHaveBeenCalledTimes(1);
  });
});

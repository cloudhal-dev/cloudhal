/**
 * #252: every confirmation shares one frame, `LayerDialog`. `ApprovalDialog` (publish, rollback,
 * releases) and `DeleteResource` (type the name to confirm) keep their props.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApprovalDialog, DeleteResource, type DeleteResourceLabels } from "../src/index.ts";

afterEach(cleanup);

/** The dialog's popup (LayerDialog renders it in a portal). */
const popup = () => {
  const el = document.querySelector<HTMLElement>('[role="dialog"],[role="alertdialog"]');
  if (!el) throw new Error("no dialog");
  return el;
};

describe("ApprovalDialog on LayerDialog", () => {
  const base = {
    open: true,
    title: "Publish Desk",
    confirmLabel: "Publish",
    cancelLabel: "Cancel",
    closeLabel: "Close",
  };

  it("is a 576 px LayerDialog by default, 448 px with size sm, and renders its children", () => {
    const { rerender } = render(
      <ApprovalDialog {...base} onOpenChange={() => {}} onConfirm={() => {}}>
        <p>3 pages change</p>
      </ApprovalDialog>,
    );
    expect(popup().className).toContain("sm:max-w-xl");
    expect(screen.getByText("3 pages change")).toBeInTheDocument();
    rerender(
      <ApprovalDialog {...base} size="sm" onOpenChange={() => {}} onConfirm={() => {}}>
        <p>3 pages change</p>
      </ApprovalDialog>,
    );
    expect(popup().className).toContain("sm:max-w-md");
  });

  it("confirms with the primary (data-testid approve) and cancels with the dismiss action", () => {
    const onConfirm = vi.fn();
    const onOpenChange = vi.fn();
    render(<ApprovalDialog {...base} onOpenChange={onOpenChange} onConfirm={onConfirm} />);
    fireEvent.click(screen.getByTestId("approve"));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false, expect.anything());
  });

  it("while busy: the primary loads, and Escape and Cancel do not close it", () => {
    const onOpenChange = vi.fn();
    render(<ApprovalDialog {...base} busy onOpenChange={onOpenChange} onConfirm={() => {}} />);
    fireEvent.keyDown(popup(), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByTestId("approve")).toBeDisabled();
  });

  it("confirmDisabled keeps the primary disabled", () => {
    const onConfirm = vi.fn();
    render(
      <ApprovalDialog {...base} confirmDisabled onOpenChange={() => {}} onConfirm={onConfirm} />,
    );
    expect(screen.getByTestId("approve")).toBeDisabled();
    fireEvent.click(screen.getByTestId("approve"));
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("with formId the primary submits that form once, and does not call onConfirm itself", () => {
    const onConfirm = vi.fn();
    const onSubmit = vi.fn((e: { preventDefault(): void }) => e.preventDefault());
    render(
      <ApprovalDialog {...base} formId="approve-form" onOpenChange={() => {}} onConfirm={onConfirm}>
        <form id="approve-form" onSubmit={onSubmit}>
          <input aria-label="Reason" />
        </form>
      </ApprovalDialog>,
    );
    const primary = screen.getByTestId("approve");
    expect(primary).toHaveAttribute("type", "submit");
    expect(primary).toHaveAttribute("form", "approve-form");
    fireEvent.submit(
      screen.getByRole("textbox", { name: "Reason" }).closest("form") as HTMLFormElement,
    );
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("a destructive approval is an alert dialog with the destructive action", () => {
    render(<ApprovalDialog {...base} destructive onOpenChange={() => {}} onConfirm={() => {}} />);
    expect(popup().getAttribute("role")).toBe("alertdialog");
  });
});

describe("DeleteResource on LayerDialog.Alert", () => {
  const labels: DeleteResourceLabels = {
    title: "Delete {name}",
    warning: "This permanently deletes {name}.",
    typeToConfirm: "Type {name} to confirm:",
    copy: "Copy {name}",
    confirmInput: "Type {name} to confirm deletion",
    close: "Close",
    cancel: "Cancel",
    delete: "Delete page",
  };
  const props = { open: true, labels, resourceName: "Ferry Times" };
  const input = () => screen.getByRole("textbox", { name: "Type Ferry Times to confirm deletion" });
  const del = () => screen.getByRole("button", { name: "Delete page" });

  it("is an alert dialog as wide as LayerDialog base, with LayerDialog's own dismissal only", () => {
    const { rerender } = render(
      <DeleteResource {...props} onOpenChange={() => {}} onDelete={() => {}} />,
    );
    expect(popup().getAttribute("role")).toBe("alertdialog");
    expect(popup().className).toContain("sm:max-w-xl");
    expect(screen.getByText("Delete Ferry Times")).toBeInTheDocument();
    // No hand-made × of the block's own: one Cancel (LayerDialog's dismiss action), at most
    // LayerDialog's own close.
    expect(screen.getAllByRole("button", { name: "Cancel" })).toHaveLength(1);
    expect(screen.queryAllByRole("button", { name: "Close" }).length).toBeLessThanOrEqual(1);
    rerender(<DeleteResource {...props} size="sm" onOpenChange={() => {}} onDelete={() => {}} />);
    expect(popup().className).toContain("sm:max-w-md");
  });

  it("deletes only once the typed name matches, case-sensitively by default", () => {
    const onDelete = vi.fn();
    render(<DeleteResource {...props} onOpenChange={() => {}} onDelete={onDelete} />);
    expect(del()).toBeDisabled();
    fireEvent.change(input(), { target: { value: "ferry times" } });
    expect(del()).toBeDisabled();
    fireEvent.change(input(), { target: { value: "Ferry Times" } });
    expect(del()).toBeEnabled();
    fireEvent.click(del());
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it("accepts any case with caseSensitive false", () => {
    render(
      <DeleteResource
        {...props}
        caseSensitive={false}
        onOpenChange={() => {}}
        onDelete={() => {}}
      />,
    );
    fireEvent.change(input(), { target: { value: "FERRY TIMES" } });
    expect(del()).toBeEnabled();
  });

  it("deleteDisabled keeps the action off even when the name matches", () => {
    render(
      <DeleteResource {...props} deleteDisabled onOpenChange={() => {}} onDelete={() => {}} />,
    );
    fireEvent.change(input(), { target: { value: "Ferry Times" } });
    expect(del()).toBeDisabled();
  });

  it("while deleting: loading, and Escape and Cancel do not close it", () => {
    const onOpenChange = vi.fn();
    render(
      <DeleteResource {...props} isDeleting onOpenChange={onOpenChange} onDelete={() => {}} />,
    );
    // While loading, the action's accessible name includes the spinner's: find it by its words.
    expect(screen.getByText("Delete page").closest("button")).toBeDisabled();
    fireEvent.keyDown(popup(), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("shows a failure as an error banner in the body", () => {
    render(
      <DeleteResource
        {...props}
        errorMessage="The page is still linked"
        onOpenChange={() => {}}
        onDelete={() => {}}
      />,
    );
    expect(screen.getByText("The page is still linked")).toBeInTheDocument();
  });
});

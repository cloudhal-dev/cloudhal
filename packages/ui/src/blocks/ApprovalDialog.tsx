import {
  type KumoLayerDialogSize,
  type KumoLayerDialogVerticalAlign,
  LayerDialog,
} from "@cloudflare/kumo";
import type { ReactNode } from "react";

export interface ApprovalDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode | undefined;
  /** The confirm button's words (from the screen's catalog). */
  confirmLabel: string;
  /** The cancel button's words. */
  cancelLabel: string;
  /** The close button's accessible name; without it, `KumoLocaleProvider`'s (Studio's language). */
  closeLabel?: string | undefined;
  /** A destructive confirmation: the red action and alert-dialog semantics (`LayerDialog.Alert`). */
  destructive?: boolean | undefined;
  /** The action runs: the primary shows loading, and Escape, the backdrop and Cancel do nothing. */
  busy?: boolean | undefined;
  /** Keeps the primary disabled, e.g. until a form in the dialog is valid. */
  confirmDisabled?: boolean | undefined;
  /**
   * A form in `children` to submit: the primary becomes its submit button (`form={formId}`), so
   * Enter in a field and the button submit it once, through the form's own `onSubmit`, and the
   * button does not call `onConfirm`.
   */
  formId?: string | undefined;
  /** Desktop width (`base`, 576 px, by default; `sm` 448 px); a bottom drawer on phones. */
  size?: KumoLayerDialogSize | undefined;
  verticalAlign?: KumoLayerDialogVerticalAlign | undefined;
  onConfirm: () => void | Promise<void>;
  children?: ReactNode | undefined;
}

/**
 * The human-approval step for publish, rollback and releases. Agents hit the same gate through the
 * MCP server's elicitation flow (ADR-0004); this is the Studio face of it. One frame with every
 * other confirmation (DESIGN.md §2d, #252): `LayerDialog`, its title and actions pinned while only
 * the body scrolls. Always rendered (Kumo rule `dialog-rendering`); visibility is controlled by
 * `open`.
 */
export function ApprovalDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel,
  closeLabel,
  destructive,
  busy,
  confirmDisabled,
  formId,
  size = "base",
  verticalAlign,
  onConfirm,
  children,
}: ApprovalDialogProps) {
  const Root = destructive ? LayerDialog.Alert : LayerDialog.Root;
  const action = formId
    ? { type: "submit" as const, form: formId }
    : { onClick: () => void onConfirm() };
  return (
    <Root open={open} onOpenChange={onOpenChange} dismissDisabled={Boolean(busy)}>
      <LayerDialog.Content
        size={size}
        {...(verticalAlign ? { verticalAlign } : {})}
        {...(closeLabel ? { closeLabel } : {})}
      >
        <LayerDialog.Title>{title}</LayerDialog.Title>
        {description ? <LayerDialog.Description>{description}</LayerDialog.Description> : null}
        {/* Kumo requires exactly one Body; it is the one scroll region, so children get none. */}
        <LayerDialog.Body>
          {children ? <div className="grid gap-4">{children}</div> : null}
        </LayerDialog.Body>
        <LayerDialog.Actions dismissLabel={cancelLabel}>
          <LayerDialog.Action
            variant={destructive ? "destructive" : "primary"}
            loading={Boolean(busy)}
            disabled={Boolean(confirmDisabled)}
            data-testid="approve"
            {...action}
          >
            {confirmLabel}
          </LayerDialog.Action>
        </LayerDialog.Actions>
      </LayerDialog.Content>
    </Root>
  );
}

/**
 * The words of `@cloudhal/ui/editor`'s markdown editor (DESIGN.md §2y), from the `bodyEditor`
 * namespace: blocks take every word as a label.
 */
import type { MarkdownEditorLabels } from "@cloudhal/ui/editor";
import { useMemo } from "react";
import { useT } from "../i18n/index.tsx";

export function useBodyEditorLabels(): MarkdownEditorLabels {
  const t = useT("bodyEditor");
  return useMemo<MarkdownEditorLabels>(
    () => ({
      rich: t("bodyEditor.rich"),
      markdown: t("bodyEditor.markdown"),
      toolbar: t("bodyEditor.toolbar"),
      bold: t("bodyEditor.bold"),
      italic: t("bodyEditor.italic"),
      strike: t("bodyEditor.strike"),
      code: t("bodyEditor.code"),
      heading2: t("bodyEditor.heading2"),
      heading3: t("bodyEditor.heading3"),
      bulletList: t("bodyEditor.bulletList"),
      orderedList: t("bodyEditor.orderedList"),
      taskList: t("bodyEditor.taskList"),
      quote: t("bodyEditor.quote"),
      codeBlock: t("bodyEditor.codeBlock"),
      table: t("bodyEditor.table"),
      rule: t("bodyEditor.rule"),
      link: t("bodyEditor.link"),
      undo: t("bodyEditor.undo"),
      redo: t("bodyEditor.redo"),
      linkTitle: t("bodyEditor.linkTitle"),
      linkUrl: t("bodyEditor.linkUrl"),
      linkApply: t("bodyEditor.linkApply"),
      linkRemove: t("bodyEditor.linkRemove"),
      linkInvalid: t("bodyEditor.linkInvalid"),
      image: t("bodyEditor.image"),
      paragraph: t("bodyEditor.paragraph"),
      insertMenu: t("bodyEditor.insertMenu"),
      noMatches: t("bodyEditor.noMatches"),
      selectionToolbar: t("bodyEditor.selectionToolbar"),
      sourceBadge: t("bodyEditor.sourceBadge"),
      sourceHint: t("bodyEditor.sourceHint"),
      editSource: t("bodyEditor.editSource"),
      outline: t("bodyEditor.outline"),
      outlineEmpty: t("bodyEditor.outlineEmpty"),
      outlineSkipped: t("bodyEditor.outlineSkipped"),
      outlineExtraH1: t("bodyEditor.outlineExtraH1"),
      askAi: t("bodyEditor.ai.ask"),
      surfacePreview: t("bodyEditor.surfacePreview"),
      showCode: t("bodyEditor.showCode"),
      hideCode: t("bodyEditor.hideCode"),
      focus: t("bodyEditor.focus"),
      focusExit: t("bodyEditor.focusExit"),
      spotlight: t("bodyEditor.spotlight"),
      focusShortcut: t("bodyEditor.focusShortcut", {
        keys: /Mac|iP(hone|ad)/.test(globalThis.navigator?.platform ?? "")
          ? "⌘⇧\\"
          : "Ctrl+Shift+\\",
      }),
    }),
    [t],
  );
}

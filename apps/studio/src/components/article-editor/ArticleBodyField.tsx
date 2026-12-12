/**
 * What the article editor's Body card holds: pending body proposals, then the markdown editor (or,
 * for a body in another format, its plain text). On a live body (RFC-0058 phase D5, `useArticleBody`) the
 * editor edits through the room, and a checkpoint the store refused shows as a banner over it
 * until a later one is stored. Follow (phase E2) watches the editor here and hands it `reveal`;
 * "changed since your last visit" (phase E5, `useArticleChanges`) hands it the changed blocks'
 * marks and "Next change"'s reveal, and the address's `?block=` (E8, `useBlockParam`) a third: the
 * one asked last.
 */
import type { ContentEntry } from "@cloudhal/core-contracts";
import { Banner, InputArea } from "@cloudhal/ui";
import { Warning } from "@phosphor-icons/react";
import { useT } from "../../i18n/index.tsx";
import { BodyEditor } from "../BodyEditor.tsx";
import { BodyProposals } from "../BodyProposals.tsx";
import type { ArticleBody } from "./useArticleBody.ts";
import { type ArticleChanges, useLatestReveal } from "./useArticleChanges.ts";
import { useBlockParam } from "./useBlockParam.ts";

export function ArticleBodyField({
  siteId,
  entry,
  host,
  defaultLocale,
  dirty,
  saving,
  readOnly,
  live,
  changes,
  onChange,
  onSave,
  onDecided,
}: {
  siteId: string;
  entry: ContentEntry;
  host: string | undefined;
  defaultLocale: string;
  /** The editor has changes a REST save would carry. */
  dirty: boolean;
  saving: boolean;
  readOnly: boolean;
  live: ArticleBody;
  /** Changed since the person's last visit (phase E5). */
  changes?: Pick<ArticleChanges, "marks" | "reveal">;
  onChange: (body: ContentEntry["body"]) => void;
  /** Focus mode's Save. */
  onSave: () => void;
  /** A body proposal was accepted or declined. */
  onDecided: () => void;
}) {
  const t = useT();
  const tp = useT("presence");
  const { body } = entry;
  const asked = useBlockParam(body.format === "markdown" ? body.blocks : undefined);
  const reveal = useLatestReveal(live.reveal, changes?.reveal, asked);
  return (
    <div className="contents" data-live-field="body" ref={live.followRef}>
      {live.saveRefused && (
        <Banner
          variant="alert"
          icon={<Warning weight="fill" />}
          title={tp("presence.body.saveRefusedTitle")}
          description={tp("presence.body.saveRefused")}
          data-testid="live-body-save-refused"
        />
      )}
      {body.format === "markdown" && (
        <BodyProposals
          siteId={siteId}
          nodeId={entry.id}
          dirty={dirty}
          readOnly={readOnly}
          onDecided={onDecided}
        />
      )}
      {body.format === "markdown" ? (
        <BodyEditor
          siteId={siteId}
          defaultLocale={defaultLocale}
          host={host}
          nodeId={entry.id}
          pageLocale={entry.locale}
          value={body.value}
          onChange={(v) => onChange({ ...body, value: v })}
          readOnly={readOnly}
          focusSave={{ dirty, saving, disabled: readOnly, onSave }}
          live={live.host}
          carets={live.carets}
          reveal={reveal}
          changed={changes?.marks}
        />
      ) : (
        <InputArea
          aria-label={t("editor.body")}
          value={body.value}
          onValueChange={(v) => onChange({ ...body, value: v })}
          autoResize
          minRows={12}
          maxRows={32}
          className="w-full font-mono"
        />
      )}
    </div>
  );
}

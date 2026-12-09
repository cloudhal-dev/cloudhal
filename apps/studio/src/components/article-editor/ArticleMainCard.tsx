/**
 * The article editor's first card: title, slug, address and summary. The title and summary are
 * live fields (RFC-0058 §4): inside the editor's `LiveFields` they show who else is in them and a
 * change someone made meanwhile; the slug saves over REST.
 */
import type { ContentEntry, Site } from "@cloudhal/core-contracts";
import { collectionPermalink, permalinkPrefix } from "@cloudhal/core-ts/permalinks";
import { Field, Input, InputArea, InputGroup, SectionCard } from "@cloudhal/ui";
import type { Dispatch, SetStateAction } from "react";
import { useT } from "../../i18n/index.tsx";
import { SEO_LIMITS } from "../../lib/seo.ts";
import { setOptional } from "../../lib/util.ts";
import { slugify } from "../../lib/workflow.ts";
import { EntryAddress } from "../LiveAddress.tsx";
import { LiveField } from "../live/LiveField.tsx";
import { CountedHint } from "../Seo.tsx";

export function ArticleMainCard({
  siteId,
  site,
  draft,
  setDraft,
}: {
  siteId: string;
  site: Site | undefined;
  draft: ContentEntry;
  setDraft: Dispatch<SetStateAction<ContentEntry | undefined>>;
}) {
  const t = useT();
  return (
    <SectionCard title={t("editor.article")}>
      <LiveField field="title">
        <Input
          label={t("editor.title")}
          value={draft.title}
          onValueChange={(v) =>
            setDraft(
              (d) =>
                d && {
                  ...d,
                  title: v,
                  slug: d.slug.startsWith("untitled") ? slugify(v) : d.slug,
                },
            )
          }
          className="w-full"
        />
      </LiveField>
      <Field
        label={t("editor.slug")}
        description={draft.publishedAt ? t("articleTerms.slugRedirect") : t("editor.slugHint")}
      >
        <InputGroup className="w-full">
          <InputGroup.Addon>
            {permalinkPrefix(collectionPermalink(site, draft.collection))}/
          </InputGroup.Addon>
          <InputGroup.Input
            aria-label={t("editor.slug")}
            data-live-field="slug"
            value={draft.slug}
            onChange={(e) => {
              const slug = slugify((e.target as HTMLInputElement).value);
              setDraft((d) => d && { ...d, slug });
            }}
          />
        </InputGroup>
      </Field>
      <EntryAddress siteId={siteId} entry={draft} />
      <LiveField field="summary">
        <InputArea
          label={t("editor.summary")}
          value={draft.summary ?? ""}
          onValueChange={(v) => setDraft((d) => d && setOptional(d, "summary", v))}
          description={
            <CountedHint
              hint={t("editor.summaryHint")}
              count={draft.summary?.trim().length ?? 0}
              recommended={SEO_LIMITS.descriptionRecommended}
            />
          }
          required={false}
          autoResize
          minRows={2}
          maxRows={6}
          className="w-full"
        />
      </LiveField>
    </SectionCard>
  );
}

/** The fields of one page section, by kind (surfaces, blocks, hero, rich text, image, content list). */
import type { Section } from "@cloudhal/core-contracts";
import type { BlockType } from "@cloudhal/core-ts/blocks";
import { Grid, Input, InputArea, Select } from "@cloudhal/ui";
import type { ChangedBlocks, RevealRequest } from "@cloudhal/ui/editor";
import { lazy, type ReactNode, Suspense } from "react";
import { useT } from "../../i18n/index.tsx";
import { validateImageRef } from "../../lib/seo.ts";
import { setOptional } from "../../lib/util.ts";
import { ComponentSectionForm } from "../BlockSection.tsx";
import { BodyEditor } from "../BodyEditor.tsx";
import { ImageRefField } from "../MediaPicker.tsx";
import { SurfaceSectionEditor } from "../SurfaceSectionEditor.tsx";
import { FIELD_ROW } from "./sections.ts";

// RFC-0042 §4: conditions and order by the listed collection's listing fields (lazy).
const ContentListQuery = lazy(() =>
  import("../listings/ContentListQuery.tsx").then((m) => ({ default: m.ContentListQuery })),
);

/** Where a section's image comes from: the site (media library, primary domain). */
export interface MediaContext {
  siteId: string;
  defaultLocale: string;
  host: string | undefined;
  /** The page (in-editor AI's context, RFC-0016) and its language. */
  nodeId: string;
  locale: string;
}

export function SectionForm({
  section,
  onChange,
  media,
  blocks,
  readOnly,
  queryIssues = [],
  marks,
  reveal,
  changed,
}: {
  section: Section;
  onChange: (s: Section) => void;
  media: MediaContext;
  /** The deployment's block types (RFC-0015), for component sections. */
  blocks: readonly BlockType[];
  /** The fieldset turns off native fields; the rich body editor needs telling. */
  readOnly: boolean;
  /** A content list's `invalid_query` issues from the last save (RFC-0042). */
  queryIssues?: readonly { path: string; message: string }[];
  /** A surface component's page-proposal marks (RFC-0058 C6b), shown on its outline row. */
  marks?: ((componentId: string) => ReactNode) | undefined;
  /** Follow (RFC-0058 phase E3): a block to reveal in a rich-text section's editor. */
  reveal?: RevealRequest | undefined;
  /** Changed since the person's last visit (phase E6): a rich-text section's blocks to mark. */
  changed?: ChangedBlocks | undefined;
}) {
  const t = useT();
  switch (section.kind) {
    // RFC-0020 surfaces: an outline with editable texts; layout changes go to Build chat.
    case "surface":
      return (
        <SurfaceSectionEditor
          section={section}
          onChange={onChange}
          readOnly={readOnly}
          blocks={blocks}
          marks={marks}
          buildHref={(componentId) =>
            `/sites/${media.siteId}/pages/${media.nodeId}/build?section=${encodeURIComponent(section.id)}${componentId ? `&component=${encodeURIComponent(componentId)}` : ""}`
          }
        />
      );
    case "component":
      return (
        <ComponentSectionForm
          section={section}
          onChange={onChange}
          types={blocks}
          readOnly={readOnly}
        />
      );
    case "hero":
      return (
        <>
          <Input
            label={t("editor.heading")}
            value={section.heading}
            onValueChange={(v) => onChange({ ...section, heading: v })}
            className="w-full"
          />
          <Input
            label={t("editor.subheading")}
            value={section.subheading ?? ""}
            onValueChange={(v) => onChange(setOptional(section, "subheading", v))}
            required={false}
            className="w-full"
          />
          {/* The hero's picture is optional (RFC-0004 §2.2 slot `HeroSection.image`). */}
          <ImageRefField
            siteId={media.siteId}
            defaultLocale={media.defaultLocale}
            image={section.image}
            savedSrc={undefined}
            host={media.host}
            errors={validateImageRef(section.image)}
            showErrors={false}
            onChange={(image) => onChange(setOptional(section, "image", image))}
            testId={`hero-${section.id}`}
            labels={{ empty: t("editor.heroNoImage") }}
          />
        </>
      );
    case "richText":
      return section.format === "markdown" ? (
        <BodyEditor
          siteId={media.siteId}
          defaultLocale={media.defaultLocale}
          host={media.host}
          nodeId={media.nodeId}
          pageLocale={media.locale}
          value={section.body}
          onChange={(v) => onChange({ ...section, body: v })}
          size="sm"
          readOnly={readOnly}
          reveal={reveal}
          changed={changed}
        />
      ) : (
        <InputArea
          label={t("editor.body")}
          value={section.body}
          onValueChange={(v) => onChange({ ...section, body: v })}
          autoResize
          minRows={6}
          maxRows={24}
          className="w-full font-mono"
        />
      );
    case "image":
      return (
        <>
          <ImageRefField
            siteId={media.siteId}
            defaultLocale={media.defaultLocale}
            image={section.image}
            savedSrc={undefined}
            host={media.host}
            errors={validateImageRef(section.image)}
            showErrors={false}
            // The section needs an image: clearing the fields keeps an empty address to fill in.
            onChange={(image) => onChange({ ...section, image: image ?? { src: "", alt: "" } })}
            testId={`image-${section.id}`}
          />
          <Input
            label={t("editor.caption")}
            value={section.caption ?? ""}
            onValueChange={(v) => onChange(setOptional(section, "caption", v))}
            required={false}
            className="w-full"
          />
        </>
      );
    case "contentList":
      return (
        <>
          <ContentListFields section={section} onChange={onChange} />
          <Suspense fallback={null}>
            <ContentListQuery
              siteId={media.siteId}
              section={section}
              onChange={onChange}
              issues={queryIssues}
            />
          </Suspense>
        </>
      );
  }
}

/** A content list: which collection, how many entries, in which order. */
function ContentListFields({
  section,
  onChange,
}: {
  section: Extract<Section, { kind: "contentList" }>;
  onChange: (s: Section) => void;
}) {
  const t = useT();
  return (
    <Grid variant="3up" gap="none" className={FIELD_ROW}>
      <Input
        label={t("editor.collection")}
        value={section.collection}
        onValueChange={(v) => onChange({ ...section, collection: v })}
        className="w-full"
      />
      <Input
        label={t("editor.limit")}
        type="number"
        min={1}
        max={100}
        value={String(section.limit)}
        onValueChange={(v) =>
          onChange({ ...section, limit: Math.max(1, Math.min(100, Number(v) || 1)) })
        }
        className="w-full"
      />
      <Select
        label={t("editor.sort")}
        value={section.sort}
        onValueChange={(v) => onChange({ ...section, sort: v as typeof section.sort })}
        items={{
          newest: t("editor.sortNewest"),
          oldest: t("editor.sortOldest"),
          title: t("editor.sortTitle"),
        }}
        className="w-full"
      />
    </Grid>
  );
}

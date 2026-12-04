/**
 * Component sections as HTML (RFC-0015 §5): the built-ins' markup (`block-html.ts`, shared with
 * body directives) used by `Block.astro` (unless the theme maps the type to its own component)
 * and by `preview.ts`, so agents' previews match the site. Props are validated before render.
 */
import type { ComponentSection } from "@cloudhal/core-contracts";
import { type BlockRegistry, type BlockType, createBlockRegistry } from "@cloudhal/core-ts/blocks";
import { componentSectionDrop, type Dropped, migrateSurface } from "@cloudhal/core-ts/surfaces";
import {
  builtInBlockHtml,
  escapeBlockHtml,
  isBuiltInBlock,
  missingBlockHtml,
} from "./block-html.ts";
import { dropHtml, dropWhere } from "./drops.ts";
import { type MediaContext, renderMarkdown } from "./markdown.ts";

export { isBuiltInBlock };

const builtIns = createBlockRegistry();

/**
 * A component section that does not draw (RFC-0051 §4): its type is unknown or its props do not
 * fit, after migration. `undefined` when it draws.
 */
export function sectionDrop(
  section: ComponentSection,
  registry: BlockRegistry,
  media?: MediaContext,
): Dropped | undefined {
  return componentSectionDrop(section, registry, dropWhere(media, `sections/${section.id}`));
}

/**
 * A component section's markup, migrated first (RFC-0051 §5). Invalid props, or a type no one
 * renders, are a drop (RFC-0051 §4): a labelled placeholder in previews, a reason-only marker on
 * the site. With `preview`, a theme's own type is labelled as the theme's (RFC-0015 §6).
 */
export function renderComponentSection(
  stored: ComponentSection,
  options: { media?: MediaContext; registry?: BlockRegistry; preview?: boolean } = {},
): string {
  const section = migrateSurface(stored).section;
  const registry = options.registry ?? options.media?.blocks ?? builtIns;
  const attrs = `data-section-id="${escapeBlockHtml(section.id)}" data-kind="component" data-block-type="${escapeBlockHtml(section.type)}"`;
  const preview = options.preview ?? options.media?.preview === true;
  const dropped = sectionDrop(section, registry, options.media);
  if (dropped) {
    const html = dropHtml(dropped, options.media, preview);
    return preview ? `<section class="ch-block" ${attrs}>${html}</section>` : html;
  }
  const html = isBuiltInBlock(section.type)
    ? builtInBlockHtml(section.type, section.props, {
        markdown: (source) => renderMarkdown(source, options.media),
      })
    : "";
  if (html) return `<section class="ch-block" ${attrs}>${html}</section>`;
  if (!options.preview) return "";
  return missingBlockHtml("section", attrs, section.type, "shown by the theme on the site");
}

const registries = new WeakMap<readonly BlockType[], BlockRegistry>();

/**
 * The registry for a theme's block types (`src/blocks.ts`): the built-ins and the theme's, built
 * once per list. Invalid types throw here, as at deploy; a type named like a built-in loses to it
 * and is logged once per list (`cloudhal.block_name_conflict`, RFC-0051 §2).
 */
export function themeRegistry(types: readonly BlockType[] | undefined): BlockRegistry {
  if (!types?.length) return builtIns;
  let registry = registries.get(types);
  if (!registry) {
    registry = createBlockRegistry(types);
    registries.set(types, registry);
  }
  return registry;
}

/**
 * RFC-0051 §2: the theme's components (`blocks` in theme.ts) without those for its own block types
 * that a built-in shadows, so the built-in is drawn. A component for a built-in the theme does not
 * declare as its own type restyles it, as before.
 */
export function themeComponents<T>(
  components: Record<string, T>,
  types: readonly BlockType[] | undefined,
): Record<string, T> {
  const shadowed = (types ?? []).filter((t) => isBuiltInBlock(t.name) && t.name in components);
  if (shadowed.length === 0) return components;
  const out = { ...components };
  for (const t of shadowed) delete out[t.name];
  return out;
}

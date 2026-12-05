/**
 * MCP `get_catalog` (RFC-0020 §2): the components a page surface may use, as instructions. RFC-0054
 * §3: `detail` picks the prompt tier (`index`, `core`, `full`; `full` when left out, until the Build
 * eval clears the switch), and `components` and `topics` add on-demand chunks. Names are matched
 * against the catalog and the topic list only; nothing an agent writes becomes a path or a pattern.
 */
import {
  catalogPromptFor,
  catalogTiers,
  PROMPT_TOPICS,
  type PromptDetail,
  TOPIC_IDS,
  type TopicId,
} from "@cloudhal/core-ts/surfaces";
import { id, obj, requireSite, type ToolDefinition } from "./common.ts";
import { siteCatalog } from "./content-shared.ts";

const names = { type: "array", items: { type: "string" } } as const;

export const getCatalogTool: ToolDefinition = {
  name: "get_catalog",
  title: "Get the UI catalog",
  description:
    'Choose by intent first: `detail: "core"` gives the index of every component on this site with what it is for, plus the rules and the everyday components; ask for the `components` and `topics` you need ("full", the default, is everything). These are the components a page surface may use (RFC-0020): Cloudhal\'s layout, content and interactive primitives plus the theme\'s block types, with their props, child rules, bindings ({path}), named functions, visibility conditions and limits, as instructions to follow. Read it before building or changing surfaces with patch_draft; "index" is one line per component. `catalogVersion` is the core catalog version the site\'s renderer draws (RFC-0051); `tiers` lists the component names by stability: prefer stable ones, and never write deprecated ones.',
  inputSchema: obj(
    {
      siteId: id,
      detail: { type: "string", enum: ["index", "core", "full"] },
      components: { type: "array", maxItems: 12, items: { type: "string", maxLength: 64 } },
      topics: { type: "array", maxItems: 9, items: { type: "string", enum: [...TOPIC_IDS] } },
    },
    ["siteId"],
  ),
  outputSchema: obj(
    {
      catalog: { type: "string" },
      catalogVersion: { type: "string" },
      components: names,
      tiers: obj({ stable: names, experimental: names, deprecated: names }, [
        "stable",
        "experimental",
        "deprecated",
      ]),
      instructions: { type: "string" },
      detail: { type: "string", enum: ["index", "core", "full"] },
      topics: names,
      included: obj({ components: names, topics: names }, ["components", "topics"]),
      unknown: names,
      tokens: { type: "integer", minimum: 0 },
    },
    ["catalog", "catalogVersion", "components", "tiers", "instructions"],
  ),
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  scopes: ["content:read"],
  handler: async (a, ctx) => {
    const site = await requireSite(ctx, a.siteId as string);
    // RFC-0051 §3: the catalog the site's renderer draws (its manifest), at its version
    const { catalog, version } = await siteCatalog(site, ctx);
    const detail = (a.detail as PromptDetail | undefined) ?? "full";
    const prompt = catalogPromptFor(catalog, {
      detail,
      components: (a.components as string[] | undefined) ?? [],
      topics: (a.topics as TopicId[] | undefined) ?? [],
      locale: site.defaultLocale,
    });
    return {
      catalog: catalog.id,
      catalogVersion: version,
      components: catalog.names(),
      tiers: catalogTiers(catalog.entries()),
      instructions: prompt.text,
      detail,
      topics: [...PROMPT_TOPICS],
      included: prompt.included,
      unknown: prompt.unknown,
      tokens: prompt.tokens,
    };
  },
};

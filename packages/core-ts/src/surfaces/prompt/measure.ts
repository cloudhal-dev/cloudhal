/**
 * RFC-0054 §2: the built-in catalog's prompt sizes, in estimated tokens, as
 * `packages/core-ts/prompt-budget.json` records them. `prompt-budget.test.ts` fails when a tier,
 * chunk or topic grows past that file; growth means editing it in the same PR, for a reviewer.
 */
import { createCatalog } from "../catalog/index.ts";
import { estimateTokens } from "./budget.ts";
import { entryChunk } from "./chunks.ts";
import { catalogPromptFor } from "./index.ts";
import { PROMPT_TOPICS, topicText } from "./topics.ts";

export interface PromptBudget {
  readonly index: number;
  readonly core: number;
  readonly full: number;
  readonly chunks: Readonly<Record<string, number>>;
  readonly topics: Readonly<Record<string, number>>;
}

/** Today's sizes for the built-in catalog (the blog theme's id, no theme blocks). */
export function measurePrompt(): PromptBudget {
  const catalog = createCatalog({ name: "blog" });
  const at = (detail: "index" | "core" | "full") => catalogPromptFor(catalog, { detail }).tokens;
  return {
    index: at("index"),
    core: at("core"),
    full: at("full"),
    chunks: Object.fromEntries(
      catalog.entries().map((e) => [e.name, estimateTokens(entryChunk(e, "en"))]),
    ),
    topics: Object.fromEntries(
      PROMPT_TOPICS.map((t) => [t, estimateTokens(topicText(t, catalog) ?? "")]),
    ),
  };
}

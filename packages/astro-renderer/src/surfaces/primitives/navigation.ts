/**
 * Navigation primitives (RFC-0055 §2, catalog 1.2). Pagination draws the kit's pagination
 * (`paginationHtml`, the same markup as archives and search) for its source's page, from the links
 * the page hands its node (`SurfaceNode.paging`); without them (one page, a body, a preview that
 * has no path) it draws nothing. Pure and Worker-safe.
 */
import { paginationHtml } from "../../kit-pagination.ts";
import { defineRenderer, specOf } from "../define.ts";
import { str } from "../markup.ts";

const ALIGNS = ["start", "center", "end"] as const;
const align = (v: unknown) => ALIGNS.find((a) => a === v);

export const paginationNodeHtml = defineRenderer(specOf("Pagination"), (node, ctx) => {
  if (!node.paging) return "";
  const p = node.props;
  return paginationHtml(node.paging, {
    locale: ctx.media?.locale ?? "en",
    variant: str(p.variant) === "compact" ? "compact" : "numbers",
    siblings: typeof p.siblings === "number" ? p.siblings : undefined,
    align: align(p.align),
  });
});

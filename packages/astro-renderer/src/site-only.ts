import type { Site } from "@cloudhal/core-contracts";
import type { GraphSource } from "./source.ts";

/** RFC-0059 2b: the site node, as cheaply as the source can read it (`siteNode`, else `site`). */
export function siteOnly(source: Pick<GraphSource, "site" | "siteNode">): Promise<Site> {
  return source.siteNode ? source.siteNode() : source.site();
}

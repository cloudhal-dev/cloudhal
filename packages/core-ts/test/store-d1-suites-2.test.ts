/** Releases and search on Miniflare D1 (#814: split so they run in parallel). */
import { onMiniflare } from "@cloudhal/storage/testing";
import { releasesSuite } from "../src/testing-releases.ts";
import { searchSuite } from "../src/testing-search.ts";
import { searchKindsSuite } from "../src/testing-search-kinds.ts";
import { D1_LABEL, d1Backend } from "./store-backends.ts";

onMiniflare(D1_LABEL, () => {
  const d1 = d1Backend();
  releasesSuite(D1_LABEL, d1);
  searchSuite(D1_LABEL, d1);
  searchKindsSuite(D1_LABEL, d1);
});

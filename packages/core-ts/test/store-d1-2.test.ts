/** The store's suite on Miniflare D1, part 2 of 3 (#814: the parts run in parallel). */
import { describeSiteGraphStore } from "../src/testing.ts";
import { D1_LABEL, d1Backend } from "./store-backends.ts";

describeSiteGraphStore(D1_LABEL, d1Backend(), { index: 1, count: 3 });

/** The store's suite on Durable Object SQLite (Miniflare), part 1 of 2 (#814). */
import { describeSiteGraphStore } from "../src/testing.ts";
import { searchSuite } from "../src/testing-search.ts";
import { DO_LABEL, durableObjectBackend } from "./store-backends.ts";

const durableObject = durableObjectBackend();
describeSiteGraphStore(DO_LABEL, durableObject, { index: 0, count: 2 });
searchSuite(DO_LABEL, durableObject);

/** The store's suite on Durable Object SQLite (Miniflare), part 2 of 2 (#814). */
import { describeSiteGraphStore } from "../src/testing.ts";
import { DO_LABEL, durableObjectBackend } from "./store-backends.ts";

describeSiteGraphStore(DO_LABEL, durableObjectBackend(), { index: 1, count: 2 });

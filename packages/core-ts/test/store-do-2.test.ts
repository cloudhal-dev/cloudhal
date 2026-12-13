/** The store's suite on Durable Object SQLite (Miniflare), part 2 of 2 (#814). */
import { onMiniflare } from "@cloudhal/storage/testing";
import { describeSiteGraphStore } from "../src/testing.ts";
import { DO_LABEL, durableObjectBackend } from "./store-backends.ts";

onMiniflare(DO_LABEL, () =>
  describeSiteGraphStore(DO_LABEL, durableObjectBackend(), { index: 1, count: 2 }),
);

/** RFC-0042 §4: list-value queries on Miniflare D1 (#814: its own file, run in parallel). */
import { onMiniflare } from "@cloudhal/storage/testing";
import { listValuesQuerySuite } from "../src/testing-list-values-query.ts";
import { D1_LABEL, d1Backend } from "./store-backends.ts";

onMiniflare(D1_LABEL, () => listValuesQuerySuite(D1_LABEL, d1Backend()));

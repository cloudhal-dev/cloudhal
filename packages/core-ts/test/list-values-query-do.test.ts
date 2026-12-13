/** RFC-0042 §4: list-value queries on Durable Object SQLite (#814: its own file, run in parallel). */
import { listValuesQuerySuite } from "../src/testing-list-values-query.ts";
import { DO_LABEL, durableObjectBackend } from "./store-backends.ts";

listValuesQuerySuite(DO_LABEL, durableObjectBackend());

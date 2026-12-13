/**
 * RFC-0042 §4, #110: list-value queries in SQL equal the in-memory evaluator on random data and
 * queries, on each storage backend (`src/testing-list-values-query.ts`). The Miniflare backends are
 * `list-values-query-d1.test.ts` and `list-values-query-do.test.ts`, so they run in parallel (#814).
 */
import { listValuesQuerySuite } from "../src/testing-list-values-query.ts";
import { SQLITE_LABEL, sqliteBackend } from "./store-backends.ts";

listValuesQuerySuite(SQLITE_LABEL, sqliteBackend());

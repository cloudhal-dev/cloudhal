/**
 * The store's suites on better-sqlite3. The Miniflare backends run the same suites in
 * `store-d1-*.test.ts` (and `store-d1-suites-*`) and `store-do-*.test.ts`, split so Vitest runs them in parallel (#814).
 */
import { describeSiteGraphStore } from "../src/testing.ts";
import { correctionsSuite } from "../src/testing-corrections.ts";
import { gatesSuite } from "../src/testing-gates.ts";
import { releasesSuite } from "../src/testing-releases.ts";
import { searchSuite, searchTextCases } from "../src/testing-search.ts";
import { searchKindsSuite, searchProviderCases } from "../src/testing-search-kinds.ts";
import { translationsSuite } from "../src/testing-translations.ts";
import { SQLITE_LABEL, sqliteBackend } from "./store-backends.ts";

const sqlite = sqliteBackend();
describeSiteGraphStore(SQLITE_LABEL, sqlite);
gatesSuite(SQLITE_LABEL, sqlite);
translationsSuite(SQLITE_LABEL, sqlite);
releasesSuite(SQLITE_LABEL, sqlite);
correctionsSuite(SQLITE_LABEL, sqlite);
searchSuite(SQLITE_LABEL, sqlite);
searchKindsSuite(SQLITE_LABEL, sqlite);
searchTextCases();
searchProviderCases();

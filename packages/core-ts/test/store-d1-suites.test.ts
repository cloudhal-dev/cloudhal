/** Gates, translations, releases, corrections and search on Miniflare D1 (#814). */
import { correctionsSuite } from "../src/testing-corrections.ts";
import { gatesSuite } from "../src/testing-gates.ts";
import { releasesSuite } from "../src/testing-releases.ts";
import { searchSuite } from "../src/testing-search.ts";
import { searchKindsSuite } from "../src/testing-search-kinds.ts";
import { translationsSuite } from "../src/testing-translations.ts";
import { D1_LABEL, d1Backend } from "./store-backends.ts";

const d1 = d1Backend();
gatesSuite(D1_LABEL, d1);
translationsSuite(D1_LABEL, d1);
releasesSuite(D1_LABEL, d1);
correctionsSuite(D1_LABEL, d1);
searchSuite(D1_LABEL, d1);
searchKindsSuite(D1_LABEL, d1);

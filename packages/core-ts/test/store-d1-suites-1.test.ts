/** Gates, translations and corrections on Miniflare D1 (#814: split so they run in parallel). */
import { onMiniflare } from "@cloudhal/storage/testing";
import { correctionsSuite } from "../src/testing-corrections.ts";
import { gatesSuite } from "../src/testing-gates.ts";
import { translationsSuite } from "../src/testing-translations.ts";
import { D1_LABEL, d1Backend } from "./store-backends.ts";

onMiniflare(D1_LABEL, () => {
  const d1 = d1Backend();
  gatesSuite(D1_LABEL, d1);
  translationsSuite(D1_LABEL, d1);
  correctionsSuite(D1_LABEL, d1);
});

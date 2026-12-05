/**
 * The runtime-module pipeline's fixture (RFC-0052 §7, test/runtime-modules-build.test.ts): a
 * browser module with one bundled import, built by `scripts/runtime-modules.ts` into a temp dir.
 */
import { greeting } from "./lib/words.ts";

const target = document.querySelector<HTMLElement>("[data-hello]");
if (target) target.textContent = greeting(target.dataset.hello ?? "");

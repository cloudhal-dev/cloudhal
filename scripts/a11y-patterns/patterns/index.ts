/**
 * RFC-0052 §8's Chrome tier: the patterns by name. Tabs (RFC-0052 §6) checks markup 2's Tabs;
 * switch (RFC-0055 §8) the Switch primitive; table-sort (RFC-0055 §10) a sortable Table; combobox
 * (RFC-0055 §11) the kit's search modal.
 */
import type { PatternName } from "../cases.ts";
import type { PatternContext } from "../context.ts";
import { carousel } from "./carousel.ts";
import { combobox } from "./combobox.ts";
import { dialog } from "./dialog.ts";
import { disclosure } from "./disclosure.ts";
import { radioGroup } from "./radio-group.ts";
import { slider } from "./slider.ts";
import { switchPattern } from "./switch.ts";
import { tableSort } from "./table-sort.ts";
import { tabs } from "./tabs.ts";
import { tooltip } from "./tooltip.ts";

export const PATTERNS: Readonly<Record<PatternName, (ctx: PatternContext) => Promise<void>>> = {
  dialog,
  disclosure,
  "radio-group": radioGroup,
  slider,
  carousel,
  tooltip,
  tabs,
  switch: switchPattern,
  "table-sort": tableSort,
  combobox,
};

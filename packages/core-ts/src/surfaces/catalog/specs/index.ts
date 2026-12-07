/**
 * RFC-0052 §1: every built-in primitive's spec, in catalog order (the order of `PRIMITIVES`, which
 * agents and the compat gate see). A new primitive goes at the end of its group.
 */
import type { PrimitiveSpec } from "../spec.ts";
import { CAROUSEL } from "./carousel.ts";
import {
  BADGE,
  BUTTON,
  HEADING,
  ICON,
  IMAGE,
  LINK,
  LIST,
  MARKDOWN,
  QUOTE,
  STAT,
  TEXT,
} from "./content.ts";
import { CHART, TABLE } from "./data.ts";
import { ACCORDION, DISCLOSURE, TAB_PANEL, TABS } from "./disclosure.ts";
import { AVATAR, METER, PROGRESS, RATING, TIMELINE } from "./display.ts";
import { FORM } from "./form.ts";
import { CHECKBOX_GROUP, DATE_FIELD, FIELDSET, TEXT_AREA } from "./forms.ts";
import {
  CHECKBOX,
  NUMBER_FIELD,
  RADIO_GROUP,
  SELECT,
  SLIDER,
  SWITCH,
  TEXT_FIELD,
  TOGGLE,
} from "./inputs.ts";
import { BAND, CARD, COLUMNS, DIVIDER, GRID, ROW, SPACER, STACK } from "./layout.ts";
import { VIDEO } from "./media.ts";
import { COUNTER, MARQUEE, SCROLL_PROGRESS, SCROLLY, STEP } from "./motion.ts";
import { BREADCRUMB, PAGINATION } from "./navigation.ts";
import { DIALOG, DRAWER, LIGHTBOX, POPOVER, TOOLTIP } from "./overlays.ts";
import { STEPPER } from "./stepper.ts";

export const SPECS: readonly PrimitiveSpec[] = Object.freeze([
  // layout
  STACK,
  ROW,
  GRID,
  COLUMNS,
  BAND,
  CARD,
  SPACER,
  DIVIDER,
  // content
  HEADING,
  TEXT,
  MARKDOWN,
  IMAGE,
  BUTTON,
  LINK,
  BADGE,
  STAT,
  ICON,
  QUOTE,
  LIST,
  // inputs and data
  TOGGLE,
  SELECT,
  SLIDER,
  CHART,
  TABLE,
  NUMBER_FIELD,
  TEXT_FIELD,
  CHECKBOX,
  RADIO_GROUP,
  // disclosure, motion, carousel, overlays
  TABS,
  TAB_PANEL,
  ACCORDION,
  DISCLOSURE,
  SCROLLY,
  STEP,
  SCROLL_PROGRESS,
  MARQUEE,
  COUNTER,
  CAROUSEL,
  DIALOG,
  DRAWER,
  POPOVER,
  TOOLTIP,
  LIGHTBOX,
  // navigation (catalog 1.2, RFC-0055)
  PAGINATION,
  BREADCRUMB,
  // display (catalog 1.2, RFC-0055 §4–§7)
  TIMELINE,
  PROGRESS,
  METER,
  RATING,
  AVATAR,
  // inputs (catalog 1.2, RFC-0055 §8)
  SWITCH,
  // media (catalog 1.2, RFC-0055 §9)
  VIDEO,
  // forms, stage A (catalog 1.2, RFC-0053 §1)
  TEXT_AREA,
  DATE_FIELD,
  FIELDSET,
  CHECKBOX_GROUP,
  // forms, stage B (catalog 1.2, RFC-0053 §1 and RFC-0057)
  FORM,
  // forms, stage C (catalog 1.2, RFC-0053 §1 and RFC-0057 §8)
  STEPPER,
] as PrimitiveSpec[]);

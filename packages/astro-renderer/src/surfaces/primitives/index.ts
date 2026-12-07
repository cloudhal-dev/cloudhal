/**
 * The primitives' renderers by component name (docs/engineering/code-structure.md §5), each
 * bound to its spec with `defineRenderer` (RFC-0052 §2). Its keys are the catalog's primitives
 * (`SPECS` in `@cloudhal/core-ts/surfaces`; tests keep them equal).
 */
import type { Position } from "@cloudhal/core-ts/surfaces";
import { escapeHtml } from "../../markdown.ts";
import type { MediaContext } from "../../media.ts";
import type { PrimitiveNode, PrimitiveRenderer } from "../markup.ts";
import { carouselHtml } from "./carousel.ts";
import {
  badgeHtml,
  buttonHtml,
  headingHtml,
  iconHtml,
  imageHtml,
  linkHtml,
  listHtml,
  markdownHtml,
  quoteHtml,
  statHtml,
  textHtml,
} from "./content.ts";
import { chartHtml, tableHtml } from "./data.ts";
import { avatarHtml, meterHtml, progressHtml, ratingHtml, timelineHtml } from "./display.ts";
import { formHtml } from "./form.ts";
import { checkboxGroupHtml, dateFieldHtml, fieldsetHtml, textAreaHtml } from "./forms.ts";
import {
  checkboxHtml,
  numberFieldHtml,
  radioGroupHtml,
  selectHtml,
  sliderHtml,
  switchHtml,
  textFieldHtml,
  toggleHtml,
} from "./inputs.ts";
import {
  accordionHtml,
  bandHtml,
  cardHtml,
  columnsHtml,
  disclosureHtml,
  dividerHtml,
  gridHtml,
  rowHtml,
  spacerHtml,
  stackHtml,
  tabPanelHtml,
  tabsHtml,
} from "./layout.ts";
import { videoHtml } from "./media.ts";
import { counterHtml, marqueeHtml, scrollProgressHtml, scrollyHtml, stepHtml } from "./motion.ts";
import { breadcrumbNodeHtml, paginationNodeHtml } from "./navigation.ts";
import { dialogHtml, drawerHtml, lightboxNodeHtml, popoverHtml, tooltipHtml } from "./overlays.ts";
import { stepperHtml } from "./stepper.ts";

export const PRIMITIVE_HTML = {
  Stack: stackHtml,
  Row: rowHtml,
  Grid: gridHtml,
  Columns: columnsHtml,
  Band: bandHtml,
  Card: cardHtml,
  Spacer: spacerHtml,
  Divider: dividerHtml,
  Heading: headingHtml,
  Text: textHtml,
  Markdown: markdownHtml,
  Image: imageHtml,
  Button: buttonHtml,
  Link: linkHtml,
  Badge: badgeHtml,
  Icon: iconHtml,
  Stat: statHtml,
  Toggle: toggleHtml,
  Select: selectHtml,
  Slider: sliderHtml,
  Chart: chartHtml,
  Table: tableHtml,
  NumberField: numberFieldHtml,
  TextField: textFieldHtml,
  Checkbox: checkboxHtml,
  RadioGroup: radioGroupHtml,
  Quote: quoteHtml,
  List: listHtml,
  Tabs: tabsHtml,
  TabPanel: tabPanelHtml,
  Accordion: accordionHtml,
  Marquee: marqueeHtml,
  Counter: counterHtml,
  Scrolly: scrollyHtml,
  Step: stepHtml,
  ScrollProgress: scrollProgressHtml,
  Carousel: carouselHtml,
  Dialog: dialogHtml,
  Drawer: drawerHtml,
  Popover: popoverHtml,
  Tooltip: tooltipHtml,
  Lightbox: lightboxNodeHtml,
  Pagination: paginationNodeHtml,
  Breadcrumb: breadcrumbNodeHtml,
  Timeline: timelineHtml,
  Progress: progressHtml,
  Meter: meterHtml,
  Rating: ratingHtml,
  Avatar: avatarHtml,
  Switch: switchHtml,
  Video: videoHtml,
  Disclosure: disclosureHtml,
  TextArea: textAreaHtml,
  DateField: dateFieldHtml,
  Fieldset: fieldsetHtml,
  CheckboxGroup: checkboxGroupHtml,
  Form: formHtml,
  Stepper: stepperHtml,
} as const satisfies Readonly<Record<string, PrimitiveRenderer>>;

/** A primitive's name, as the table knows it. */
export type PrimitiveName = keyof typeof PRIMITIVE_HTML;

/**
 * A primitive's markup around `CHILDREN`, from resolved props (escaped here); `""` for a name
 * the table does not know. `Tabs` reads its children's labels for the tab buttons. `position`
 * is the node's place among its parent's children (a root's when left out).
 */
export function primitiveHtml(
  node: PrimitiveNode,
  scope: string,
  media?: MediaContext,
  position?: Position,
): string {
  if (!Object.hasOwn(PRIMITIVE_HTML, node.component)) return "";
  const render: PrimitiveRenderer = PRIMITIVE_HTML[node.component as PrimitiveName];
  return render(node, {
    id: escapeHtml(`${scope}-${node.id}`),
    scope,
    media,
    markup: media?.markup ?? 1,
    position,
  });
}

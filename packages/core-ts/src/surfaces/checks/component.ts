/** Rules for one component of a surface: children, props, bindings, motion and per-kind limits. */
import type { SurfaceComponent } from "@cloudhal/core-contracts";
import { checkCondition, checkWrittenPointer, isPathValue } from "../bindings/values.ts";
import { type CatalogEntry, childRule, PRIMITIVES } from "../catalog/index.ts";
import { FORM_CONTROLS, INPUT_COMPONENTS, INPUT_MODEL } from "../catalog/traits.ts";
import { checkMotion } from "../motion.ts";
import { isObj } from "../shared.ts";
import { kidsOf, type SurfaceGraph } from "./graph.ts";
import { checkAction, checkProps } from "./props.ts";

/**
 * RFC-0054 §5: the wrapper a wrong child needs, as a literal to copy. Its required props come from
 * the wrapper's example with every text as "…": an example's words never reach a page (#413 P0).
 */
function wrapper(name: string, child: string): string {
  const p = PRIMITIVES.find((x) => x.name === name);
  const example = (p?.example.props ?? {}) as Record<string, unknown>;
  const props: Record<string, unknown> = {};
  for (const k of p?.props.required ?? [])
    if (example[k] !== undefined) props[k] = typeof example[k] === "string" ? "…" : example[k];
  const withProps = Object.keys(props).length ? { props } : {};
  return JSON.stringify({ component: name, ...withProps, children: [child] });
}

/** The catalog's child rule, the props, and the bindings the component must have. */
export function checkComponent(
  g: SurfaceGraph,
  c: SurfaceComponent,
  entry: CatalogEntry,
  at: string,
): void {
  const { issues } = g;
  const rule = childRule(entry);
  const kids = kidsOf(c);
  if (rule === "none" && kids.length)
    issues.push({ path: `${at}/children`, message: `${c.component} has no children` });
  else if (Array.isArray(rule))
    kids.forEach((child, j) => {
      const k = g.byId.get(child)?.c.component;
      if (k && !rule.includes(k))
        issues.push({
          path: `${at}/children/${j}`,
          message: `${c.component} holds only ${rule.join(", ")}: "${child}" is a ${k}; wrap it in a ${rule[0]} that lists it as a child: ${wrapper(rule[0] as string, child)}`,
          reason: "wrong_child",
        });
    });
  const mark = issues.length;
  checkProps(entry, c.props, `${at}/props`, issues);
  if (g.inForm?.has(c.id) && FORM_CONTROLS.has(c.component))
    optionalModel(c, `${at}/props`, issues, mark);
  // RFC-0022 §2: a local input writes to the surface's data, so its value is a binding; a field in
  // a Form (RFC-0053 §1) sends its answer instead and is written out (`checks/forms.ts`).
  // RFC-0022 §4: so does a table.
  if (c.component === "Table" && !(isObj(c.props) && isPathValue(c.props.rows)))
    issues.push({
      path: `${at}/props/rows`,
      message: 'bind it to a list in the surface\'s data: {"path":"/rows"}',
    });
  // RFC-0022 §3: a chart reads its rows from the surface's data.
  if (c.component === "Chart" && !(isObj(c.props) && isPathValue(c.props.data)))
    issues.push({
      path: `${at}/props/data`,
      message: 'bind it to a list in the surface\'s data: {"path":"/rows"}',
    });
  const writes = INPUT_MODEL[c.component];
  if (writes && !g.inForm?.has(c.id) && !(isObj(c.props) && isPathValue(c.props[writes])))
    issues.push({
      path: `${at}/props/${writes}`,
      message: `bind it to the surface's data: {"path":"/…"} (the reader's input is written there)`,
    });
  if (c.component === "Button" && isObj(c.props) && isObj(c.props.onClick))
    checkAction(c.props.onClick, `${at}/props/onClick`, issues);
  checkWrites(c, at, issues);
  if (c.visible !== undefined) checkCondition(c.visible, `${at}/visible`, issues);
  if (c.motion !== undefined) checkMotion(c.motion, c.component, `${at}/motion`, issues);
  checkEffects(g, c, at);
}

/**
 * RFC-0053 §1: a field in a Form may start empty, so its model prop (`value`, `checked`) may be
 * left out there; the "required" issues `checkProps` added from `mark` on for it are dropped.
 */
function optionalModel(
  c: SurfaceComponent,
  at: string,
  issues: SurfaceGraph["issues"],
  mark: number,
): void {
  const model = `${at}/${INPUT_MODEL[c.component] ?? "value"}`;
  for (let i = issues.length - 1; i >= mark; i--)
    if (issues[i]?.path === model && issues[i]?.message === "required") issues.splice(i, 1);
}

/** The pointers this component writes through: no reserved keys on the way (see `checkWrittenPointer`). */
function checkWrites(c: SurfaceComponent, at: string, issues: SurfaceGraph["issues"]): void {
  if (!isObj(c.props)) return;
  const model = INPUT_COMPONENTS.has(c.component)
    ? (INPUT_MODEL[c.component] ?? "value")
    : undefined;
  const bound = model ? c.props[model] : c.component === "Scrolly" ? c.props.step : undefined;
  if (isPathValue(bound))
    checkWrittenPointer(bound.path, `${at}/props/${model ?? "step"}/path`, issues);
  if (
    c.component === "Button" &&
    isObj(c.props.onClick) &&
    typeof c.props.onClick.path === "string"
  )
    checkWrittenPointer(c.props.onClick.path, `${at}/props/onClick/path`, issues);
}

/** RFC-0024: ambient presets, marquees, rotating and split text, scroll stories. */
function checkEffects(g: SurfaceGraph, c: SurfaceComponent, at: string): void {
  const { issues } = g;
  // RFC-0024 §4: a particle preset only for particles.
  const amb = isObj(c.props) && isObj(c.props.ambient) ? c.props.ambient : undefined;
  if (amb && amb.preset !== undefined && amb.kind !== "particles")
    issues.push({ path: `${at}/props/ambient/preset`, message: "only with kind particles" });
  // RFC-0024 24c: a marquee needs enough to move; rotating words need words; split text is short.
  if (c.component === "Marquee" && kidsOf(c).length < 3)
    issues.push({ path: `${at}/children`, message: "at least 3 children to scroll" });
  if (
    c.component === "Heading" &&
    isObj(c.props) &&
    c.props.effect === "rotate-words" &&
    !Array.isArray(c.props.words)
  )
    issues.push({
      path: `${at}/props/words`,
      message: "2 to 6 words that take turns where {words} stands",
    });
  if (
    isObj(c.motion) &&
    typeof c.motion.reveal === "string" &&
    c.motion.reveal.startsWith("split-")
  ) {
    const t = isObj(c.props) ? c.props.text : undefined;
    const max = c.motion.reveal === "split-chars" ? 60 : 300;
    if (typeof t !== "string")
      issues.push({
        path: `${at}/motion/reveal`,
        message: "split text needs a written text, not a binding",
      });
    else if (t.length > max)
      issues.push({
        path: `${at}/motion/reveal`,
        message: `split text is at most ${max} characters`,
      });
  }
  // RFC-0024 §3: a scroll story is one sticky child, then 2–12 steps; it writes the step read.
  if (c.component === "Scrolly") checkScrolly(g, c, at);
}

function checkScrolly(g: SurfaceGraph, c: SurfaceComponent, at: string): void {
  const { issues } = g;
  if (!(isObj(c.props) && isPathValue(c.props.step)))
    issues.push({
      path: `${at}/props/step`,
      message:
        'bind it to the surface\'s data: {"path":"/step"} (the step being read is written there)',
    });
  const kids = kidsOf(c).map((k) => g.byId.get(k)?.c.component);
  if (kids.length < 3 || kids.length > 13)
    issues.push({
      path: `${at}/children`,
      message: "one child to keep in view, then 2 to 12 Steps",
    });
  else if (kids[0] === "Step" || kids.slice(1).some((k) => k !== "Step"))
    issues.push({
      path: `${at}/children`,
      message: "the first child stays in view (not a Step); every other child is a Step",
    });
}

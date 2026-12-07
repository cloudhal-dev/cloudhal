/**
 * RFC-0053 §1 stage C (P8d): the `stepper` runtime module (`/_cloudhal/stepper.<n>.js`), loaded
 * by the surface wrapper for surfaces that hold a Stepper. Without it every step shows and the
 * Form posts as usual. With it, for each `[data-ch-stepper]`:
 *
 * - one step (a child of `stepper-content`) shows at a time; the list of steps marks the current
 *   one (`data-current`, `aria-current="step"`) and the ones before it (`data-complete`), and the
 *   status line says which step of how many (the `data-ch-status` template);
 * - Next checks the step's fields with the browser's own validation (`reportValidity`) and goes
 *   on only when they pass; Back always goes back. The new step takes focus, so its legend is read;
 * - the Form's send button shows only on the last step. Before it, a submit (Enter in a field) is
 *   stopped before the form module sees it and counts as Next;
 * - a field the browser finds invalid on a hidden step (`invalid`), or that the form module marks
 *   `aria-invalid` from the site's answer, shows its step and takes focus;
 * - after the form is reset (sent), the first step shows again.
 *
 * Text goes in as `textContent` only. Built by `node scripts/runtime-modules.ts` (never edit the
 * generated file).
 */

const CONTROLS = "input, select, textarea";

function bind(root: HTMLElement): void {
  const content = root.querySelector<HTMLElement>(':scope > [data-slot="stepper-content"]');
  const list = root.querySelector<HTMLElement>(':scope > [data-slot="stepper-steps"]');
  const status = root.querySelector<HTMLElement>(':scope > [data-slot="stepper-status"]');
  const nav = root.querySelector<HTMLElement>(':scope > [data-slot="stepper-nav"]');
  const back = nav?.querySelector<HTMLButtonElement>('[data-slot="stepper-back"]');
  const next = nav?.querySelector<HTMLButtonElement>('[data-slot="stepper-next"]');
  const form = root.closest("form");
  if (!content || !list || !status || !nav || !back || !next || !form) return;
  const steps = [...content.children] as HTMLElement[];
  const items = [...list.children] as HTMLElement[];
  if (steps.length < 2) return;
  const send = form.querySelector<HTMLElement>('[data-slot="form-submit"]');
  const template = root.dataset.chStatus ?? "";
  const last = steps.length - 1;
  let current = 0;

  const show = (to: number, focus: boolean) => {
    current = Math.max(0, Math.min(last, to));
    steps.forEach((step, i) => {
      step.hidden = i !== current;
    });
    items.forEach((item, i) => {
      item.toggleAttribute("data-current", i === current);
      item.toggleAttribute("data-complete", i < current);
      if (i === current) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
    });
    status.textContent = template
      .replace("{n}", String(current + 1))
      .replace("{total}", String(steps.length));
    back.hidden = current === 0;
    next.hidden = current === last;
    if (send) send.hidden = current !== last;
    if (focus) steps[current]?.focus();
  };

  /** The step's fields pass the browser's checks; else the first failing one says why. */
  const valid = (step: HTMLElement) => {
    for (const el of step.querySelectorAll<HTMLInputElement>(CONTROLS))
      if (el.willValidate && !el.checkValidity()) {
        el.reportValidity();
        return false;
      }
    return true;
  };

  const forward = () => {
    const step = steps[current];
    if (step && valid(step)) show(current + 1, true);
  };

  const stepOf = (el: Element) => steps.findIndex((s) => s.contains(el));

  for (const step of steps) step.tabIndex = -1;
  list.hidden = false;
  status.hidden = false;
  nav.hidden = false;
  show(0, false);

  next.addEventListener("click", forward);
  back.addEventListener("click", () => show(current - 1, true));
  // Before the form module (bound on the form): a submit before the last step is a Next.
  document.addEventListener(
    "submit",
    (e) => {
      if (e.target !== form || current === last) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      forward();
    },
    true,
  );
  // The browser's own check on a send: show the step holding the first field it stops at.
  form.addEventListener(
    "invalid",
    (e) => {
      const at = stepOf(e.target as Element);
      if (at >= 0 && at !== current) show(at, false);
    },
    true,
  );
  // The site's answer, marked by the form module: show the first step with a marked field.
  new MutationObserver(() => {
    const marked = content.querySelector('[aria-invalid="true"]');
    if (!marked) return;
    const at = stepOf(marked);
    if (at < 0) return;
    if (at !== current) show(at, false);
    const field = marked.matches(CONTROLS) ? marked : marked.querySelector(CONTROLS);
    (field as HTMLElement | null)?.focus();
  }).observe(content, { subtree: true, attributes: true, attributeFilter: ["aria-invalid"] });
  form.addEventListener("reset", () => show(0, false));
}

if (typeof document !== "undefined")
  for (const root of document.querySelectorAll<HTMLElement>("[data-ch-stepper]")) bind(root);

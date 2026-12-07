/**
 * RFC-0053 §3 (kept by RFC-0057 §1): the `form` runtime module (`/_cloudhal/form.<n>.js`), loaded
 * by the surface wrapper for surfaces that hold a Form. Without it a Form still posts as a native
 * form and the server answers with a `303` to the page's notes. With it:
 *
 * - it binds `form[data-ch-form]` whose fields are enabled (forms on);
 * - on the first focus in the form it asks `/__cloudhal/forms/challenge` for a proof-of-work
 *   challenge and solves it off the page's thread, in a worker that is this same module (the
 *   comments solver bundled in, `@cloudhal/comments/client/solver`): it answers `{c, b}` with the
 *   solution. A refused challenge posts without a proof, which the server takes only where the
 *   owner allows posts without scripts;
 * - on a site that proves posts with Turnstile (`data-ch-turnstile`, its public site key; #514)
 *   it loads Cloudflare's widget on the first focus instead (`action: "form"`, the route's CSP
 *   allows it), draws it before the send button and posts its token as `_turnstile`; a post needs
 *   a token, so without one it shows the error note and never posts without a proof;
 * - on submit it posts JSON with the proof and a submission id (`fsub_…`) it keeps until the post
 *   is received, so a receiver can drop a repeat (RFC-0057 §5). While the post is pending the send
 *   button has `data-pending`, `aria-busy`, `aria-disabled` and the kit word `sending`, and the form
 *   `aria-busy`;
 * - received: the Form's `data-ch-redirect` when it is a path of this site (checked), else the
 *   success note, shown as the no-script return shows it (the URL's `#<id>-sent`, `:target`) and
 *   focused;
 * - field errors (`400 invalid`, codes only) set `aria-invalid` and point `aria-describedby` at a
 *   `form-field-error` part holding the kit word for the code; focus moves to the first one;
 * - a busy answer (`429`, `503`) shows `#<id>-busy`, any other failure `#<id>-error`; an expired
 *   challenge is replaced and the post sent once more.
 *
 * Text goes in as `textContent` only; every word comes from the form's `data-ch-*`. The one
 * navigation is the checked redirect. Built by `node scripts/runtime-modules.ts` (never edit the
 * generated file).
 */
import { solve } from "@cloudhal/comments/client/solver";

const ENDPOINT = "/__cloudhal/forms";
/** The server's minimum fill time after a challenge is issued (`MIN_FILL_MS`). */
const MIN_FILL_MS = 3000;
/** Asks for a fresh challenge this long before the old one expires. */
const EARLY_MS = 60_000;
const ID = "abcdefghijklmnopqrstuvwxyz234567";
const MISSING = new Set(["required", "too_few"]);

/** Cloudflare Turnstile's script, rendered explicitly (RFC-0007 §7.6). */
const TURNSTILE = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
/** A Turnstile token lives 300 s. */
const TOKEN_MS = 300_000;

/** A post's proof: the fields it adds, when it was issued (proof of work) and when it expires. */
interface Proof {
  readonly fields: Readonly<Record<string, string>>;
  readonly issued?: number;
  readonly expires: number;
}

interface TurnstileApi {
  render(el: HTMLElement, options: Record<string, unknown>): string;
  reset(widget: string): void;
}

let turnstileApi: Promise<TurnstileApi> | undefined;

/** Loads Turnstile's script once per page; a failed load may be tried again. */
function loadTurnstile(): Promise<TurnstileApi> {
  turnstileApi ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.async = true;
    script.onload = () => {
      const api = (window as { turnstile?: TurnstileApi }).turnstile;
      if (api) resolve(api);
      else reject(new Error("turnstile"));
    };
    script.onerror = () => reject(new Error("turnstile"));
    script.src = TURNSTILE;
    document.head.append(script);
  }).catch((e) => {
    turnstileApi = undefined;
    throw e;
  });
  return turnstileApi;
}

/** A form's Turnstile widget: drawn on first use before `before`, reset for each later token. */
function turnstileProver(key: string, before: HTMLElement): () => Promise<Proof | null> {
  let widget: string | undefined;
  let settle: ((token: string | null) => void) | undefined;
  return async () => {
    const api = await loadTurnstile().catch(() => null);
    if (!api) return null;
    const token = new Promise<string | null>((r) => {
      settle = r;
    });
    if (widget === undefined) {
      const box = document.createElement("div");
      before.before(box);
      widget = api.render(box, {
        sitekey: key,
        action: "form",
        "response-field": false,
        callback: (t: string) => settle?.(t),
        "error-callback": () => settle?.(null),
      });
    } else api.reset(widget);
    const t = await token;
    return t ? { fields: { _turnstile: t }, expires: Date.now() + TOKEN_MS } : null;
  };
}

const newId = () =>
  `fsub_${Array.from(crypto.getRandomValues(new Uint8Array(20)), (b) => ID[b & 31]).join("")}`;

/** A path of this site: one leading slash, no scheme or host, no backslash. */
const isPath = (p: string) => /^\/(?![/\\])[^\\\s]*$/.test(p);

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function prove(ref: string): Promise<Proof | null> {
  const res = await fetch(`${ENDPOINT}/challenge?form=${encodeURIComponent(ref)}`, {
    cache: "no-store",
    credentials: "same-origin",
  }).catch(() => null);
  if (!res?.ok) return null;
  const { challenge, bits, expiresAt } = (await res.json()) as {
    challenge: string;
    bits: number;
    expiresAt: string;
  };
  const issued = Date.now();
  const solution = await new Promise<string>((resolve, reject) => {
    const worker = new Worker(import.meta.url, { type: "module" });
    worker.onmessage = (e) => {
      worker.terminate();
      resolve(String(e.data));
    };
    worker.onerror = () => {
      worker.terminate();
      reject(new Error("solver"));
    };
    worker.postMessage({ c: challenge, b: bits });
  }).catch(() => "");
  return solution
    ? {
        fields: { _challenge: challenge, _solution: solution },
        issued,
        expires: Date.parse(expiresAt),
      }
    : null;
}

/** The form's answers: one key a string, a repeated key (CheckboxGroup) a list. */
function answers(form: HTMLFormElement, submitter: HTMLElement | null): Record<string, unknown> {
  const out: Record<string, string | string[]> = {};
  for (const [k, v] of new FormData(form, submitter)) {
    if (typeof v !== "string") continue;
    const had = out[k];
    out[k] = had === undefined ? v : Array.isArray(had) ? [...had, v] : [had, v];
  }
  return out;
}

function bind(form: HTMLFormElement): void {
  const fields = form.querySelector<HTMLFieldSetElement>('[data-slot="form-fields"]');
  const send = form.querySelector<HTMLButtonElement>('[data-slot="form-submit"]');
  const ref = form.dataset.chForm ?? "";
  if (!fields || fields.disabled || !send || !ref) return;
  const label = send.textContent ?? "";
  let id = newId();
  let proof: Promise<Proof | null> | undefined;
  let busy = false;
  const key = form.dataset.chTurnstile ?? "";
  const ask = key ? turnstileProver(key, send) : () => prove(ref);
  const ready = () => {
    proof ??= ask();
    return proof;
  };
  form.addEventListener("focusin", () => void ready(), { once: true });

  const show = (note: "sent" | "error" | "busy") => {
    const el = document.getElementById(`${form.id}-${note}`);
    if (!el) return;
    // the same note, and the same CSS, as the no-script return to `#<id>-<note>`
    location.hash = `${form.id}-${note}`;
    el.focus();
  };

  const clearErrors = () => {
    for (const el of form.querySelectorAll('[data-slot="form-field-error"]')) {
      const owner = form.querySelector(`[aria-describedby~="${el.id}"]`);
      if (owner) {
        const rest = (owner.getAttribute("aria-describedby") ?? "")
          .split(" ")
          .filter((x) => x && x !== el.id);
        if (rest.length) owner.setAttribute("aria-describedby", rest.join(" "));
        else owner.removeAttribute("aria-describedby");
        owner.removeAttribute("aria-invalid");
      }
      el.remove();
    }
  };

  const markErrors = (problems: readonly { name: string; code: string }[]) => {
    let first: HTMLElement | undefined;
    for (const { name, code } of problems) {
      const controls = [...form.elements].filter(
        (el): el is HTMLInputElement => (el as HTMLInputElement).name === name,
      );
      const control = controls[0];
      if (!control) continue;
      // a group (CheckboxGroup, RadioGroup) is its fieldset; else the control itself
      const owner =
        controls.length > 1
          ? (control.closest("fieldset:not([data-slot='form-fields'])") as HTMLElement | null)
          : control;
      if (!owner) continue;
      const note = document.createElement("span");
      note.setAttribute("data-slot", "form-field-error");
      note.id = `${form.id}-${name}-error`;
      note.textContent =
        (MISSING.has(code) ? form.dataset.chMissing : form.dataset.chInvalid) ?? "";
      // after a field's label (its name stays its own), inside a group's fieldset
      if (owner === control) (control.closest("label") ?? control).after(note);
      else owner.append(note);
      owner.setAttribute(
        "aria-describedby",
        `${owner.getAttribute("aria-describedby") ?? ""} ${note.id}`.trim(),
      );
      owner.setAttribute("aria-invalid", "true");
      first ??= control;
    }
    first?.focus();
    return first !== undefined;
  };

  const pending = (on: boolean) => {
    busy = on;
    const flag = (el: Element, name: string) =>
      on ? el.setAttribute(name, "true") : el.removeAttribute(name);
    flag(form, "aria-busy");
    flag(send, "aria-busy");
    flag(send, "aria-disabled");
    send.toggleAttribute("data-pending", on);
    send.textContent = on ? (form.dataset.chSending ?? label) : label;
  };

  const post = async (submitter: HTMLElement | null, again: boolean): Promise<void> => {
    let p = await ready();
    if (!p || p.expires - Date.now() < EARLY_MS) {
      proof = ask();
      p = await proof;
    }
    // a proof is single use: the next post needs a new one
    proof = undefined;
    // Turnstile's sites never post without a token
    if (!p && key) return show("error");
    if (p?.issued) await wait(p.issued + MIN_FILL_MS - Date.now());
    const body = { ...answers(form, submitter), _form: ref, _id: id, ...p?.fields };
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
      credentials: "same-origin",
    }).catch(() => null);
    const answer = (await res?.json().catch(() => ({}))) as {
      error?: string;
      fields?: { name: string; code: string }[];
    };
    if (res?.ok) {
      id = newId();
      const to = form.dataset.chRedirect ?? "";
      if (to && isPath(to)) return location.assign(to);
      form.reset();
      return show("sent");
    }
    if (answer?.error === "challenge_expired" && !again) return post(submitter, true);
    if (answer?.error === "invalid" && answer.fields && markErrors(answer.fields)) return;
    show(res && (res.status === 429 || res.status === 503) ? "busy" : "error");
  };

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (busy) return;
    clearErrors();
    pending(true);
    post(e.submitter, false).finally(() => pending(false));
  });
}

if (typeof document !== "undefined")
  for (const form of document.querySelectorAll<HTMLFormElement>("form[data-ch-form]")) bind(form);

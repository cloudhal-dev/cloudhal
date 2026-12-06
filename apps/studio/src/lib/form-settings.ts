/**
 * Site settings › Forms (RFC-0057 §7): the form model behind `components/FormSettings.tsx` — what
 * a save sends (only the changed fields, with `rev`; the destinations as one whole list), how a
 * form keeps unsaved edits across "Load latest", and the checks the server makes, so the screen can
 * say what is wrong before it asks. The server's checks (`@cloudhal/forms`) stay the authority.
 */
import type {
  FormDestination,
  FormDestinationInput,
  FormProvider,
  FormSettings,
  FormSettingsPatch,
} from "./api.ts";
import { cleanWords } from "./comment-settings.ts";

/** A destination while it is edited: `key` tells unsaved rows apart; it is never sent. */
export type DestinationDraft = FormDestinationInput & { key: string };

/** The editable part of a site's form settings. */
export interface FormsForm {
  enabled: boolean;
  protection: "pow" | "turnstile";
  /** Empty while there is none (sent as `null`). */
  turnstileSiteKey: string;
  allowWithoutScript: boolean;
  blockedWords: string[];
  rate: number;
  destinations: DestinationDraft[];
}

const FIELDS = [
  "enabled",
  "protection",
  "turnstileSiteKey",
  "allowWithoutScript",
  "blockedWords",
  "rate",
  "destinations",
] as const satisfies readonly (keyof FormsForm)[];

/** Limits the server checks (`@cloudhal/forms`). */
export const MAX_DESTINATIONS = 5;
export const MAX_RECIPIENTS = 5;
export const MAX_RATE = 60;
export const LABEL_MAX = 60;
const WORDS_MAX = 200;
const WORD_LENGTH_MAX = 64;
const SITE_KEY = /^[A-Za-z0-9_-]{1,128}$/;
const BINDING = /^FORM_[A-Z0-9_]{1,40}$/;
const FIELD_NAME = /^[a-z][a-z0-9_]{0,31}$/;

/** The providers in the order Studio offers them, and the field each one needs. */
export const PROVIDERS: readonly FormProvider[] = [
  "mailbox",
  "webhook",
  "sheet-script",
  "form-endpoint",
  "worker",
];
export const PROVIDER_FIELD: Record<FormProvider, "to" | "url" | "binding"> = {
  mailbox: "to",
  webhook: "url",
  "sheet-script": "url",
  "form-endpoint": "url",
  worker: "binding",
};
/** Providers whose posts carry `Cloudhal-Signature` (a signing secret per destination). */
export const SIGNED: ReadonlySet<FormProvider> = new Set(["webhook", "sheet-script"]);
/** Hosts a provider's URL must be on (`FORM_PROVIDERS[...].hosts`). */
export const PROVIDER_HOSTS: Partial<Record<FormProvider, readonly string[]>> = {
  "sheet-script": ["script.google.com"],
  "form-endpoint": ["formspree.io", "getform.io", "usebasin.com", "formcarry.com"],
};

let drafts = 0;
const nextKey = () => `draft-${++drafts}`;

const draftOf = (d: FormDestination): DestinationDraft => ({
  ...structuredClone(d),
  key: d.id,
});

export function formOf(settings: FormSettings): FormsForm {
  return {
    enabled: settings.enabled,
    protection: settings.protection,
    turnstileSiteKey: settings.turnstileSiteKey ?? "",
    allowWithoutScript: settings.allowWithoutScript,
    blockedWords: [...settings.blockedWords],
    rate: settings.rate,
    destinations: settings.destinations.map(draftOf),
  };
}

/** A new destination of `provider`, with its one required field empty. */
export function newDestination(provider: FormProvider, label = ""): DestinationDraft {
  const field = PROVIDER_FIELD[provider];
  return {
    key: nextKey(),
    provider,
    label,
    forms: "all",
    ...(field === "to" ? { to: [] } : { [field]: "" }),
  };
}

/**
 * The destination with another provider: the label and Forms stay, the fields the new provider
 * does not take go (the server refuses a field a provider does not take).
 */
export function withProvider(d: DestinationDraft, provider: FormProvider): DestinationDraft {
  const { to: _to, url, binding: _binding, replyTo: _replyTo, ...rest } = d;
  const fresh = newDestination(provider, d.label);
  const keepUrl = PROVIDER_FIELD[provider] === "url" && url !== undefined;
  return { ...fresh, ...rest, provider, ...(keepUrl ? { url } : {}) };
}

/** What the PUT sends for one destination: no `key`, no empty optional field. */
export function destinationInput(d: DestinationDraft): FormDestinationInput {
  const { key: _key, replyTo, ...rest } = d;
  const out: FormDestinationInput = { ...rest, label: d.label.trim() };
  if (out.url !== undefined) out.url = out.url.trim();
  if (out.binding !== undefined) out.binding = out.binding.trim();
  if (out.to !== undefined) out.to = cleanWords(out.to);
  const reply = replyTo?.trim();
  if (reply) out.replyTo = reply;
  return out;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const sentList = (list: readonly DestinationDraft[]) => list.map(destinationInput);

/** Only what differs from what is saved: the PUT sends these with `rev`. */
export function patchOf(saved: FormsForm, form: FormsForm): FormSettingsPatch {
  const patch: Record<string, unknown> = {};
  for (const field of FIELDS) {
    if (field === "destinations") {
      const next = sentList(form.destinations);
      if (!same(next, sentList(saved.destinations))) patch.destinations = next;
    } else if (field === "turnstileSiteKey") {
      const key = form.turnstileSiteKey.trim();
      if (key !== saved.turnstileSiteKey.trim()) patch[field] = key || null;
    } else if (!same(form[field], saved[field])) patch[field] = form[field];
  }
  return patch as FormSettingsPatch;
}

export function isDirty(saved: FormsForm, form: FormsForm): boolean {
  return Object.keys(patchOf(saved, form)).length > 0;
}

/** Whether a save would change the destinations (it then needs a recent sign-in). */
export function changesDestinations(saved: FormsForm, form: FormsForm): boolean {
  return patchOf(saved, form).destinations !== undefined;
}

/**
 * The form after the server's copy moved from `base` to `latest` (our save, or "Load latest" after
 * a 409): fields the server changed take its value, the person's other edits stay (DESIGN.md §2c).
 */
export function rebase(base: FormsForm, form: FormsForm, latest: FormsForm): FormsForm {
  const next: Record<string, unknown> = { ...form };
  for (const field of FIELDS) {
    const a = field === "destinations" ? sentList(latest.destinations) : latest[field];
    const b = field === "destinations" ? sentList(base.destinations) : base[field];
    if (!same(a, b)) next[field] = latest[field];
  }
  return next as unknown as FormsForm;
}

export type DestinationProblem = "label" | "to" | "url" | "binding" | "replyTo";

function isEmail(value: string): boolean {
  const at = value.lastIndexOf("@");
  return (
    value.length <= 254 &&
    at > 0 &&
    value.indexOf("@") === at &&
    value.indexOf(".", at) > at + 1 &&
    !value.endsWith(".") &&
    !/\s/.test(value)
  );
}

function urlProblem(raw: string, provider: FormProvider): boolean {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return true;
  }
  if (url.protocol !== "https:" || url.port !== "" || url.username !== "" || url.hash !== "")
    return true;
  const hosts = PROVIDER_HOSTS[provider];
  return hosts !== undefined && !hosts.includes(url.hostname);
}

/** What the server would refuse in one destination, by field. */
export function destinationProblems(
  d: DestinationDraft,
): Partial<Record<DestinationProblem, true>> {
  const out: Partial<Record<DestinationProblem, true>> = {};
  const label = d.label.trim();
  if (label.length === 0 || label.length > LABEL_MAX) out.label = true;
  const field = PROVIDER_FIELD[d.provider];
  if (field === "to") {
    const to = cleanWords(d.to ?? []);
    if (to.length === 0 || to.length > MAX_RECIPIENTS || !to.every(isEmail)) out.to = true;
    const reply = d.replyTo?.trim();
    if (reply && !FIELD_NAME.test(reply)) out.replyTo = true;
  }
  if (field === "url" && urlProblem(d.url ?? "", d.provider)) out.url = true;
  if (field === "binding" && !BINDING.test((d.binding ?? "").trim())) out.binding = true;
  return out;
}

export type FormsProblem = "turnstileSiteKey" | "rate" | "blockedWords" | "destinations";

/** What the server would refuse, by field (the form shows each under its control). */
export function formProblems(form: FormsForm): Partial<Record<FormsProblem, true>> {
  const out: Partial<Record<FormsProblem, true>> = {};
  const key = form.turnstileSiteKey.trim();
  if (form.protection === "turnstile" && !SITE_KEY.test(key)) out.turnstileSiteKey = true;
  if (form.protection === "pow" && key && !SITE_KEY.test(key)) out.turnstileSiteKey = true;
  if (!Number.isInteger(form.rate) || form.rate < 1 || form.rate > MAX_RATE) out.rate = true;
  if (
    form.blockedWords.length > WORDS_MAX ||
    form.blockedWords.some((w) => !w.trim() || w.length > WORD_LENGTH_MAX)
  )
    out.blockedWords = true;
  if (
    form.destinations.length > MAX_DESTINATIONS ||
    form.destinations.some((d) => Object.keys(destinationProblems(d)).length > 0)
  )
    out.destinations = true;
  return out;
}

/**
 * Where a destination sends: its addresses, the URL's host and path, or the binding (the screen
 * joins a list with `listOf`, in the Studio language).
 */
export function destinationTargets(d: FormDestinationInput): string[] {
  const field = PROVIDER_FIELD[d.provider];
  if (field === "to") return [...(d.to ?? [])];
  if (field === "binding") return [d.binding ?? ""];
  try {
    const url = new URL(d.url ?? "");
    return [`${url.host}${url.pathname === "/" ? "" : url.pathname}`];
  } catch {
    return [d.url ?? ""];
  }
}

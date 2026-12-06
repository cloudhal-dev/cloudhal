/**
 * Site settings › Form notices (RFC-0053 §7, P8b): the notice a reader Form shows above its send
 * button, per purpose and per site language, as an editable draft. Saved on the Site
 * (`forms.notices`, PUT with `rev`); the store sets each notice's `version` (raised when its text
 * changes), so the version sent here is only the stored one carried along.
 */
import type { FormNotice, FormsSettings, Site } from "@cloudhal/core-contracts";

/** The purposes a notice is written for, in the order Studio lists them. */
export const NOTICE_PURPOSES = ["contact", "feedback", "quote", "rsvp", "newsletter"] as const;
export type NoticePurpose = (typeof NOTICE_PURPOSES)[number];

/** The longest notice text in one language (the site schema's limit). */
export const MAX_NOTICE = 600;

/** Each purpose's text per language; a language left empty has no text. */
export type NoticeTexts = Record<NoticePurpose, Record<string, string>>;

type Notices = NonNullable<FormsSettings["notices"]>;

function stored(site: Pick<Site, "forms">, purpose: NoticePurpose): FormNotice | undefined {
  return (site.forms?.notices as Notices | undefined)?.[purpose];
}

/** The draft as the site has it. */
export function noticesOf(site: Pick<Site, "forms">): NoticeTexts {
  const texts = {} as NoticeTexts;
  for (const p of NOTICE_PURPOSES)
    texts[p] = { ...((stored(site, p)?.text ?? {}) as Record<string, string>) };
  return texts;
}

/** The texts with surrounding space trimmed and empty languages left out. */
function cleaned(text: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [locale, value] of Object.entries(text)) {
    const v = value.trim();
    if (v) out[locale] = v;
  }
  return out;
}

/** The stored version of a purpose's notice, if it has one. */
export function noticeVersion(site: Pick<Site, "forms">, purpose: NoticePurpose) {
  return stored(site, purpose)?.version;
}

/** Whether the draft differs from the site (ignoring surrounding space). */
export function noticesDirty(site: Pick<Site, "forms">, texts: NoticeTexts): boolean {
  const was = noticesOf(site);
  return NOTICE_PURPOSES.some(
    (p) => JSON.stringify(cleaned(was[p])) !== JSON.stringify(cleaned(texts[p])),
  );
}

/** The site with the draft applied: a purpose with no text in any language has no notice. */
export function withNotices<S extends Pick<Site, "forms">>(site: S, texts: NoticeTexts): S {
  const notices: Record<string, FormNotice> = {};
  for (const p of NOTICE_PURPOSES) {
    const text = cleaned(texts[p]);
    if (Object.keys(text).length === 0) continue;
    notices[p] = { version: noticeVersion(site, p) ?? 1, text };
  }
  const { notices: _n, ...forms } = site.forms ?? {};
  const next: FormsSettings = {
    ...forms,
    ...(Object.keys(notices).length ? { notices: notices as Notices } : {}),
  };
  const { forms: _f, ...rest } = site;
  return (Object.keys(next).length ? { ...rest, forms: next } : rest) as S;
}

/** The purposes whose text is too long in some language. */
export function tooLong(texts: NoticeTexts): NoticePurpose[] {
  return NOTICE_PURPOSES.filter((p) =>
    Object.values(texts[p]).some((v) => v.trim().length > MAX_NOTICE),
  );
}

/** The site languages a purpose's notice has no text in, when it has text in some. */
export function missingLanguages(texts: NoticeTexts, p: NoticePurpose, locales: readonly string[]) {
  const text = cleaned(texts[p]);
  if (Object.keys(text).length === 0) return [];
  return locales.filter((l) => !text[l]);
}

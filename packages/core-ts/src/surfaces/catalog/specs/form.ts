/**
 * RFC-0053 §1 stage B (catalog 1.2), as amended by RFC-0057: `Form` sends the reader's answers to
 * the places the site's owner chose. Its children are the fields (each with a `name`) and the text
 * around them; the platform draws the rest: the send button, the privacy link, a hidden trap field
 * and the notes a post returns to (`#<id>-sent`, `-error`, `-busy`). There is no action, endpoint
 * or URL prop: every Form posts to the site's own `/__cloudhal/forms`, and the published page is
 * the schema the post is checked against (`checks/forms.ts` keeps it literal).
 */
import { label, schema } from "../props.ts";
import { definePrimitive } from "../spec.ts";

/** RFC-0053 §1's purposes, with stage C's `newsletter` (RFC-0057 §8: confirmed by email). */
export const FORM_PURPOSES = ["contact", "feedback", "quote", "rsvp", "newsletter"] as const;

/** A path on this site (`path` format: one leading `/`, never `//`). */
const sitePath = (en: string, tr: string) => ({
  type: "string" as const,
  format: "path" as const,
  maxLength: 2048,
  description: { en, tr },
});

export const FORM = definePrimitive({
  name: "Form",
  title: { en: "Form", tr: "Form" },
  description: {
    en: "Sends the reader's answers to the site's owner; its children are the named fields and their text. The send button, privacy link and notes are drawn for it.",
    tr: "Okurun yanıtlarını site sahibine gönderir; çocukları adlı alanlar ve metinleridir. Gönder düğmesi, gizlilik bağlantısı ve notlar onun için çizilir.",
  },
  category: "interactive",
  props: schema(
    {
      purpose: {
        type: "string",
        enum: [...FORM_PURPOSES],
        description: {
          en: "What the answers are for: contact, feedback, quote (a price request), rsvp or newsletter (a signup the reader confirms by email); it picks the notice readers see.",
          tr: "Yanıtların ne için olduğu: contact, feedback, quote (fiyat isteği), rsvp veya newsletter (okurun e-postayla onayladığı kayıt); okurların gördüğü bildirimi seçer.",
        },
      },
      submitLabel: {
        ...label(40),
        description: {
          en: "The send button's words, a verb for what happens (e.g. Send message, Ask for a quote).",
          tr: "Gönder düğmesinin sözü; olacak şeyi söyleyen bir fiil (ör. Mesajı gönder, Fiyat iste).",
        },
      },
      successMessage: {
        type: "string",
        minLength: 1,
        maxLength: 300,
        description: {
          en: "What the reader reads once the answers are sent (e.g. Thanks, we answer within two days).",
          tr: "Yanıtlar gönderilince okurun okuduğu (ör. Teşekkürler, iki gün içinde yanıtlıyoruz).",
        },
      },
      privacyHref: sitePath(
        "The site's page that says what happens to the answers, as a path (e.g. /privacy).",
        "Yanıtlara ne olduğunu anlatan site sayfası, yol olarak (ör. /privacy).",
      ),
      redirect: sitePath(
        "A page of this site to open once the answers are sent, instead of the success message (e.g. /thanks).",
        "Yanıtlar gönderilince başarı mesajı yerine açılacak site sayfası (ör. /thanks).",
      ),
    },
    ["purpose", "submitLabel", "successMessage", "privacyHref"],
  ),
  children: "any",
  example: {
    props: {
      purpose: "contact",
      submitLabel: "Send message",
      successMessage: "Thanks, we answer within two days.",
      privacyHref: "/privacy",
    },
  },
  since: "1.2",
  stability: "experimental",
  intent: {
    job: "contact",
    needs: [
      "let readers send a message, a question or a quote request",
      "collect RSVPs or feedback from readers",
      "let readers sign up for a newsletter, confirmed by email",
    ],
    not: "a calculator or filter that stays in the browser → its fields without a Form",
    suggestFor: [
      "ContactForm",
      "FeedbackForm",
      "QuoteForm",
      "RsvpForm",
      "Survey",
      "NewsletterSignup",
    ],
    cues: [
      "contact",
      "get in touch",
      "send us",
      "quote",
      "rsvp",
      "enquiry",
      "feedback",
      "newsletter",
      "subscribe",
    ],
  },
  docs: {
    summary:
      "A native form that posts the reader's answers to the site, which delivers them to the owner's chosen places and keeps nothing.",
    tier: "extended",
    topics: ["forms"],
    dont: [
      "Don't put a Button, Link, overlay or another Form inside a Form: it draws its own send button",
      "Don't bind a field inside a Form ({path}): write its first value; the answer is sent, not kept in the data",
      "Don't ask for passwords, card or bank details, ID numbers or sign-in codes: such a Form is refused",
      "Don't draw a consent box in a newsletter Form: the site draws it from the notice; give it one required email field and at most four fields",
    ],
    a11y: "A native form element; fields keep their labels, required and autocomplete, the send button is a native submit button, and the note a post returns to is a status (sent) or an alert (not sent). Where the site turns browser agents on (agents.webmcp), it is also a WebMCP tool a reader's agent can fill, named by its first Heading and described field by field by help or label, and the reader still sends it.",
    noJs: "Works without scripts: the browser posts the form and the site answers with the page at its sent or error note.",
  },
  slot: "form",
  strings: [
    "formPrivacy",
    "formError",
    "formBusy",
    "formOff",
    "formTrap",
    "formCheckInbox",
    "formConsent",
  ],
  parts: {
    root: { tag: "form" },
    sent: { tag: "p", role: "status" },
    error: { tag: "p", role: "alert" },
    busy: { tag: "p", role: "alert" },
    off: { tag: "p" },
    fields: { tag: "fieldset" },
    trap: { tag: "div" },
    privacy: { tag: "p" },
    consent: { tag: "label" },
    submit: { tag: "button" },
  },
});

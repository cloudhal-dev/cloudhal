/**
 * RFC-0053 §1 rule 4: words that say a form wants credentials or payment data, which Cloudhal
 * forms never collect. Stage B's form checks scan every text prop of a Form and its fields with
 * `formSensitiveWord` and refuse a hit as `form-sensitive-text`; the repair step never touches it.
 *
 * Matching is linear, and nothing builds a regex from this data (hard rule 13):
 * - **Words:** whole-word token runs after `foldLoose` (NFKC, Turkish i folded, diacritics and
 *   format characters removed, `text-fold.ts`), so "Şifre", "sifre" and "ŞİFRE" all match "şifre",
 *   and "pin" does not match "spinning".
 * - **Stems:** `indexOf` on the folded text with whitespace removed, which catches compounds
 *   ("Bankkartenpasswort", "CVV2", "IBAN-Nummer", "Şifreniz").
 *
 * Known false positive: India's "PIN code" for a postal code (the message suggests "postal code").
 * The list is versioned: bump `FORM_DENY_LIST_VERSION` with any change.
 */
import { compileWordList, foldLoose, matchedEntry, wordTokens } from "../../text-fold.ts";

export const FORM_DENY_LIST_VERSION = 1;

/** Whole words or word runs, by language (en, tr, de, fr, es, pt, it, nl). */
export const FORM_DENY_WORDS: readonly string[] = [
  // en
  "password",
  "passcode",
  "pin",
  "card number",
  "credit card",
  "debit card",
  "cvv",
  "cvc",
  "security code",
  "iban",
  "ssn",
  "social security number",
  "otp",
  "one time code",
  "one time password",
  "verification code",
  "sign in",
  "log in",
  "login",
  // tr
  "şifre",
  "parola",
  "kart numarası",
  "kredi kartı",
  "tc kimlik",
  "kimlik numarası",
  "doğrulama kodu",
  "tek kullanımlık kod",
  "giriş yap",
  "oturum aç",
  // de
  "passwort",
  "kennwort",
  "kartennummer",
  "kreditkarte",
  "bestätigungscode",
  "einmalcode",
  "anmelden",
  // fr
  "mot de passe",
  "numéro de carte",
  "carte bancaire",
  "carte de crédit",
  "code de vérification",
  "se connecter",
  // es
  "contraseña",
  "número de tarjeta",
  "tarjeta de crédito",
  "código de verificación",
  "iniciar sesión",
  // pt
  "senha",
  "número do cartão",
  "cartão de crédito",
  "código de verificação",
  "iniciar sessão",
  // it
  "numero della carta",
  "carta di credito",
  "codice di verifica",
  "accedi",
  // nl
  "wachtwoord",
  "kaartnummer",
  "creditcard",
  "verificatiecode",
  "inloggen",
  "aanmelden",
];

/**
 * Stems found anywhere in the folded, space-free text. `sifre` (from "şifre") joins RFC-0053's
 * list because Turkish suffixes words ("Şifreniz", "şifrenizi"), which whole-word matching misses.
 */
export const FORM_DENY_STEMS: readonly string[] = [
  "passw",
  "kennw",
  "kreditkart",
  "cvv",
  "iban",
  "sifre",
];

/** Each compiled entry, mapped back to the list's own spelling for the message. */
const SPELLING = new Map(FORM_DENY_WORDS.map((w) => [compileWordList([foldLoose(w)])[0] ?? [], w]));
const WORDS = [...SPELLING.keys()].filter((entry) => entry.length > 0);

/** The deny-listed word or stem a text contains, as the list spells it; undefined when none. */
export function formSensitiveWord(text: string): string | undefined {
  const loose = foldLoose(text);
  const entry = matchedEntry(wordTokens(loose), WORDS);
  if (entry) return SPELLING.get(entry);
  const joined = loose.replace(/\s/g, "");
  return FORM_DENY_STEMS.find((stem) => joined.includes(stem));
}

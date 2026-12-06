/**
 * Data for the `agent` check group (RFC-0056 §2), interpolated into the in-page part
 * (`checks/agent.ts`) as JSON. The autocomplete lists are HTML's (WHATWG, "Autofill"): a page
 * may use any of them, and RFC-0053's closed set for reader forms is a subset (tested).
 */

/** HTML's autofill field names that take no contact type. */
export const AUTOCOMPLETE_FIELDS = [
  "name",
  "honorific-prefix",
  "given-name",
  "additional-name",
  "family-name",
  "honorific-suffix",
  "nickname",
  "username",
  "new-password",
  "current-password",
  "one-time-code",
  "organization-title",
  "organization",
  "street-address",
  "address-line1",
  "address-line2",
  "address-line3",
  "address-level4",
  "address-level3",
  "address-level2",
  "address-level1",
  "country",
  "country-name",
  "postal-code",
  "cc-name",
  "cc-given-name",
  "cc-additional-name",
  "cc-family-name",
  "cc-number",
  "cc-exp",
  "cc-exp-month",
  "cc-exp-year",
  "cc-csc",
  "cc-type",
  "transaction-currency",
  "transaction-amount",
  "language",
  "bday",
  "bday-day",
  "bday-month",
  "bday-year",
  "sex",
  "url",
  "photo",
] as const;

/** HTML's contact field names, which may follow `home`, `work`, `mobile`, `fax` or `pager`. */
export const AUTOCOMPLETE_CONTACT_FIELDS = [
  "tel",
  "tel-country-code",
  "tel-national",
  "tel-area-code",
  "tel-local",
  "tel-local-prefix",
  "tel-local-suffix",
  "tel-extension",
  "email",
  "impp",
] as const;

/** WebMCP's declarative budgets in Chrome (RFC-0056 invariant 5). */
export const TOOL_BUDGETS = { name: 30, description: 500, parameter: 150 } as const;

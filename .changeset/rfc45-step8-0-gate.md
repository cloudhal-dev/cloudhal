---
"@cloudhal/core-ts": minor
"@cloudhal/cloudflare": minor
"@cloudhal/astro-renderer": minor
"@cloudhal/api": minor
"@cloudhal/mcp-server": patch
"@cloudhal/cli": patch
---

RFC-0045 rollout step 8.0: hardening and the capability for listings and structured data by reference (see the RFC's "Amended in 8").

- **`list_field_type` (422).** A field whose type takes no operator can no longer be newly listed in `listFields`. That is a repeater, always, and a reference until listings by reference arrive (8a). Before, any field was accepted and got rows that no query could read. A type change of a listed field into one of these types is refused the same way.
- **Existing listings are kept.** A collection that already lists a repeater or a reference keeps it through unrelated writes, and bundles that hold one import as they are. `cloudhal import --dry-run` and Studio's "Listing fields" now name such fields, and Studio's picker no longer offers them.
- **`fields: 3`, defined but not reported yet.** `FieldTypeSupport.supported(siteId, version)` takes a version: `REFERENCE_TYPES_VERSION` (2, the default) for the two types, `REFERENCE_LISTINGS_VERSION` (3) for step 8. The admin Worker keeps the highest version per site Worker (`SiteConfirmations.fields` now holds numbers). The site Worker still reports `fields: 2`; the last step-8 PR raises it.
- **`reference_listings_unsupported` (409).** One gate (`references/listing-gate.ts`) refuses a reference list field, and a `contentList` condition or order on a reference field, unless the site's renderer reports 3. It runs on site writes, page writes, field operations and bundles (import, push, pull, restore). Interactive writes refuse only what they add; bundles count every use. Node and the playground (`FIELDS_SUPPORTED`) accept every version.
- **Nothing changes on Cloudflare yet.** A site Worker at 2 keeps taking reference and repeater fields; step 8's listings stay refused there until the release that enables them.

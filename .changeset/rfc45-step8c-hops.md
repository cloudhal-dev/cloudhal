---
"@cloudhal/core-contracts": minor
"@cloudhal/core-ts": minor
"@cloudhal/astro-renderer": minor
"@cloudhal/cloudflare": minor
"@cloudhal/mcp-server": patch
"@cloudhal/cli": patch
---

RFC-0045 rollout step 8c: filter by a referenced entry's field, and listings and structured data by reference enabled on Cloudflare (see the RFC's "Amended in 8c").

- **One hop through a reference:** a listing condition can name `<reference>.<field>`, as in `{"field":"venue.city","op":"eq","value":"Istanbul"}`.
  - The reference must be a listed one with one target collection. The field must be a listing field of that collection (not a reference), and its type's operators apply. The condition counts toward the four.
  - The venue that counts is the one the view shows, in the entry's language (the default language's under `default-with-notice`). On the site that means published and not gated; in Studio, the API and `list_entries`, any member that is not archived.
  - No venue means no match, `ne` and `unset` included.
  - It is answered by a join over `entry_list_values`, so a venue's edit shows in the next listing. Sorting by a referenced field is not offered.
- **Contract:** `FieldCondition.field` accepts one dot.
- **Guards:** while a section filters through a reference, unlisting, removing or retyping the target's field or the reference is refused (`list_field_in_use`), as is pointing the reference at other collections. A rename of either rewrites the condition.
- **Enabled on Cloudflare:** the site Worker now reports `fields: 3`. Once it is deployed (`cloudhal deploy`), its sites accept:
  - reference listing fields and `contentList` conditions on them (8a);
  - `ReferenceValueSource` presets (8b);
  - one-hop conditions.

  A site still served by an older site Worker answers `409 reference_listings_unsupported`. Node and the playground take them as before.
- **Not yet:** Studio's condition builder offers no one-hop fields; agents and the API write them, and Studio keeps them.

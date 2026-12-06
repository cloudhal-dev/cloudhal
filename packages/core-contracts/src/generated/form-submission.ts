/* eslint-disable */
/* biome-ignore-all lint: generated */
/**
 * GENERATED FILE — DO NOT EDIT.
 * Source: packages/core-contracts/schemas/*.schema.json  (run `pnpm gen`)
 */

/**
 * Version of this contract. Readers reject unknown versions; migrations move documents forward one version at a time.
 *
 * This interface was referenced by `FormSubmission`'s JSON-Schema
 * via the `definition` "SchemaVersion".
 */
export type SchemaVersion = 1;
/**
 * A submission's id: `fsub_` and 6–32 letters or digits.
 *
 * This interface was referenced by `FormSubmission`'s JSON-Schema
 * via the `definition` "FormSubmissionId".
 */
export type FormSubmissionId = string;
/**
 * Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.
 *
 * This interface was referenced by `FormSubmission`'s JSON-Schema
 * via the `definition` "Id".
 */
export type Id = string;
/**
 * A component's id, unique within its surface; `root` is the tree's root (RFC-0020 §1).
 *
 * This interface was referenced by `FormSubmission`'s JSON-Schema
 * via the `definition` "SurfaceComponentId".
 */
export type SurfaceComponentId = string;
/**
 * BCP 47 language tag, e.g. en, tr, en-US.
 *
 * This interface was referenced by `FormSubmission`'s JSON-Schema
 * via the `definition` "Locale".
 */
export type Locale = string;
/**
 * One answer. `personal` holds an email address or a phone number; its `value` is absent when the reader of this record may not see it (agents, people without forms:data).
 *
 * This interface was referenced by `FormSubmission`'s JSON-Schema
 * via the `definition` "FormValue".
 */
export type FormValue =
  | FormTextValue
  | FormPersonalValue
  | FormNumberValue
  | FormDateValue
  | FormChoicesValue
  | FormFlagValue;
/**
 * A field's `name` on the published Form.
 *
 * This interface was referenced by `FormSubmission`'s JSON-Schema
 * via the `definition` "FieldName".
 */
export type FieldName = string;
/**
 * The field's label on the published page when the post arrived.
 *
 * This interface was referenced by `FormSubmission`'s JSON-Schema
 * via the `definition` "FormLabel".
 */
export type FormLabel = string;
/**
 * RFC 3339 / ISO 8601 instant in UTC.
 *
 * This interface was referenced by `FormSubmission`'s JSON-Schema
 * via the `definition` "Timestamp".
 */
export type Timestamp = string;
/**
 * Monotonic per-node revision used for optimistic locking (compare-and-swap on write).
 *
 * This interface was referenced by `FormSubmission`'s JSON-Schema
 * via the `definition` "Revision".
 */
export type Revision = number;

/**
 * A reader's answer to a published Form (RFC-0053), as REST, MCP and export return it. It lives in form_submissions, outside the site graph: it never enters a snapshot, a diff, a bundle, search or the content tools, and a rollback never changes it. The values are stored sealed; the record is built from them when a reader may see it, and `assertValid("form-submission", …)` runs before every write. The browser's post is not this contract: its field set comes from the published form. There is no field for an IP address, its hash, a challenge or a key: those live in columns this contract cannot express (additionalProperties: false).
 */
export interface FormSubmission {
  schemaVersion: SchemaVersion;
  id: FormSubmissionId;
  siteId: Id;
  form: FormRef;
  /**
   * Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.
   */
  snapshotId: string;
  /**
   * The Form's purpose when the post arrived. `newsletter` is stage C's (RFC-0053 §7).
   */
  purpose: "contact" | "feedback" | "quote" | "rsvp" | "newsletter";
  locale?: Locale;
  /**
   * `new` until a person opens it; `held` for a post without proof of work (no script) and `spam` for one the site's rules caught, both kept 30 days; `unconfirmed` for a newsletter signup awaiting its double opt-in.
   */
  status: "new" | "read" | "archived" | "held" | "spam" | "unconfirmed";
  /**
   * Why the rules flagged the post. Labels never change what happens to it; only `status` does.
   *
   * @maxItems 3
   */
  labels?:
    | []
    | ["links" | "no-script" | "blocked-word"]
    | ["links" | "no-script" | "blocked-word", "links" | "no-script" | "blocked-word"]
    | [
        "links" | "no-script" | "blocked-word",
        "links" | "no-script" | "blocked-word",
        "links" | "no-script" | "blocked-word",
      ];
  /**
   * The answers, in the published form's field order, with labels copied from the published page at submission time (never from the browser).
   *
   * @maxItems 30
   */
  values: FormValue[];
  consent?: FormConsent;
  /**
   * How the post proved it came from a person: the proof-of-work challenge, Turnstile, or neither (a post without script, accepted only when the site allows it, and held).
   */
  proof: "pow" | "turnstile" | "no-script";
  /**
   * Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.
   */
  promotedTo?: string;
  createdAt: Timestamp;
  rev: Revision;
}
/**
 * Which Form was answered: the node, the surface (a page section's id or an entry body's fence id) and the Form's component id.
 *
 * This interface was referenced by `FormSubmission`'s JSON-Schema
 * via the `definition` "FormRef".
 */
export interface FormRef {
  nodeId: Id;
  surfaceId: string;
  componentId: SurfaceComponentId;
}
export interface FormTextValue {
  kind: "text";
  name: FieldName;
  label: FormLabel;
  value: string;
}
export interface FormPersonalValue {
  kind: "personal";
  name: FieldName;
  label: FormLabel;
  type: "email" | "tel";
  /**
   * Absent when the reader may not see it (agents, people without forms:data).
   */
  value?: string;
}
export interface FormNumberValue {
  kind: "number";
  name: FieldName;
  label: FormLabel;
  value: number;
}
export interface FormDateValue {
  kind: "date";
  name: FieldName;
  label: FormLabel;
  value: string;
}
export interface FormChoicesValue {
  kind: "choices";
  name: FieldName;
  label: FormLabel;
  /**
   * @maxItems 50
   */
  values: string[];
}
export interface FormFlagValue {
  kind: "flag";
  name: FieldName;
  label: FormLabel;
  value: boolean;
}
/**
 * The notice the page showed (`FormNotice.version`) and whether the reader ticked the platform's consent box.
 *
 * This interface was referenced by `FormSubmission`'s JSON-Schema
 * via the `definition` "FormConsent".
 */
export interface FormConsent {
  version: number;
  given: boolean;
}

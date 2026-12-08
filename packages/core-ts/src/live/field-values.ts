/**
 * RFC-0058 §4's live fields as data: a node's fields by `LiveFieldPath` (`title`, `summary`,
 * `seo.description`, `fields.price`), each value's hash, and the checks a `fieldSet` passes before
 * it applies. Typed fields go through RFC-0041's `checkFieldValues`; the top-level fields (title,
 * summary, SEO) through their limits in the contract's own schema, read by a small interpreter of
 * the keywords those few properties use (hard rule 6: no runtime-compiled validator). Pure, apart
 * from `valueHash`, which is WebCrypto's and so asynchronous.
 */
import type {
  ContentEntry,
  FieldDefinition,
  LiveFieldPath,
  LiveIssue,
  LiveValueHash,
  Page,
} from "@cloudhal/core-contracts";
import { ContentEntrySchema, PageSchema } from "@cloudhal/core-contracts";
import type { BlockRegistry } from "../blocks.ts";
import { checkFieldValues } from "../fields/values.ts";
import { canonicalJson, sha256Hex } from "../hash.ts";

/** A node's live fields by path; an absent path (or `null`) is a field without a value. */
export type LiveFieldValues = Readonly<Record<LiveFieldPath, unknown>>;

/** The nodes with live fields: an entry (title, summary, typed fields) or a page (title, SEO). */
export type LiveFieldNode = "entry" | "page";

/** §4, §5: SHA-256 (hex) of a value's canonical JSON; an absent value hashes as `null`. */
export const valueHash = (value: unknown): Promise<LiveValueHash> =>
  sha256Hex(canonicalJson(value === undefined ? null : value));

/** What a field's value is checked against. */
export interface FieldRules {
  node: LiveFieldNode;
  /** The entry's collection's typed field definitions (RFC-0041); none: `fields.*` stay any JSON. */
  definitions?: readonly FieldDefinition[];
  /** A translation's original: its non-localized typed fields are refused (`field_not_localized`). */
  original?: { id: string; values: Readonly<Record<string, unknown>> };
  /** Rich text directives and surfaces in typed fields are checked against it (absent: built-ins). */
  blocks?: BlockRegistry;
}

/** Why a `fieldSet` was refused: a `rejected` frame's code and issues, and the checks' words. */
export interface FieldRefusal {
  code: string;
  issues: LiveIssue[];
  messages: string[];
}

export type Schema = Record<string, unknown>;

interface TopField {
  schema: Schema;
  /** The root schema its `$ref`s resolve in. */
  root: Schema;
  required: boolean;
}

const asSchema = (s: unknown): Schema => s as Schema;

function topFields(root: Schema, names: Record<string, Schema>): Map<string, TopField> {
  const required = new Set((root.required as string[] | undefined) ?? []);
  return new Map(
    Object.entries(names).map(([name, schema]) => [
      name,
      { schema, root, required: required.has(name) },
    ]),
  );
}

const SEO = asSchema(asSchema(PageSchema.$defs).Seo);
const SEO_FIELDS = Object.fromEntries(
  Object.entries(SEO.properties as Record<string, Schema>).map(([k, s]) => [`seo.${k}`, s]),
);

/** The top-level fields of each node and their schemas, read from the contract. */
const TOP: Record<LiveFieldNode, Map<string, TopField>> = {
  entry: topFields(asSchema(ContentEntrySchema), {
    title: asSchema(ContentEntrySchema.properties.title),
    summary: asSchema(ContentEntrySchema.properties.summary),
  }),
  page: topFields(asSchema(PageSchema), {
    title: asSchema(PageSchema.properties.title),
    // SEO by its parts only (`seo.title`, `seo.description`, …): one path per value, so two
    // writers' paths never overlap.
    ...SEO_FIELDS,
  }),
};

/** The contract schemas of a node's top-level live fields (for the keyword test). */
export function topFieldSchemas(
  node: LiveFieldNode,
): ReadonlyMap<string, { schema: Schema; root: Schema }> {
  return TOP[node];
}

const patterns = new Map<string, RegExp>();
const pattern = (source: string): RegExp => {
  let re = patterns.get(source);
  if (!re) {
    re = new RegExp(source, "u");
    patterns.set(source, re);
  }
  return re;
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function resolve(schema: Schema, root: Schema): Schema | undefined {
  const ref = schema.$ref;
  if (typeof ref !== "string") return schema;
  if (!ref.startsWith("#/$defs/")) return undefined;
  return (root.$defs as Record<string, Schema> | undefined)?.[ref.slice(8)];
}

function stringIssues(schema: Schema, value: string, path: string, out: string[]): void {
  const length = [...value].length;
  const min = schema.minLength as number | undefined;
  const max = schema.maxLength as number | undefined;
  if (min !== undefined && length < min) out.push(`${path} needs at least ${min} characters`);
  else if (max !== undefined && length > max) out.push(`${path} takes at most ${max} characters`);
  // Lengths first: a contract pattern only ever sees a value within its length.
  else if (typeof schema.pattern === "string" && !pattern(schema.pattern).test(value))
    out.push(`${path} does not have the expected form`);
}

function numberIssues(schema: Schema, value: number, path: string, out: string[]): void {
  if (typeof schema.minimum === "number" && value < schema.minimum)
    out.push(`${path} is at least ${schema.minimum}`);
  if (typeof schema.maximum === "number" && value > schema.maximum)
    out.push(`${path} is at most ${schema.maximum}`);
}

/**
 * The keywords `contractIssues` checks, plus annotations it may ignore (`description`, `title`).
 * Any other keyword fails closed: the field is refused rather than let a rule it cannot check
 * through, so a contract change never weakens the room's check against the store's
 * (`test/live-field-register.test.ts` walks every live field's schema against this list).
 */
export const CHECKED_KEYWORDS: ReadonlySet<string> = new Set([
  "type",
  "minLength",
  "maxLength",
  "pattern",
  "minimum",
  "maximum",
  "required",
  "properties",
  "additionalProperties",
  "$ref",
  "description",
  "title",
]);

/** A keyword of `schema` this interpreter does not check, if any. */
export function uncheckedKeyword(schema: Schema): string | undefined {
  for (const key of Object.keys(schema)) if (!CHECKED_KEYWORDS.has(key)) return key;
  // Only `false` is checked; `true` or a schema for extra properties is a rule it cannot apply.
  if ("additionalProperties" in schema && schema.additionalProperties !== false)
    return "additionalProperties";
  return undefined;
}

/**
 * The contract's keywords on the top-level fields (`type`, lengths, `pattern`, bounds, `required`,
 * `properties`, `additionalProperties: false`, local `$ref`), interpreted; nothing compiled. A
 * schema with any other keyword refuses every value (`CHECKED_KEYWORDS`).
 */
function contractIssues(schema: Schema, value: unknown, root: Schema, path: string): string[] {
  const out: string[] = [];
  const s = resolve(schema, root);
  if (!s) return [`${path} has no schema here`];
  // The referring schema's own keywords count too (a `$ref` with sibling rules).
  if (uncheckedKeyword(schema) !== undefined || uncheckedKeyword(s) !== undefined)
    return [`${path} has a rule a live field cannot check`];
  switch (s.type) {
    case "string":
      if (typeof value !== "string") out.push(`${path} is a string`);
      else stringIssues(s, value, path, out);
      break;
    case "boolean":
      if (typeof value !== "boolean") out.push(`${path} is true or false`);
      break;
    case "integer":
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value)) out.push(`${path} is a number`);
      else if (s.type === "integer" && !Number.isInteger(value))
        out.push(`${path} is a whole number`);
      else numberIssues(s, value, path, out);
      break;
    case "object":
      if (!isRecord(value)) out.push(`${path} is an object`);
      else out.push(...objectIssues(s, value, root, path));
      break;
    default:
      out.push(`${path} has a type a live field does not take`);
  }
  return out;
}

function objectIssues(
  s: Schema,
  value: Record<string, unknown>,
  root: Schema,
  path: string,
): string[] {
  const out: string[] = [];
  const props = (s.properties as Record<string, Schema> | undefined) ?? {};
  for (const key of (s.required as string[] | undefined) ?? [])
    if (!Object.hasOwn(value, key)) out.push(`${path}.${key} is required`);
  for (const [key, v] of Object.entries(value)) {
    const prop = Object.hasOwn(props, key) ? props[key] : undefined;
    if (prop) out.push(...contractIssues(prop, v, root, `${path}.${key}`));
    else if (s.additionalProperties === false) out.push(`${path}.${key} is not a property`);
  }
  return out;
}

const refusal = (code: string, field: string, messages: string[]): FieldRefusal => ({
  code,
  issues: [{ code, field }],
  messages,
});

/** The typed field values (`fields.<key>` paths) among a node's live fields. */
function typedValues(values: LiveFieldValues): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [path, v] of Object.entries(values))
    if (path.startsWith("fields.") && v !== null && v !== undefined) out[path.slice(7)] = v;
  return out;
}

function typedFieldRefusal(
  field: string,
  value: unknown,
  rules: FieldRules,
  current: LiveFieldValues,
): FieldRefusal | undefined {
  const key = field.slice(7);
  const previous = typedValues(current);
  const values = { ...previous };
  if (value === null) delete values[key];
  else values[key] = value;
  const found = checkFieldValues(rules.definitions ?? [], {
    values,
    previous,
    original: rules.original,
    blocks: rules.blocks,
  });
  const first = found[0];
  if (!first) return undefined;
  return {
    code: first.code,
    issues: found.map((i) => ({ code: i.code, field })),
    messages: found.map((i) => i.message),
  };
}

/**
 * Why setting `field` to `value` is refused, or `undefined` when it may apply. `current` holds the
 * node's other live fields (the typed fields' byte cap and reference count read them all).
 */
export function fieldRefusal(
  field: LiveFieldPath,
  value: unknown,
  rules: FieldRules,
  current: LiveFieldValues,
): FieldRefusal | undefined {
  const parts = field.split(".");
  if (rules.node === "entry" && parts.length === 2 && parts[0] === "fields")
    return typedFieldRefusal(field, value, rules, current);
  const top = TOP[rules.node].get(field);
  if (!top) return refusal("unknown_field", field, [`${field} is not a live field of this node`]);
  if (value === null)
    return top.required
      ? refusal("invalid_value", field, [`${field} cannot be cleared`])
      : undefined;
  const messages = contractIssues(top.schema, value, top.root, field);
  return messages.length ? refusal("invalid_value", field, messages) : undefined;
}

const isPage = (node: ContentEntry | Page): node is Page => "sections" in node;

/** A node's live fields by path, as the store holds them. */
export function liveFieldsOf(node: ContentEntry | Page): Record<LiveFieldPath, unknown> {
  const out: Record<LiveFieldPath, unknown> = { title: node.title };
  if (isPage(node)) {
    for (const [k, v] of Object.entries(node.seo ?? {})) out[`seo.${k}`] = v;
    return out;
  }
  if (node.summary !== undefined) out.summary = node.summary;
  for (const [k, v] of Object.entries(node.fields ?? {})) out[`fields.${k}`] = v;
  return out;
}

function setIn(
  record: Record<string, unknown> | undefined,
  key: string,
  value: unknown,
): Record<string, unknown> {
  const next = { ...(record ?? {}) };
  if (value === null || value === undefined) delete next[key];
  else next[key] = value;
  return next;
}

/** `node` with `values` written into it (`null` removes a value), for a checkpoint's write. */
export function withLiveFields<T extends ContentEntry | Page>(node: T, values: LiveFieldValues): T {
  const out: Record<string, unknown> = { ...node };
  for (const [path, value] of Object.entries(values)) {
    const dot = path.indexOf(".");
    if (dot === -1) {
      if (value === null || value === undefined) delete out[path];
      else out[path] = value;
      continue;
    }
    const head = path.slice(0, dot);
    const next = setIn(
      out[head] as Record<string, unknown> | undefined,
      path.slice(dot + 1),
      value,
    );
    if (Object.keys(next).length === 0 && head === "seo") delete out[head];
    else out[head] = next;
  }
  return out as T;
}

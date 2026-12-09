/**
 * Steps from their JSON (RFC-0058 §4): what a client does with the `bodySteps` and `accepted`
 * frames' steps, and what a runtime's tests build batches from without ProseMirror of their own.
 */
import type { Schema } from "@tiptap/pm/model";
import { Step } from "@tiptap/pm/transform";
import { bodySchema } from "../schema.ts";

/** `json` as steps of the body schema (or `schema`); throws on a step that does not parse. */
export function stepsFromJSON(json: readonly unknown[], schema: Schema = bodySchema()): Step[] {
  return json.map((step) => Step.fromJSON(schema, step));
}

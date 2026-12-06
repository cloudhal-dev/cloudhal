/**
 * RFC-0057 §6 (and RFC-0053's `forms_off`): whether a publish that adds or changes reader Forms
 * can go live with the site's form settings as they are. Forms off, or a Form no destination
 * names, is a refusal only a person can fix ("Needs a person"): the MCP publish gate and the REST
 * publish both ask this before anyone is asked to approve.
 */
import type { FormRef } from "@cloudhal/core-contracts";
import { destinationsFor } from "./destinations.ts";
import type { FormSettings } from "./settings.ts";

/** What the publish rule reads: the settings row (or its defaults). */
export interface FormSettingsReader {
  settings(siteId: string): Promise<FormSettings>;
}

export interface FormsPublishProblem {
  /** `forms_off`: the site's forms are off. `forms_no_destination`: no destination names them. */
  readonly code: "forms_off" | "forms_no_destination";
  /** The Forms the refusal is about. */
  readonly forms: readonly FormRef[];
}

/** The refusal for publishing `forms` under `settings`, or `undefined` when they can go live. */
export function formsPublishProblem(
  settings: Pick<FormSettings, "enabled" | "destinations">,
  forms: readonly FormRef[],
): FormsPublishProblem | undefined {
  if (forms.length === 0) return undefined;
  if (!settings.enabled) return { code: "forms_off", forms };
  const orphans = forms.filter((f) => destinationsFor(settings.destinations, f).length === 0);
  return orphans.length > 0 ? { code: "forms_no_destination", forms: orphans } : undefined;
}

/**
 * #546: rotating `CLOUDHAL_FORMS_KEY` on self-host. The new secret goes into `CLOUDHAL_FORMS_KEY`,
 * the old one into `CLOUDHAL_FORMS_KEY_PREVIOUS` (or its `_FILE`), and `CLOUDHAL_FORMS_KEY_VERSION`
 * is raised by one (2 on the first rotation). Both Workers get them only when set, so an
 * installation that never rotates sees no change: the previous key through `fromEnvironment`, as
 * every secret, the version as text. The admin Worker's hourly `forms.reseal` job then seals the
 * stored secrets again under the new key; once it logs that nothing is left, the previous key can
 * go (docs/guides/forms.md).
 */
import type { Env } from "./settings.ts";

export interface FormsKeySettings {
  /** `CLOUDHAL_FORMS_KEY_PREVIOUS` is set. */
  readonly previous: boolean;
  /** `CLOUDHAL_FORMS_KEY_VERSION`, checked. */
  readonly version: string | undefined;
}

const MIN_KEY = 32;
const VERSION = /^[1-9][0-9]{0,5}$/;

/** The rotation settings; `problems` collects what is wrong. */
export function readFormsKeySettings(env: Env, problems: string[]): FormsKeySettings {
  const previous = env.CLOUDHAL_FORMS_KEY_PREVIOUS?.trim() ?? "";
  const version = env.CLOUDHAL_FORMS_KEY_VERSION?.trim() || undefined;
  if (version !== undefined && !VERSION.test(version))
    problems.push("CLOUDHAL_FORMS_KEY_VERSION must be a whole number from 1 to 999999");
  if (previous !== "") {
    if (previous.length < MIN_KEY)
      problems.push(`CLOUDHAL_FORMS_KEY_PREVIOUS must be at least ${MIN_KEY} characters`);
    if ((env.CLOUDHAL_FORMS_KEY ?? "").length < MIN_KEY)
      problems.push("CLOUDHAL_FORMS_KEY_PREVIOUS needs CLOUDHAL_FORMS_KEY, the new key");
    if (version === undefined || Number(version) < 2)
      problems.push(
        "CLOUDHAL_FORMS_KEY_PREVIOUS needs CLOUDHAL_FORMS_KEY_VERSION, 2 or more (one more than before)",
      );
  }
  return { previous: previous !== "", version };
}

/** The bindings both Workers get for a rotated key (none when nothing is set). */
export function formsKeyBindings(k: FormsKeySettings): string[] {
  return [
    ...(k.previous
      ? [`(name = "CLOUDHAL_FORMS_KEY_PREVIOUS", fromEnvironment = "CLOUDHAL_FORMS_KEY_PREVIOUS")`]
      : []),
    ...(k.version
      ? [`(name = "CLOUDHAL_FORMS_KEY_VERSION", text = ${JSON.stringify(k.version)})`]
      : []),
  ];
}

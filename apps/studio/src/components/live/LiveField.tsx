/**
 * A field of an editor in its live room (RFC-0058 §4, §8; phase C6a). `LiveField` wraps one
 * field's control: focus inside it reports the field (`data-live-field`, `useFocusPresence`), a
 * small stack beside its label shows who else is in it, and while the editor edits live it shows
 * a `field_moved` conflict — the value someone else set and who, with "Keep mine" and "Use
 * theirs" — and a value the room refused. Outside `LiveFields` (no room) it is the control alone.
 * A field in `changed` ("changed since your last visit", phase E5) gets a "Changed" `Badge` there
 * too, before the stack, until the editor clears the set.
 */
import { Badge, Banner, PresenceStack, Tooltip } from "@cloudhal/ui";
import { Warning, WarningCircle } from "@phosphor-icons/react";
import { createContext, type ReactNode, useContext } from "react";
import type { MessageParams } from "../../i18n/generated/params.ts";
import { useT } from "../../i18n/index.tsx";
import { canonicalJson } from "../../lib/live-hash.ts";
import { byActor, others } from "../../lib/live-presence.ts";
import type { LiveRoomState } from "../../lib/use-live.ts";
import type { LiveDoc } from "../../lib/use-live-doc.ts";
import { usePresenceWords } from "./usePresenceWords.ts";

interface LiveFieldsValue {
  room: LiveRoomState;
  self: string | undefined;
  doc: Pick<LiveDoc<unknown>, "editing" | "conflicts" | "refusal" | "keepMine" | "useTheirs">;
  /** The fields changed since the person's last visit (phase E5). */
  changed?: ReadonlySet<string>;
}

const LiveFieldsContext = createContext<LiveFieldsValue | undefined>(undefined);

/** The editor's room and live document, for the `LiveField`s inside. */
export function LiveFields({ children, ...value }: LiveFieldsValue & { children: ReactNode }) {
  return <LiveFieldsContext.Provider value={value}>{children}</LiveFieldsContext.Provider>;
}

const SHOWN = new Set(["live", "reconnecting", "offline"]);
/** A conflict's value in words is cut after this many characters. */
const VALUE_CHARS = 140;

export function LiveField({ field, children }: { field: string; children: ReactNode }) {
  const live = useContext(LiveFieldsContext);
  const shown = live !== undefined && SHOWN.has(live.room.status);
  const changed = live?.changed?.has(field) === true;
  return (
    <div className="relative grid min-w-0 gap-2" data-live-field={field}>
      {children}
      {(changed || shown) && (
        <span className="absolute end-0 top-0 flex items-center gap-1.5">
          {changed && <FieldChanged field={field} />}
          {live && shown && <FieldPresence live={live} field={field} />}
        </span>
      )}
      {live && shown && <FieldLive live={live} field={field} />}
    </div>
  );
}

/** "Changed" beside the label: the field changed since the person's last visit. */
function FieldChanged({ field }: { field: string }) {
  const t = useT("presence");
  return (
    <Tooltip
      content={t("presence.seen.changedHint")}
      render={
        <span className="inline-flex" data-field-changed={field}>
          <Badge variant="info">{t("presence.seen.changed")}</Badge>
        </span>
      }
    />
  );
}

/** Who else is in the field. */
function FieldPresence({ live, field }: { live: LiveFieldsValue; field: string }) {
  const { t, members, more } = usePresenceWords();
  const here = byActor(others(live.room.presence, live.self)).filter((p) => p.at.field === field);
  if (here.length === 0) return null;
  return (
    <span className="inline-flex" data-field-presence={field}>
      <PresenceStack
        size="sm"
        max={3}
        label={t("presence.fields.inField")}
        members={members(here)}
        more={more}
      />
    </span>
  );
}

/** A conflict over the field, or a value the room refused. */
function FieldLive({ live, field }: { live: LiveFieldsValue; field: string }) {
  const { t } = usePresenceWords();
  const conflict = live.doc.editing ? live.doc.conflicts.find((c) => c.field === field) : undefined;
  const refused = live.doc.editing ? live.doc.refusal(field) : undefined;
  return (
    <>
      {conflict && (
        <div role="alert" data-field-moved={field}>
          <Banner
            variant="alert"
            size="sm"
            icon={<Warning weight="fill" />}
            title={t("presence.fields.movedTitle", { name: conflict.by.name })}
            description={t("presence.fields.movedValue", {
              value: valueText(conflict.value, t("presence.fields.empty")),
            })}
            action={
              <>
                <Banner.Action variant="secondary" onClick={() => live.doc.keepMine(field)}>
                  {t("presence.fields.keepMine")}
                </Banner.Action>
                <Banner.Action onClick={() => live.doc.useTheirs(field)}>
                  {t("presence.fields.useTheirs")}
                </Banner.Action>
              </>
            }
          />
        </div>
      )}
      {refused && !conflict && (
        <Banner
          variant="error"
          size="sm"
          icon={<WarningCircle weight="fill" />}
          description={t("presence.fields.refused", {
            code: refused as MessageParams["presence.fields.refused"]["code"],
          })}
          data-field-refused={field}
        />
      )}
    </>
  );
}

/** A field's value in a line: text as it is, anything else as compact JSON, cut when long. */
export function valueText(value: unknown, empty: string): string {
  const text =
    value === null || value === undefined || value === ""
      ? empty
      : typeof value === "string"
        ? value
        : canonicalJson(value);
  return text.length > VALUE_CHARS ? `${text.slice(0, VALUE_CHARS - 1)}…` : text;
}

/**
 * A page change the live room refused (RFC-0058 §4, phase C6a): shown on its section with the
 * pointer the room named, until dismissed. The change itself already left the editor.
 */
import { Banner, Text } from "@cloudhal/ui";
import { WarningCircle } from "@phosphor-icons/react";
import type { MessageParams } from "../../i18n/generated/params.ts";
import { useT } from "../../i18n/index.tsx";
import type { PatchRefusal } from "../../lib/live-page.ts";

/** A code the words have no case for falls to the message's `other`. */
type Code = MessageParams["presence.patches.refused"]["code"];

export function PatchRefusals({
  refusals,
  onDismiss,
}: {
  refusals: readonly PatchRefusal[];
  onDismiss: (id: string) => void;
}) {
  const t = useT("presence");
  if (refusals.length === 0) return null;
  return (
    <div className="grid gap-2" role="alert">
      {refusals.map((r) => (
        <Banner
          key={r.id}
          variant="error"
          size="sm"
          icon={<WarningCircle weight="fill" />}
          title={t("presence.patches.refusedTitle")}
          description={
            <span className="flex flex-wrap items-baseline gap-x-2">
              {t("presence.patches.refused", { code: r.code as Code })}
              {r.pointer && (
                <Text variant="mono-secondary" as="span">
                  {r.pointer}
                </Text>
              )}
            </span>
          }
          action={
            <Banner.Action variant="ghost" onClick={() => onDismiss(r.id)}>
              {t("presence.patches.dismiss")}
            </Banner.Action>
          }
          data-patch-refused={r.sectionId}
        />
      ))}
    </div>
  );
}

/**
 * The words of live presence (RFC-0058 §3, §8): who each chip is, what they are doing and, for an
 * agent, whom it acts for and its mode (always shown); the "+n" chip; people's initials, never an
 * email. Read with `useT("presence")`, loaded with the routes that show presence.
 */
import type { LivePresence } from "@cloudhal/core-contracts";
import type { PresenceMember } from "@cloudhal/ui";
import { useCallback } from "react";
import { listOf, type TFunction, useT } from "../../i18n/index.tsx";
import { initials } from "../../lib/initials.ts";
import { stateOf } from "../../lib/live-presence.ts";

export type PresenceT = TFunction<"presence">;

/** "Ada Lovelace · Editing", "Claude for Ada Lovelace · Auto · Editing". */
export function presenceLabel(t: PresenceT, p: LivePresence): string {
  const activity = t(`presence.activity.${p.activity}`);
  const name = p.actor.name;
  if (p.actor.kind !== "agent") return t("presence.person", { name, activity });
  const mode = p.actor.mode ? t(`agents.modes.names.${p.actor.mode}`) : "";
  const principal = p.actor.principal?.name ?? p.actor.principal?.id;
  return principal
    ? t("presence.agent", { name, principal, mode, activity })
    : t("presence.agentNoPrincipal", { name, mode, activity });
}

export function memberOf(t: PresenceT, p: LivePresence): PresenceMember {
  const agent = p.actor.kind === "agent";
  return {
    id: p.actor.id,
    kind: agent ? "agent" : "person",
    ...(agent ? {} : { initials: initials(p.actor.name) }),
    color: p.actor.color,
    label: presenceLabel(t, p),
    state: stateOf(p.activity),
  };
}

/** The stack's members and its "+n" words, in the Studio language. */
export function usePresenceWords() {
  const t = useT("presence");
  const members = useCallback(
    (entries: readonly LivePresence[]) => entries.map((p) => memberOf(t, p)),
    [t],
  );
  const more = useCallback(
    (hidden: readonly PresenceMember[]) => ({
      text: t("presence.more", { count: hidden.length }),
      label: t("presence.moreLabel", {
        count: hidden.length,
        names: listOf(hidden.map((m) => m.label)),
      }),
    }),
    [t],
  );
  return { t, members, more };
}

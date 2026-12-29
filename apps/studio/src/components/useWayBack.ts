/**
 * How the signed-in person gets back in without their passkeys and without a password (RFC-0060
 * P2, P5), in words: it depends on whether they are the Owner, on mail and on Administrators.
 */
import { useQuery } from "@tanstack/react-query";
import { useT } from "../i18n/index.tsx";
import { api } from "../lib/api.ts";
import {
  administratorsIn,
  OWNER_TRANSFER_COMMAND,
  sendsMail,
  type WayBack,
  wayBack,
} from "../lib/passwordless.ts";
import { useMe, useMembers } from "./useMe.ts";
import { useCurrentSession } from "./usePasskeys.ts";

export interface WayBackInfo {
  readonly owner: boolean;
  /** Absent until everything it depends on is known. */
  readonly kind: WayBack | undefined;
  readonly text: string | undefined;
  readonly error: unknown;
  retry(): void;
}

export function useWayBack(): WayBackInfo {
  const t = useT("passwordless");
  const instance = useQuery({ queryKey: ["instance"], queryFn: api.instance, retry: false });
  const me = useMe();
  const session = useCurrentSession();
  const owner = me.data?.role === "owner";
  const mail = sendsMail(instance.data);
  // Only an Owner without mail depends on who else is an Administrator.
  const asksMembers = owner && instance.isSuccess && !mail;
  const members = useMembers(asksMembers);
  const parts = [instance, me, session, ...(asksMembers ? [members] : [])];
  const known = parts.every((q) => q.data !== undefined && q.data !== null);
  const kind = known
    ? wayBack({ owner, mail, administrators: administratorsIn(members.data ?? []) })
    : undefined;
  const forgot = t("forgotPassword.link");
  const email = session.data?.user.email ?? "";
  return {
    owner,
    kind,
    text:
      kind &&
      t(`passwordless.wayBack.${kind}`, { forgot, email, command: OWNER_TRANSFER_COMMAND }),
    error: known ? undefined : parts.find((q) => q.error)?.error,
    retry: () => {
      for (const q of parts) if (q.error) void q.refetch();
    },
  };
}

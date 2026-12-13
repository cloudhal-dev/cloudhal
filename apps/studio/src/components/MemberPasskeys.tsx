/**
 * Team: an Administrator's "Remove passkeys" (RFC-0060 §2), the answer to a lost or stolen device
 * (the rank rule of removal; the server counts and audits). It needs the count the members list
 * carries for `members:manage`; the reset-link dialog shows the same count (§4).
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useT } from "../i18n/index.tsx";
import { api, type Member } from "../lib/api.ts";
import { apiErrorText } from "../lib/api-errors.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { useRankMessage } from "./MemberDialogs.tsx";
import { useToast } from "./Toast.ts";
import { MEMBERS_KEY } from "./useMe.ts";

/** Whether the row menu offers "Remove passkeys…": the list counted them and there are some. */
export const hasPasskeys = (m: Member) => (m.passkeys ?? 0) > 0;

export function RemoveMemberPasskeysDialog({
  member: current,
  onClose,
}: {
  member: Member | undefined;
  onClose: () => void;
}) {
  const t = useT("passkeys");
  const qc = useQueryClient();
  const toast = useToast();
  const rankMessage = useRankMessage();
  // Keeps the name and count on screen while the dialog closes.
  const [last, setLast] = useState(current);
  const remove = useMutation({
    mutationFn: (userId: string) => api.passkeys.removeForMember(userId),
    onSuccess: async (result) => {
      onClose();
      toast.success(t("passkeys.members.removed", { count: result.removed }));
      await qc.invalidateQueries({ queryKey: MEMBERS_KEY });
    },
  });
  useEffect(() => {
    if (!current) return;
    setLast(current);
    remove.reset();
  }, [current?.userId]);
  const member = current ?? last;
  return (
    <ConfirmDialog
      open={current !== undefined}
      onOpenChange={(open) => !open && onClose()}
      title={t("passkeys.members.removeTitle", { name: member?.name ?? "" })}
      description={t("passkeys.members.removeDescription", { count: member?.passkeys ?? 0 })}
      detail={member?.email}
      confirmLabel={t("passkeys.members.removeConfirm")}
      busy={remove.isPending}
      error={remove.error && (rankMessage(remove.error) ?? apiErrorText(t, remove.error))}
      onConfirm={() => member && remove.mutate(member.userId)}
    />
  );
}

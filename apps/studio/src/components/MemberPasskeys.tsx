/**
 * Team: an Administrator's "Remove passkeys" (RFC-0060 §2), the answer to a lost or stolen device
 * (the rank rule of removal; the server counts and audits). A member without a password is signed
 * out by it and left with no way in, so the server answers with a one-time reset link, which the
 * dialog then shows (P3). It needs the count the members list carries for `members:manage`; the
 * reset-link dialog shows the same count (§4).
 */
import { Banner, DirectionalIcon, LayerDialog, Text } from "@cloudhal/ui";
import { EnvelopeSimple, LinkSimple, SignOut, WarningCircle } from "@phosphor-icons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useT } from "../i18n/index.tsx";
import { api, type Member } from "../lib/api.ts";
import { apiErrorText } from "../lib/api-errors.ts";
import { Consequence, useLast, useRankMessage } from "./MemberDialogs.tsx";
import { ResetLinkReveal } from "./ResetLinkReveal.tsx";
import { useToast } from "./Toast.ts";
import { MEMBERS_KEY } from "./useMe.ts";

type Removal = Awaited<ReturnType<typeof api.passkeys.removeForMember>>;

/** Whether the row menu offers "Remove passkeys…": the list counted them and there are some. */
export const hasPasskeys = (m: Member) => (m.passkeys ?? 0) > 0;

export function RemoveMemberPasskeysDialog({
  member: current,
  onClose,
}: {
  member: Member | undefined;
  onClose: () => void;
}) {
  const t = useT("passkeys", "passwordless");
  const qc = useQueryClient();
  const toast = useToast();
  const rankMessage = useRankMessage();
  const member = useLast(current);
  // The server decides, not the list: a password turned off a moment ago still gets its link.
  const [link, setLink] = useState<Removal["resetLink"]>();
  const remove = useMutation({
    mutationFn: (userId: string) => api.passkeys.removeForMember(userId),
    onSuccess: async (result) => {
      if (result.resetLink) setLink(result.resetLink);
      else {
        onClose();
        toast.success(t("passkeys.members.removed", { count: result.removed }));
      }
      await qc.invalidateQueries({ queryKey: MEMBERS_KEY });
    },
  });
  useEffect(() => {
    setLink(undefined);
    if (current) remove.reset();
  }, [current?.userId]);
  const name = member?.name ?? "";
  const count = member?.passkeys ?? 0;
  const describe = member?.passwordless
    ? t("passwordless.members.remove", { count })
    : t("passkeys.members.removeDescription", { count });
  return (
    <LayerDialog.Alert
      open={current !== undefined}
      onOpenChange={(open) => !open && onClose()}
      dismissDisabled={remove.isPending}
    >
      <LayerDialog.Content size={link ? "base" : "sm"} closeLabel={t("common.close")}>
        <LayerDialog.Title>
          {link
            ? t("passwordless.members.revealTitle")
            : t("passkeys.members.removeTitle", { name })}
        </LayerDialog.Title>
        <LayerDialog.Description>
          {link ? t("passwordless.members.reveal", { name }) : describe}
        </LayerDialog.Description>
        <LayerDialog.Body>
          {link ? (
            <ResetLinkReveal link={link}>
              <Consequence icon={<EnvelopeSimple size={16} />}>
                {link.mailed
                  ? t("passwordless.members.mailed", { email: member?.email ?? name })
                  : t("passwordless.members.notMailed", { name })}
              </Consequence>
            </ResetLinkReveal>
          ) : (
            <div className="grid gap-4" data-testid="remove-passkeys">
              {member?.email && <Text variant="secondary">{member.email}</Text>}
              {member?.passwordless && (
                <div className="grid gap-2">
                  <Consequence icon={<DirectionalIcon icon={SignOut} size={16} />}>
                    {t("members.remove.signOut")}
                  </Consequence>
                  <Consequence icon={<LinkSimple size={16} />}>
                    {t("passwordless.members.removeLink")}
                  </Consequence>
                </div>
              )}
              {remove.error && (
                <Banner
                  variant="error"
                  size="sm"
                  icon={<WarningCircle weight="fill" />}
                  title={t("errors.title")}
                  description={rankMessage(remove.error) ?? apiErrorText(t, remove.error)}
                />
              )}
            </div>
          )}
        </LayerDialog.Body>
        <LayerDialog.Actions dismissLabel={link ? t("common.close") : t("common.cancel")}>
          {link ? (
            <LayerDialog.Actions.Primary onClick={onClose}>
              {t("members.reset.done")}
            </LayerDialog.Actions.Primary>
          ) : (
            <LayerDialog.Actions.Primary
              variant="destructive"
              loading={remove.isPending}
              onClick={() => member && remove.mutate(member.userId)}
            >
              {t("passkeys.members.removeConfirm")}
            </LayerDialog.Actions.Primary>
          )}
        </LayerDialog.Actions>
      </LayerDialog.Content>
    </LayerDialog.Alert>
  );
}

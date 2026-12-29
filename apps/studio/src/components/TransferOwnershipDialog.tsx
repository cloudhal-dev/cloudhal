import { Banner, InsetPanel, LayerDialog, SkeletonLine, TransitionArrow } from "@cloudhal/ui";
import { Crown, Fingerprint, Key, ShieldWarning, WarningCircle } from "@phosphor-icons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useT } from "../i18n/index.tsx";
import { api, errorCode, type Member } from "../lib/api.ts";
import { passkeyProblem } from "../lib/passkeys.ts";
import { Consequence, MemberIdentity, useLast, useRankMessage } from "./MemberDialogs.tsx";
import { PasswordField } from "./PasswordField.tsx";
import { RoleBadge } from "./Roles.tsx";
import { useToast } from "./Toast.ts";
import { MEMBERS_KEY } from "./useMe.ts";
import { usePasskeyProof } from "./usePasskeyProof.ts";
import { PASSKEYS_KEY, passkeyErrorText, useAccountPasskeys } from "./usePasskeys.ts";
import { stepUpErrorText } from "./useStepUp.ts";

/**
 * Transfer ownership (RFC-0005 §3): Owner only, to an Administrator, with the password re-entered,
 * or, for an Owner without one, a passkey sign-in from the last 15 minutes (RFC-0060 P6).
 * Strong words: the Owner becomes an Administrator, only the new Owner can move it back, and
 * there is exactly one Owner. `wrong_password` lands on the field; other refusals stay in the dialog.
 */
export function TransferOwnershipDialog({
  member: current,
  onOpenChange,
}: {
  member: Member | undefined;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT("passkeys", "passwordless");
  const qc = useQueryClient();
  const toast = useToast();
  const rankMessage = useRankMessage();
  const member = useLast(current);
  const [password, setPassword] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const open = current !== undefined;
  const passkeys = useAccountPasskeys(open);
  const proof = usePasskeyProof(open);
  // Unknown until the server answered: a password field is never shown to an Owner without one.
  const asked = !passkeys.isPending;
  const byPasskey = passkeys.data?.password === false;
  const transfer = useMutation({
    mutationFn: ({ userId, pw }: { userId: string; pw: string | undefined }) =>
      pw === undefined
        ? proof.run(() => api.members.transferOwnership(userId, undefined))
        : api.members.transferOwnership(userId, pw),
    onSuccess: async () => {
      onOpenChange(false);
      toast.success(
        t("members.transfer.done"),
        t("members.transfer.doneDescription", { name: member?.name ?? "" }),
      );
      await Promise.all([
        qc.invalidateQueries({ queryKey: MEMBERS_KEY }),
        qc.invalidateQueries({ queryKey: ["me"] }),
        qc.invalidateQueries({ queryKey: ["agent-keys"] }),
      ]);
    },
    // The password may have been turned off, or set, in another window.
    onError: () => qc.invalidateQueries({ queryKey: PASSKEYS_KEY }),
  });
  useEffect(() => {
    if (current) {
      setPassword("");
      setSubmitted(false);
      transfer.reset();
    } else setPassword("");
  }, [current?.userId]);
  const code = errorCode(transfer.error);
  const passwordError =
    code === "wrong_password"
      ? t("members.transfer.wrongPassword")
      : submitted && !password
        ? t("members.transfer.passwordRequired")
        : undefined;
  const submit = () => {
    setSubmitted(true);
    if (!member || !asked || transfer.isPending) return;
    if (byPasskey) transfer.mutate({ userId: member.userId, pw: undefined });
    else if (password) transfer.mutate({ userId: member.userId, pw: password });
  };
  const other =
    transfer.error && code !== "wrong_password"
      ? code === "not_administrator"
        ? t("members.transfer.notAdministrator")
        : (rankMessage(transfer.error) ??
          (byPasskey && passkeyProblem(transfer.error) === "cancelled"
            ? stepUpErrorText(t, transfer.error)
            : passkeyErrorText(t, transfer.error)))
      : undefined;
  return (
    <LayerDialog.Alert open={open} onOpenChange={onOpenChange} dismissDisabled={transfer.isPending}>
      <LayerDialog.Content size="base" closeLabel={t("common.close")}>
        <LayerDialog.Title>
          {t("members.transfer.title", { name: member?.name ?? "" })}
        </LayerDialog.Title>
        <LayerDialog.Description>{t("members.transfer.description")}</LayerDialog.Description>
        <LayerDialog.Body>
          <div className="grid gap-5" data-testid="transfer-ownership">
            <Banner
              variant="alert"
              icon={<Crown weight="fill" />}
              title={t("members.transfer.warningTitle")}
              description={t("members.transfer.warning", { name: member?.name ?? "" })}
            />
            {member && (
              <InsetPanel layout="row" label={t("members.transfer.to")}>
                <MemberIdentity member={member} size="sm" />
                <span className="flex items-center gap-1.5">
                  <RoleBadge value={member.role} tooltip={false} />
                  <TransitionArrow size={12} />
                  <RoleBadge value="owner" tooltip={false} />
                </span>
              </InsetPanel>
            )}
            <div className="grid gap-2">
              <Consequence icon={<Crown size={16} />}>
                {t("members.transfer.youBecome")}
              </Consequence>
              <Consequence icon={<Key size={16} />}>{t("members.transfer.keys")}</Consequence>
              <Consequence icon={<ShieldWarning size={16} />}>
                {t("members.transfer.onlyThey")}
              </Consequence>
            </div>
            {other && (
              <Banner
                variant="error"
                size="sm"
                icon={<WarningCircle weight="fill" />}
                title={t("members.transfer.failed")}
                description={other}
              />
            )}
            {byPasskey ? (
              proof.asks && (
                <Consequence icon={<Fingerprint size={16} />}>
                  {proof.possible
                    ? t("passwordless.members.transfer")
                    : t("passwordless.dialog.browserMissing")}
                </Consequence>
              )
            ) : asked ? (
              <PasswordField
                label={t("members.transfer.password")}
                description={t("members.transfer.passwordHint")}
                value={password}
                onValueChange={setPassword}
                error={passwordError}
                autoComplete="current-password"
                onEnter={submit}
              />
            ) : (
              <SkeletonLine minWidth={60} maxWidth={90} />
            )}
          </div>
        </LayerDialog.Body>
        <LayerDialog.Actions dismissLabel={t("common.cancel")}>
          <LayerDialog.Actions.Primary
            variant="destructive"
            loading={transfer.isPending}
            disabled={!asked || (byPasskey && !proof.possible)}
            onClick={submit}
          >
            {t("members.transfer.submit")}
          </LayerDialog.Actions.Primary>
        </LayerDialog.Actions>
      </LayerDialog.Content>
    </LayerDialog.Alert>
  );
}

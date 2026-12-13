/**
 * "Confirm it's you" (RFC-0060 §8, #797): mounted once beside the router. When an API call answers
 * `fresh_sign_in_required` (key minting, elevations, consent, member changes, approving one's own
 * agent's request…), `request` asks this dialog. **Confirm with passkey** renews the window in
 * place and the refused call is sent again; **Sign in again** signs out and comes back to this
 * page; closing it lets the call fail as it was (the screen shows the error).
 */
import { Banner, Button, DirectionalIcon, LayerDialog, Text } from "@cloudhal/ui";
import { SignIn, WarningCircle } from "@phosphor-icons/react";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n/index.tsx";
import { onFreshSignInRequired } from "../lib/api/http.ts";
import { authClient } from "../lib/auth.ts";
import { stepUpErrorText, useStepUp } from "./useStepUp.ts";

export function StepUpDialog() {
  const t = useT();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const answer = useRef<((confirmed: boolean) => void) | undefined>(undefined);
  const settle = (confirmed: boolean) => {
    answer.current?.(confirmed);
    answer.current = undefined;
    setOpen(false);
  };
  const { available, confirm } = useStepUp({ enabled: open, onConfirmed: () => settle(true) });

  useEffect(() => {
    const off = onFreshSignInRequired(
      () =>
        new Promise<boolean>((resolve) => {
          answer.current = resolve;
          confirm.reset();
          setOpen(true);
        }),
    );
    return () => {
      off();
      answer.current?.(false); // a refused call never waits on a dialog that is gone
      answer.current = undefined;
    };
  }, [confirm.reset]);

  const signInAgain = async () => {
    settle(false);
    const back = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    await authClient.signOut();
    await navigate({ to: "/login", search: { redirect: back } });
  };

  return (
    <LayerDialog.Root
      open={open}
      onOpenChange={(o) => {
        if (!o) settle(false);
      }}
      dismissDisabled={confirm.isPending}
    >
      <LayerDialog.Content size="sm" closeLabel={t("common.close")}>
        <LayerDialog.Title>{t("stepUp.title")}</LayerDialog.Title>
        <LayerDialog.Description>
          {available ? t("stepUp.description") : t("stepUp.descriptionNoPasskey")}
        </LayerDialog.Description>
        <LayerDialog.Body>
          <div className="grid gap-4" data-testid="step-up-dialog">
            {confirm.error ? (
              <Banner
                variant="error"
                size="sm"
                icon={<WarningCircle weight="fill" />}
                title={t("stepUp.failed")}
                description={stepUpErrorText(t, confirm.error)}
              />
            ) : null}
            {available && (
              <div className="grid justify-items-start gap-1.5">
                <Text variant="secondary">{t("stepUp.otherWay")}</Text>
                <Button
                  variant="secondary"
                  icon={<DirectionalIcon icon={SignIn} />}
                  disabled={confirm.isPending}
                  onClick={() => void signInAgain()}
                >
                  {t("stepUp.signInAgain")}
                </Button>
              </div>
            )}
          </div>
        </LayerDialog.Body>
        <LayerDialog.Actions dismissLabel={t("common.cancel")}>
          {available ? (
            <LayerDialog.Action loading={confirm.isPending} onClick={() => confirm.mutate()}>
              {t("stepUp.confirm")}
            </LayerDialog.Action>
          ) : (
            <LayerDialog.Action onClick={() => void signInAgain()}>
              {t("stepUp.signInAgain")}
            </LayerDialog.Action>
          )}
        </LayerDialog.Actions>
      </LayerDialog.Content>
    </LayerDialog.Root>
  );
}

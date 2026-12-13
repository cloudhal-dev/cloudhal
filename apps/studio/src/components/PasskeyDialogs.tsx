/**
 * Account › Passkeys dialogs (RFC-0060 §2): add (a name, then the browser's prompt) and rename.
 * Both ask for one name in the same frame; a `fresh_sign_in_required` answer closes the dialog
 * and hands over to the section's banner.
 */
import { Banner, Input, LayerDialog } from "@cloudhal/ui";
import { WarningCircle } from "@phosphor-icons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useT } from "../i18n/index.tsx";
import { describeUserAgent, deviceLabel } from "../lib/account.ts";
import { api, type PasskeyView } from "../lib/api.ts";
import { PASSKEY_NAME_MAX, passkeyProblem, validatePasskeyName } from "../lib/passkeys.ts";
import { useToast } from "./Toast.ts";
import { PASSKEYS_KEY, passkeyErrorText } from "./usePasskeys.ts";

function NameDialog({
  open,
  onOpenChange,
  title,
  description,
  initial,
  submitLabel,
  busy,
  error,
  failed,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  initial: string;
  submitLabel: string;
  busy: boolean;
  error: unknown;
  failed: string;
  onSubmit: (name: string) => void;
}) {
  const t = useT("passkeys");
  const [name, setName] = useState(initial);
  const [attempted, setAttempted] = useState(false);
  useEffect(() => {
    if (open) {
      setName(initial);
      setAttempted(false);
    }
  }, [open, initial]);
  const problem = attempted ? validatePasskeyName(name) : undefined;
  const submit = () => {
    setAttempted(true);
    if (validatePasskeyName(name) || busy) return;
    onSubmit(name.trim());
  };
  return (
    <LayerDialog.Root open={open} onOpenChange={onOpenChange} dismissDisabled={busy}>
      <LayerDialog.Content size="sm" closeLabel={t("common.close")}>
        <LayerDialog.Title>{title}</LayerDialog.Title>
        <LayerDialog.Description>{description}</LayerDialog.Description>
        <LayerDialog.Body>
          <div className="grid gap-4">
            <Input
              className="w-full"
              label={t("passkeys.add.name")}
              description={t("passkeys.add.nameHint", { max: PASSKEY_NAME_MAX })}
              value={name}
              onValueChange={setName}
              maxLength={PASSKEY_NAME_MAX + 20}
              error={
                problem ? t(`passkeys.nameErrors.${problem}`, { max: PASSKEY_NAME_MAX }) : undefined
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  submit();
                }
              }}
            />
            {Boolean(error) && (
              <Banner
                variant="error"
                size="sm"
                icon={<WarningCircle weight="fill" />}
                title={failed}
                description={passkeyErrorText(t, error)}
              />
            )}
          </div>
        </LayerDialog.Body>
        <LayerDialog.Actions dismissLabel={t("common.cancel")}>
          <LayerDialog.Actions.Primary loading={busy} onClick={submit}>
            {submitLabel}
          </LayerDialog.Actions.Primary>
        </LayerDialog.Actions>
      </LayerDialog.Content>
    </LayerDialog.Root>
  );
}

/** Name it (prefilled with this device, "Chrome on macOS"), then the browser's own prompt. */
export function AddPasskeyDialog({
  open,
  onOpenChange,
  onFreshSignIn,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onFreshSignIn: () => void;
}) {
  const t = useT("passkeys");
  const qc = useQueryClient();
  const toast = useToast();
  const add = useMutation({
    mutationFn: async (name: string) => {
      const { addPasskey } = await import("../lib/passkey-client.ts");
      await addPasskey(name);
      return name;
    },
    onSuccess: async (name) => {
      onOpenChange(false);
      toast.success(t("passkeys.add.added"), t("passkeys.add.addedDescription", { name }));
      await qc.invalidateQueries({ queryKey: PASSKEYS_KEY });
    },
    onError: (e) => {
      if (passkeyProblem(e) !== "fresh") return;
      onOpenChange(false);
      onFreshSignIn();
    },
  });
  useEffect(() => {
    if (open) add.reset();
  }, [open]);
  return (
    <NameDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("passkeys.add.title")}
      description={t("passkeys.add.description")}
      initial={deviceLabel(t, describeUserAgent(globalThis.navigator?.userAgent))}
      submitLabel={t("passkeys.add.continue")}
      busy={add.isPending}
      error={passkeyProblem(add.error) === "fresh" ? undefined : add.error}
      failed={t("passkeys.add.failed")}
      onSubmit={(name) => add.mutate(name)}
    />
  );
}

export function RenamePasskeyDialog({
  passkey,
  onOpenChange,
}: {
  passkey: PasskeyView | undefined;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT("passkeys");
  const qc = useQueryClient();
  const toast = useToast();
  const rename = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => api.passkeys.rename(id, name),
    onSuccess: async () => {
      onOpenChange(false);
      toast.success(t("passkeys.rename.renamed"));
      await qc.invalidateQueries({ queryKey: PASSKEYS_KEY });
    },
  });
  // Keeps the name on screen while the dialog closes.
  const [last, setLast] = useState(passkey);
  useEffect(() => {
    if (!passkey) return;
    setLast(passkey);
    rename.reset();
  }, [passkey?.id]);
  const shown = passkey ?? last;
  return (
    <NameDialog
      open={passkey !== undefined}
      onOpenChange={onOpenChange}
      title={t("passkeys.rename.title")}
      description={shown?.name ?? t("passkeys.section.unnamed")}
      initial={shown?.name ?? ""}
      submitLabel={t("passkeys.rename.save")}
      busy={rename.isPending}
      error={rename.error}
      failed={t("passkeys.rename.failed")}
      onSubmit={(name) => passkey && rename.mutate({ id: passkey.id, name })}
    />
  );
}

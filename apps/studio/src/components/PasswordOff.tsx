/**
 * Account › Password: turning the password off (RFC-0060 phase 5, P1 A). Before the person
 * confirms, the dialog says what it needs and what of that is missing, what changes, and how they
 * would get back in without their passkeys (P2, P5). It can't be confirmed while a condition is
 * known to be missing or the way back can't be told; the server checks every condition again, and
 * each of its refusals is answered here with what to do next.
 */
import {
  Banner,
  Button,
  DirectionalIcon,
  InsetPanel,
  LayerDialog,
  SkeletonLine,
  Text,
} from "@cloudhal/ui";
import {
  CheckCircle,
  Fingerprint,
  Password,
  SignOut,
  WarningCircle,
} from "@phosphor-icons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { type TFunction, useT } from "../i18n/index.tsx";
import { api, errorCode } from "../lib/api.ts";
import { canCreatePasskeys, passkeyProblem } from "../lib/passkeys.ts";
import { enoughPasskeys } from "../lib/passwordless.ts";
import { ErrorBanner } from "./ErrorBanner.tsx";
import { useToast } from "./Toast.ts";
import { MEMBERS_KEY } from "./useMe.ts";
import { type PasskeyProof, usePasskeyProof } from "./usePasskeyProof.ts";
import { PASSKEYS_KEY, passkeyErrorText, useAccountPasskeys } from "./usePasskeys.ts";
import { stepUpErrorText } from "./useStepUp.ts";
import { useWayBack, type WayBackInfo } from "./useWayBack.ts";

type T = TFunction<"passkeys" | "passwordless">;

/** What the server refused, and what to do about it. */
function refusal(t: T, error: unknown): string {
  switch (errorCode(error)) {
    case "passkeys_required":
      return t("passwordless.dialog.passkeysMissing", { synced: t("passkeys.section.synced") });
    case "owner_recovery_required":
      return t("passwordless.dialog.ownerMissing");
    case "passkeys_unavailable":
      return t("passwordless.errors.unavailable");
    case "conflict":
      return t("passwordless.errors.conflict");
  }
  const problem = passkeyProblem(error);
  if (problem === "fresh" || problem === "passkeySignIn") return t("passkeys.errors.passkeySignIn");
  return problem === "cancelled" ? stepUpErrorText(t, error) : passkeyErrorText(t, error);
}

/** The offer under the password form. Only where passkeys are on. */
export function PasswordOff() {
  const t = useT("passwordless");
  const [open, setOpen] = useState(false);
  return (
    <>
      <InsetPanel layout="row" label={t("passwordless.offer.title")}>
        <div className="grid min-w-0 flex-[1_1_14rem] gap-0.5">
          <Text bold as="span">
            {t("passwordless.offer.title")}
          </Text>
          <Text variant="secondary" size="sm" as="span">
            {t("passwordless.offer.description")}
          </Text>
        </div>
        <Button variant="secondary" onClick={() => setOpen(true)}>
          {t("passwordless.offer.open")}
        </Button>
      </InsetPanel>
      <PasswordOffDialog open={open} onOpenChange={setOpen} />
    </>
  );
}

function PasswordOffDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT("passkeys", "passwordless");
  const qc = useQueryClient();
  const toast = useToast();
  const proof = usePasskeyProof();
  const passkeys = useAccountPasskeys(true);
  const back = useWayBack();
  // The list, the members and the server's settings may all have changed under the person.
  const refresh = () =>
    Promise.all(
      [PASSKEYS_KEY, MEMBERS_KEY, ["instance"]].map((queryKey) =>
        qc.invalidateQueries({ queryKey }),
      ),
    );
  const off = useMutation({
    mutationFn: () => proof.run(api.passkeys.removePassword),
    onSuccess: async () => {
      onOpenChange(false);
      toast.success(t("passwordless.dialog.done"), t("passwordless.dialog.doneDescription"));
      await refresh();
    },
    onError: async (e) => {
      if (errorCode(e) === "password_not_set") {
        onOpenChange(false);
        toast.success(t("passwordless.errors.notSet"));
      }
      await refresh();
    },
  });
  useEffect(() => {
    if (open) off.reset();
  }, [open]);

  const enough = enoughPasskeys(passkeys.data?.items ?? [], window.location.hostname);
  const ready = enough && canCreatePasskeys() && back.kind !== undefined && back.kind !== "none";
  return (
    <LayerDialog.Alert open={open} onOpenChange={onOpenChange} dismissDisabled={off.isPending}>
      <LayerDialog.Content size="base" closeLabel={t("common.close")}>
        <LayerDialog.Title>{t("passwordless.dialog.title")}</LayerDialog.Title>
        <LayerDialog.Description>{t("passwordless.dialog.description")}</LayerDialog.Description>
        <LayerDialog.Body>
          <div className="grid gap-5" data-testid="password-off">
            <Conditions enough={enough} back={back} />
            <Changes />
            <WayBackPart back={back} />
            {off.error && (
              <div role="alert">
                <Banner
                  variant="error"
                  size="sm"
                  icon={<WarningCircle weight="fill" />}
                  title={t("passwordless.dialog.failed")}
                  description={refusal(t, off.error)}
                />
              </div>
            )}
            {ready && <Next proof={proof} />}
          </div>
        </LayerDialog.Body>
        <LayerDialog.Actions dismissLabel={t("common.cancel")}>
          <LayerDialog.Actions.Primary
            variant="destructive"
            loading={off.isPending}
            disabled={!ready}
            onClick={() => off.mutate()}
          >
            {t("passwordless.dialog.submit")}
          </LayerDialog.Actions.Primary>
        </LayerDialog.Actions>
      </LayerDialog.Content>
    </LayerDialog.Alert>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-2">
      <Text bold as="h3">
        {title}
      </Text>
      {children}
    </section>
  );
}

function Line({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      <span className="flex h-lh items-center text-kumo-subtle">{icon}</span>
      <div className="grid min-w-0 gap-0.5">{children}</div>
    </li>
  );
}

/** One condition: whether it is met by icon and, for a screen reader, by a word; else what to do. */
function Condition({ met, text, todo }: { met: boolean; text: string; todo: string }) {
  const t = useT("passwordless");
  return (
    <Line
      icon={
        met ? (
          <CheckCircle size={16} weight="fill" className="text-kumo-success" />
        ) : (
          <WarningCircle size={16} weight="fill" className="text-kumo-danger" />
        )
      }
    >
      <Text size="sm">
        <span className="sr-only">
          {met ? t("passwordless.dialog.met") : t("passwordless.dialog.missing")}{" "}
        </span>
        {text}
      </Text>
      {!met && (
        <Text size="sm" variant="secondary">
          {todo}
        </Text>
      )}
    </Line>
  );
}

function Conditions({ enough, back }: { enough: boolean; back: WayBackInfo }) {
  const t = useT("passkeys", "passwordless");
  const synced = t("passkeys.section.synced");
  return (
    <Part title={t("passwordless.dialog.needs")}>
      <ul className="grid gap-2">
        <Condition
          met={enough}
          text={t("passwordless.dialog.passkeys", { synced })}
          todo={t("passwordless.dialog.passkeysMissing", { synced })}
        />
        {!canCreatePasskeys() && (
          <Condition
            met={false}
            text={t("passwordless.dialog.browser")}
            todo={t("passwordless.dialog.browserMissing")}
          />
        )}
        {back.owner && back.kind && (
          <Condition
            met={back.kind !== "none"}
            text={t("passwordless.dialog.owner")}
            todo={t("passwordless.dialog.ownerMissing")}
          />
        )}
      </ul>
    </Part>
  );
}

function Changes() {
  const t = useT("passwordless");
  return (
    <Part title={t("passwordless.dialog.changes")}>
      <ul className="grid gap-2">
        <Line icon={<Password size={16} />}>
          <Text size="sm">{t("passwordless.dialog.stops")}</Text>
        </Line>
        <Line icon={<DirectionalIcon icon={SignOut} size={16} />}>
          <Text size="sm">
            {t("passwordless.dialog.sessions", { section: t("account.sections.sessions") })}
          </Text>
        </Line>
      </ul>
    </Part>
  );
}

/** How they would get back in. Nothing to show for an Owner with no way back: a condition says it. */
function WayBackPart({ back }: { back: WayBackInfo }) {
  const t = useT("passwordless");
  if (back.error) return <ErrorBanner size="sm" error={back.error} onRetry={back.retry} />;
  if (back.kind === "none") return null;
  return (
    <InsetPanel label={t("passwordless.wayBack.title")}>
      <Text bold as="h3">
        {t("passwordless.wayBack.title")}
      </Text>
      {back.text ? (
        <Text size="sm">{back.text}</Text>
      ) : (
        <SkeletonLine minWidth={60} maxWidth={90} />
      )}
    </InsetPanel>
  );
}

function Next({ proof }: { proof: PasskeyProof }) {
  const t = useT("passwordless");
  if (!proof.asks) return null;
  return (
    <div className="flex items-start gap-2">
      <span className="flex h-lh items-center text-kumo-subtle">
        <Fingerprint size={16} />
      </span>
      <Text variant="secondary" size="sm">
        {t("passwordless.confirmNext")}
      </Text>
    </div>
  );
}

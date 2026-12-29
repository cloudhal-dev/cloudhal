/**
 * Account › Passkeys (RFC-0060 §2, DESIGN.md §2j): the person's passkeys between Password and
 * Sessions — name, added, last used, where it works when that is another host, synced or this
 * device only — with add (where the browser has WebAuthn), rename and remove. Adding and removing
 * need a sign-in from the last 15 minutes; the server's `fresh_sign_in_required` shows the
 * sign-in banner, whose Confirm with passkey (RFC-0060 §8) carries the refused action out again.
 * Nothing here renders unless the server reports `features.passkeys`.
 */
import { Badge, Button, DropdownMenu, SectionEmpty, Table, Text, Tooltip } from "@cloudhal/ui";
import { DotsThree, Fingerprint, PencilSimple, Plus, Trash } from "@phosphor-icons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { type TFunction, useT } from "../i18n/index.tsx";
import type { PasskeyView } from "../lib/api.ts";
import { api } from "../lib/api.ts";
import { canCreatePasskeys, otherHost, passkeyProblem } from "../lib/passkeys.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { ErrorBanner } from "./ErrorBanner.tsx";
import { FreshSignInBanner } from "./FreshSignInBanner.tsx";
import { AddPasskeyDialog, RenamePasskeyDialog } from "./PasskeyDialogs.tsx";
import { RelativeTime } from "./RelativeTime.tsx";
import { SettingsSection } from "./Settings.tsx";
import { TableSkeleton } from "./TableSkeleton.tsx";
import { useToast } from "./Toast.ts";
import {
  PASSKEYS_KEY,
  passkeyErrorText,
  useAccountPasskeys,
  usePasskeysOn,
} from "./usePasskeys.ts";

type Section = { id: string; label: string };

/** The Account page's table of contents, with Passkeys before Sessions when the server has them. */
export function useAccountSections(sections: Section[]): Section[] {
  const t = useT("passkeys");
  if (!usePasskeysOn()) return sections;
  return sections.flatMap((s) =>
    s.id === "sessions" ? [{ id: "passkeys", label: t("passkeys.section.title") }, s] : [s],
  );
}

const nameOf = (t: TFunction<"passkeys">, p: PasskeyView) =>
  p.name ?? t("passkeys.section.unnamed");

function PasskeyRow({
  passkey: p,
  onRename,
  onRemove,
}: {
  passkey: PasskeyView;
  onRename: () => void;
  onRemove: () => void;
}) {
  const t = useT("passkeys");
  const host = otherHost(p, window.location.hostname);
  const name = nameOf(t, p);
  return (
    <Table.Row data-passkey-id={p.id}>
      <Table.Cell>
        <div className="grid min-w-48 gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <Fingerprint size={16} className="shrink-0 text-kumo-subtle" />
            <Text bold as="span">
              {name}
            </Text>
            <Tooltip
              content={
                p.backedUp ? t("passkeys.section.syncedHint") : t("passkeys.section.deviceOnlyHint")
              }
            >
              <span data-backed-up={p.backedUp}>
                <Badge variant={p.backedUp ? "info" : "secondary"}>
                  {p.backedUp ? t("passkeys.section.synced") : t("passkeys.section.deviceOnly")}
                </Badge>
              </span>
            </Tooltip>
          </div>
          {host && (
            <span className="ps-6">
              <Text variant="secondary" size="sm" as="span">
                {t("passkeys.section.worksOn", { host })}
              </Text>
            </span>
          )}
        </div>
      </Table.Cell>
      <Table.Cell className="whitespace-nowrap">
        {p.createdAt && <RelativeTime iso={p.createdAt} />}
      </Table.Cell>
      <Table.Cell className="whitespace-nowrap">
        {p.lastUsedAt ? (
          <RelativeTime iso={p.lastUsedAt} />
        ) : (
          <Text variant="secondary" size="sm" as="span">
            {t("passkeys.section.never")}
          </Text>
        )}
      </Table.Cell>
      <Table.Cell sticky="right" className="w-12 text-end">
        <DropdownMenu>
          <DropdownMenu.Trigger
            render={
              <Button
                variant="ghost"
                size="xs"
                shape="square"
                icon={<DotsThree weight="bold" />}
                aria-label={t("passkeys.section.menu", { name })}
              />
            }
          />
          <DropdownMenu.Content align="end">
            <DropdownMenu.Item icon={PencilSimple} onClick={onRename}>
              {t("passkeys.section.rename")}
            </DropdownMenu.Item>
            <DropdownMenu.Separator />
            <DropdownMenu.Item icon={Trash} variant="danger" onClick={onRemove}>
              {t("passkeys.section.remove")}
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu>
      </Table.Cell>
    </Table.Row>
  );
}

function PasskeyTable({
  items,
  pending,
  onRename,
  onRemove,
}: {
  items: PasskeyView[];
  pending: boolean;
  onRename: (p: PasskeyView) => void;
  onRemove: (p: PasskeyView) => void;
}) {
  const t = useT("passkeys");
  if (!pending && items.length === 0)
    return (
      <SectionEmpty
        icon={<Fingerprint size={32} className="text-kumo-inactive" />}
        title={t("passkeys.section.empty")}
        description={t("passkeys.section.emptyDescription")}
      />
    );
  return (
    <div className="overflow-x-auto">
      <Table>
        <Table.Header>
          <Table.Row>
            <Table.Head>{t("passkeys.section.columns.name")}</Table.Head>
            <Table.Head>{t("passkeys.section.columns.added")}</Table.Head>
            <Table.Head>{t("passkeys.section.columns.lastUsed")}</Table.Head>
            <Table.Head sticky="right" className="w-12">
              <span className="sr-only">{t("passkeys.section.columns.actions")}</span>
            </Table.Head>
          </Table.Row>
        </Table.Header>
        {pending ? (
          <TableSkeleton columns={4} rows={2} />
        ) : (
          <Table.Body>
            {items.map((p) => (
              <PasskeyRow
                key={p.id}
                passkey={p}
                onRename={() => onRename(p)}
                onRemove={() => onRemove(p)}
              />
            ))}
          </Table.Body>
        )}
      </Table>
    </div>
  );
}

export function PasskeysSection() {
  const on = usePasskeysOn();
  return on ? <PasskeysCard /> : null;
}

function PasskeysCard() {
  const t = useT("passkeys", "passwordless");
  const qc = useQueryClient();
  const toast = useToast();
  const passkeys = useAccountPasskeys(true);
  const [adding, setAdding] = useState(false);
  const [toRename, setToRename] = useState<PasskeyView | undefined>();
  const [toRemove, setToRemove] = useState<PasskeyView | undefined>();
  // What a recent sign-in was asked for: adding opens the dialog again, a removal is sent again.
  const [fresh, setFresh] = useState<false | "add" | PasskeyView>(false);
  const remove = useMutation({
    mutationFn: (p: PasskeyView) => api.passkeys.remove(p.id),
    onSuccess: async () => {
      setToRemove(undefined);
      toast.success(t("passkeys.remove.removed"));
      await qc.invalidateQueries({ queryKey: PASSKEYS_KEY });
    },
    onError: (e, p) => {
      if (passkeyProblem(e) !== "fresh") return;
      setToRemove(undefined);
      setFresh(p);
    },
  });
  const items = passkeys.data?.items ?? [];
  const canAdd = canCreatePasskeys();
  return (
    <SettingsSection
      id="passkeys"
      title={t("passkeys.section.title")}
      description={
        passkeys.data?.password === false
          ? t("passwordless.account.passkeys")
          : t("passkeys.section.description")
      }
      flush
      aside={
        passkeys.data && (
          <Badge variant="secondary">{t("passkeys.section.count", { count: items.length })}</Badge>
        )
      }
      footer={
        canAdd ? (
          <Button
            variant="secondary"
            icon={<Plus />}
            onClick={() => {
              setFresh(false);
              setAdding(true);
            }}
          >
            {t("passkeys.section.add")}
          </Button>
        ) : (
          <Text variant="secondary" size="sm">
            {t("passkeys.section.unsupported")}
          </Text>
        )
      }
    >
      {(fresh || passkeys.error) && (
        <div className="px-5 py-4">
          {fresh ? (
            <FreshSignInBanner
              section="passkeys"
              testId="passkeys-fresh-sign-in"
              title={t("passkeys.freshSignIn.title")}
              description={t("passkeys.freshSignIn.description")}
              action={t("passkeys.freshSignIn.action")}
              onConfirmed={() => {
                setFresh(false);
                if (fresh === "add") setAdding(true);
                else if (fresh) remove.mutate(fresh);
              }}
            />
          ) : (
            <ErrorBanner
              error={passkeys.error}
              onRetry={() => passkeys.refetch()}
              retrying={passkeys.isFetching}
            />
          )}
        </div>
      )}
      {!passkeys.error && (
        <PasskeyTable
          items={items}
          pending={passkeys.isPending}
          onRename={setToRename}
          onRemove={(p) => {
            remove.reset();
            setToRemove(p);
          }}
        />
      )}
      <AddPasskeyDialog
        open={adding}
        onOpenChange={setAdding}
        onFreshSignIn={() => setFresh("add")}
      />
      <RenamePasskeyDialog passkey={toRename} onOpenChange={(o) => !o && setToRename(undefined)} />
      <ConfirmDialog
        open={toRemove !== undefined}
        onOpenChange={(o) => {
          if (!o) setToRemove(undefined);
        }}
        title={t("passkeys.remove.title")}
        description={t("passkeys.remove.description", {
          name: toRemove ? nameOf(t, toRemove) : "",
        })}
        confirmLabel={t("passkeys.remove.confirm")}
        busy={remove.isPending}
        error={remove.error && passkeyErrorText(t, remove.error)}
        onConfirm={() => toRemove && remove.mutate(toRemove)}
      />
    </SettingsSection>
  );
}

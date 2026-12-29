/**
 * Team: accounts without a password, for people who manage members (RFC-0060 P7; the server sends
 * the marks and the counts to nobody else): the badges on a row, and the warning over the table
 * when somebody can't sign in, or the Owner has no way back in.
 */
import { Badge, Banner, Tooltip } from "@cloudhal/ui";
import { ShieldWarning } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useT } from "../i18n/index.tsx";
import { api, type Member } from "../lib/api.ts";
import { OWNER_TRANSFER_COMMAND } from "../lib/passwordless.ts";

export function PasswordlessMarks({ member }: { member: Member }) {
  const t = useT("passwordless");
  if (!member.passwordless) return null;
  return (
    <Tooltip
      content={
        member.lockedOut
          ? t("passwordless.members.lockedHint")
          : t("passwordless.members.badgeHint")
      }
    >
      <span data-passwordless={member.lockedOut ? "locked" : "passkey"}>
        <Badge variant={member.lockedOut ? "error" : "secondary"}>
          {member.lockedOut ? t("passwordless.members.locked") : t("passwordless.badge")}
        </Badge>
      </span>
    </Tooltip>
  );
}

export function PasswordlessWarning({ members }: { members: readonly Member[] }) {
  const t = useT("passwordless");
  const instance = useQuery({ queryKey: ["instance"], queryFn: api.instance, retry: false });
  const found = instance.data?.passwordless;
  if (!found) return null;
  const owner = members.some((m) => m.lockedOut && m.role === "owner");
  return (
    <>
      {found.lockedOut > 0 && (
        <div role="status" data-testid="members-locked-out">
          <Banner
            variant="error"
            icon={<ShieldWarning weight="fill" />}
            title={t("passwordless.members.warningTitle", { count: found.lockedOut })}
            description={
              <span className="grid gap-1.5">
                <span>{t("passwordless.members.warning")}</span>
                {owner && (
                  <span>
                    {t("passwordless.members.warningOwner", {
                      forgot: t("forgotPassword.link"),
                      command: OWNER_TRANSFER_COMMAND,
                    })}
                  </span>
                )}
              </span>
            }
          />
        </div>
      )}
      {/* Without mail and without an Administrator, only the Owner manages members: it is "you". */}
      {found.ownerAtRisk && (
        <div role="status" data-testid="members-owner-at-risk">
          <Banner
            variant="alert"
            icon={<ShieldWarning weight="fill" />}
            title={t("passwordless.wayBack.title")}
            description={t("passwordless.wayBack.none")}
          />
        </div>
      )}
    </>
  );
}

import { Button, cn, Text, Tooltip } from "@cloudflare/kumo";
import { X } from "@phosphor-icons/react";
import { Avatar } from "./Avatar.tsx";

/** One account remembered on this device. */
export interface AccountChooserAccount {
  email: string;
  /** Display name; may be empty, then the email stands alone. */
  name: string;
  /** One or two letters for the `Avatar` (the host computes them). */
  initials: string;
}

/** Every word of the block (no English fallback). */
export interface AccountChooserLabels {
  /** The list's accessible name: "Remembered accounts". */
  list: string;
  /** The row's accessible name: "Continue as Ada Lovelace (ada@example.com)". */
  choose: (account: AccountChooserAccount) => string;
  /** The Forget button's accessible name and tooltip: "Forget ada@example.com on this device". */
  forget: (account: AccountChooserAccount) => string;
}

export interface AccountChooserProps {
  accounts: readonly AccountChooserAccount[];
  onChoose: (account: AccountChooserAccount) => void;
  onForget: (account: AccountChooserAccount) => void;
  labels: AccountChooserLabels;
  className?: string;
}

/**
 * The accounts remembered on this device, on the signed-out login page (#388, like Cloudflare's
 * login profiles): one row per account — initials `Avatar`, the name over the email — that
 * continues with that account, and a ghost square "Forget" button beside it. A ringed list with
 * hairlines between rows, not a card (it sits inside `AuthLayout`'s card). The host adds "Use
 * another account" under it.
 */
export function AccountChooser({
  accounts,
  onChoose,
  onForget,
  labels,
  className,
}: AccountChooserProps) {
  return (
    <ul
      aria-label={labels.list}
      data-account-chooser=""
      className={cn(
        "grid divide-y divide-kumo-line overflow-hidden rounded-lg ring ring-kumo-line",
        className,
      )}
    >
      {accounts.map((account) => (
        <li
          key={account.email}
          data-account={account.email}
          className="flex items-center gap-1 pe-2 hover:bg-kumo-tint"
        >
          <button
            type="button"
            aria-label={labels.choose(account)}
            onClick={() => onChoose(account)}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 px-3 py-2.5 text-start outline-none focus-visible:ring-2 focus-visible:ring-kumo-brand focus-visible:ring-inset"
          >
            <Avatar initials={account.initials} />
            <span className="grid min-w-0 gap-0.5">
              {account.name && (
                <Text as="span" bold truncate>
                  {account.name}
                </Text>
              )}
              <Text as="span" variant="secondary" size="sm" truncate>
                {account.email}
              </Text>
            </span>
          </button>
          <Tooltip
            content={labels.forget(account)}
            render={
              <Button
                type="button"
                variant="ghost"
                size="sm"
                shape="square"
                icon={X}
                aria-label={labels.forget(account)}
                onClick={() => onForget(account)}
              />
            }
          />
        </li>
      ))}
    </ul>
  );
}

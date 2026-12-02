import { useEffect, useRef, useState } from "react";
import {
  emailKey,
  forgetRememberedAccount,
  readRememberedAccounts,
  rememberAccount,
  touchRememberedAccount,
} from "../lib/remembered-accounts.ts";

/**
 * The login page's remembered accounts (#388 step 3): listed first in sign-in mode while any
 * exist; picking one hands its email to the page (`onChosen`) and focuses the password; "Use
 * another account" shows the empty form; `keep` runs after a successful sign-in.
 */
export function useRememberedLogin({
  signingIn,
  email,
  onChosen,
}: {
  signingIn: boolean;
  /** The email in the form, to tell whether it is remembered already. */
  email: string;
  /** Fills in `email` (empty for "Use another account"). */
  onChosen: (email: string) => void;
}) {
  const [accounts, setAccounts] = useState(() => readRememberedAccounts());
  const [choosing, setChoosing] = useState(true);
  const [remember, setRemember] = useState(false);
  const [focusPassword, setFocusPassword] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!focusPassword) return;
    passwordRef.current?.focus();
    setFocusPassword(false);
  }, [focusPassword]);

  return {
    accounts,
    showChooser: signingIn && choosing && accounts.length > 0,
    /** The typed email is remembered already: no opt-in shown, and sign-in refreshes it. */
    remembered: accounts.some((a) => emailKey(a.email) === emailKey(email)),
    remember,
    setRemember,
    passwordRef,
    choose(chosen: string) {
      onChosen(chosen);
      setChoosing(false);
      setFocusPassword(true);
    },
    forget(forgotten: string) {
      setAccounts(forgetRememberedAccount(forgotten));
    },
    useAnother() {
      onChosen("");
      setChoosing(false);
    },
    /**
     * After a successful sign-in: remember the account when the member asked to, or refresh it
     * when it is remembered already. The email and name come from the response, else the typed
     * email (an OAuth sign-in answers with where to go, without the user).
     */
    keep(data: unknown, typed: string) {
      const user = (data as { user?: { email?: unknown; name?: unknown } } | null)?.user;
      const account = {
        email: typeof user?.email === "string" ? user.email : typed,
        name: typeof user?.name === "string" ? user.name : undefined,
      };
      if (remember) rememberAccount(account);
      else touchRememberedAccount(account);
    },
  };
}

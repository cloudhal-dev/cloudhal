/**
 * Actions only a passkey sign-in from the last 15 minutes may do (RFC-0060 §4 and phase 5: a
 * password set without the current one, the password turned off, an Owner's transfer without a
 * password). `run` first asks for the passkey in place (**Confirm with passkey**, §8) unless this
 * session was opened by one just now, then acts. A closed or failed prompt acts on nothing.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toIso } from "../lib/account.ts";
import { canCreatePasskeys, openedByPasskeyRecently, passkeyProblem } from "../lib/passkeys.ts";
import { confirmWithPasskey } from "../lib/step-up.ts";
import { useNow } from "./useNow.ts";
import { useAccountPasskeys, useCurrentSession } from "./usePasskeys.ts";
import { refreshSignIn } from "./useStepUp.ts";

export interface PasskeyProof {
  /** The browser will ask for a passkey before the action. */
  readonly asks: boolean;
  /** This browser can answer: it has WebAuthn, or nothing has to be asked. */
  readonly possible: boolean;
  run<T>(action: () => Promise<T>): Promise<T>;
}

export function usePasskeyProof(enabled = true): PasskeyProof {
  const qc = useQueryClient();
  const passkeys = useAccountPasskeys(enabled);
  const me = useCurrentSession(enabled);
  const now = useNow();
  // The server judges: once it refused this sign-in, the next attempt asks for the passkey.
  const [refused, setRefused] = useState(false);
  const start = toIso(me.data?.session.createdAt);
  const asks = refused || !openedByPasskeyRecently(passkeys.data?.items ?? [], start, now);
  return {
    asks,
    possible: !asks || canCreatePasskeys(),
    async run(action) {
      if (asks) {
        // Somebody else's passkey: the page is reloading as them, and nothing may be done.
        if ((await confirmWithPasskey()) === "reloaded") return new Promise<never>(() => {});
        setRefused(false);
        await refreshSignIn(qc);
      }
      try {
        return await action();
      } catch (e) {
        const problem = passkeyProblem(e);
        if (problem === "fresh" || problem === "passkeySignIn") setRefused(true);
        throw e;
      }
    },
  };
}

/**
 * English `passwordless.*`, a lazy message namespace (`../namespaces.ts`, DESIGN.md §1): accounts
 * that sign in with passkeys only (RFC-0060 phase 5), on the Account and Team pages. Nothing here
 * is for a signed-out page: those say the same to everyone (P4). The source of truth for its keys;
 * every other `passwordless.<locale>.ts` is typed against it.
 */
export const messages = {
  passwordless: {
    /** On an account without a password: Account › Password and the members table. */
    badge: "Passkey only",
    /** Before an action that confirms with a passkey first. */
    confirmNext:
      "When you continue, your browser asks for your passkey. If that doesn't work, nothing changes.",
    offer: {
      title: "Sign in with passkeys only",
      description: "Turn your password off, so that nobody can sign in with it.",
      open: "Turn password off…",
    },
    dialog: {
      title: "Turn your password off?",
      description: "You'll sign in to Studio with your passkeys only.",
      needs: "What this needs",
      /** Before a condition, for screen readers only: its icon shows the same. */
      met: "Done:",
      missing: "Missing:",
      /** {synced}: the badge of a synced passkey, as the Passkeys table shows it. */
      passkeys: "Two passkeys that work here, or one marked “{synced}”.",
      passkeysMissing:
        "Add a passkey on a second device, or one marked “{synced}”, under Passkeys. Then try again.",
      owner: "A way to let you, the Owner, back in.",
      ownerMissing:
        "Make somebody an Administrator, or set up email on the server. Then try again.",
      browser: "A browser that can use passkeys.",
      browserMissing: "This one can't. Open Studio in another browser.",
      changes: "What changes",
      stops: "Your password stops working at once, for you and for anybody who knows it.",
      /** {section}: the title of the Account page's list of sessions. */
      sessions:
        "Devices that are signed in stay signed in. You can sign them out under “{section}”.",
      submit: "Turn password off",
      failed: "Couldn't turn your password off",
      done: "Your password is off",
      doneDescription: "From now on, sign in with a passkey.",
    },
    /** How this person gets back in; {forgot} is the sign-in page's "Forgot password?" link. */
    wayBack: {
      title: "If you lose your passkeys",
      mail: "Choose “{forgot}” on the sign-in page. We email a link to {email}, and you set a new password with it. An Administrator can give you such a link too.",
      administrator:
        "Ask an Administrator or the Owner for a reset link, and set a new password with it. This server can't send email, so you can't get a link on your own.",
      ownerMail:
        "Choose “{forgot}” on the sign-in page. We email a link to {email}, and you set a new password with it. Nobody in Studio can make such a link for the Owner, so check that email reaches you there.",
      /** {command} is a terminal command. */
      ownerTransfer:
        "Nobody in Studio can make a reset link for the Owner, and this server can't send email. Somebody with access to the server has to make an Administrator the new Owner ({command}). The new Owner can then give you a reset link, and you come back as an Administrator.",
      none: "Nothing could let you back in: this server can't send email, and there is no Administrator. Set a password, make somebody an Administrator, or set up email.",
    },
    /** Account › Password when it is off. */
    account: {
      description: "This account has no password. You sign in with your passkeys only.",
      passkeys:
        "Sign in with your fingerprint, face or screen lock. This account has no password, so your passkeys are your only way in.",
      set: "Set a password",
      setDescription: "You can then sign in with it too. Your passkeys keep working.",
      lockedTitle: "If you sign out now, you can't sign in again",
      locked:
        "You have no password, and your passkeys don't work here: passkeys are off, or this Studio moved to another address. Get back in as described below, and set a password.",
    },
    errors: {
      unavailable: "Passkeys are now off on this Studio, so your password has to stay on.",
      conflict: "Your account changed at the same moment, so nothing was turned off. Try again.",
      notSet: "Your password was already off.",
    },
    /** Team page, for people who manage members. */
    members: {
      badgeHint: "This account has no password. It signs in with passkeys.",
      locked: "Can't sign in",
      lockedHint: "This account has no password, and none of its passkeys works here.",
      warningTitle:
        "{count, plural, one {# person can't sign in} other {# people can't sign in}}",
      warning:
        "They have no password, and their passkeys don't work here: passkeys are off, or this Studio moved to another address. Create a password reset link for each of them, from the menu beside their name.",
      warningOwner:
        "Nobody in Studio can make a link for the Owner. If this server sends email, the Owner chooses “{forgot}” on the sign-in page. If not, ownership has to be transferred on the server ({command}).",
      remove:
        "{count, plural, one {Their passkey stops working at once.} other {All # of their passkeys stop working at once.}} They have no password, so they need a reset link to get back in.",
      removeLink: "You get that link here, once. It works for one hour.",
      revealTitle: "Passkeys removed: pass on the reset link",
      reveal: "{name} is signed out everywhere and sets a password with this link.",
      mailed: "We emailed the link to {email}.",
      notMailed: "The link was not emailed. Send it to {name} privately, in a direct message.",
      ownerNeeds:
        "You have no password, and this is the only Administrator who could help you back in if you lose your passkeys. Make somebody else an Administrator first, or set a password under Account.",
      transfer: "You have no password, so your browser asks for your passkey instead.",
    },
  },
} as const;

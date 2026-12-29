/**
 * English `passkeys.*`, a lazy message namespace (`../namespaces.ts`, DESIGN.md §1): loaded with
 * the Account and Team pages, and by the shell's passkey prompt and notice (RFC-0060 §2–§4). The
 * source of truth for its keys; every other `passkeys.<locale>.ts` is typed against it.
 */
export const messages = {
  passkeys: {
    section: {
      title: "Passkeys",
      description:
        "Sign in with your fingerprint, face or screen lock instead of typing your password. Your password keeps working.",
      count: "{count, plural, one {# passkey} other {# passkeys}}",
      add: "Add a passkey",
      unsupported:
        "This browser can't create passkeys. Use a current browser on a device with a screen lock.",
      empty: "No passkeys yet",
      emptyDescription:
        "Add one to sign in without your password, on this device or on every device that syncs your passkeys.",
      columns: { name: "Name", added: "Added", lastUsed: "Last used", actions: "Actions" },
      /** A passkey saved without a name. */
      unnamed: "Unnamed passkey",
      /** "Last used" of a passkey never used to sign in. */
      never: "Never",
      synced: "Synced",
      syncedHint:
        "Kept by a password manager or platform account that syncs it to your other devices.",
      deviceOnly: "This device only",
      deviceOnlyHint: "Stored on one device or security key. If that's lost, so is the passkey.",
      /** The host a passkey was made for, when it isn't the one Studio runs on now. */
      worksOn: "Works on {host}",
      menu: "Actions for {name}",
      rename: "Rename",
      remove: "Remove",
    },
    add: {
      title: "Add a passkey",
      description:
        "Name it so you can tell your passkeys apart. Your browser then asks you to confirm with your fingerprint, face or screen lock.",
      name: "Name",
      nameHint: "Up to {max, number} characters, such as the device or password manager it's in.",
      continue: "Continue",
      added: "Passkey added",
      addedDescription: "You can now sign in with “{name}”.",
      failed: "The passkey wasn't added",
    },
    rename: {
      title: "Rename passkey",
      save: "Save",
      renamed: "Passkey renamed",
      failed: "The passkey wasn't renamed",
    },
    remove: {
      title: "Remove this passkey?",
      description:
        "“{name}” stops working for Studio at once. Delete it from the device or password manager too.",
      confirm: "Remove passkey",
      removed: "Passkey removed",
    },
    nameErrors: {
      required: "Enter a name",
      tooLong: "Use at most {max, number} characters",
    },
    errors: {
      limit:
        "An account can have at most {max, number} passkeys. Remove one, then add the new one.",
      cancelled: "No passkey was created. Try again when you're ready.",
      alreadyRegistered:
        "This device or password manager already holds a passkey for your account.",
      passkeySignIn:
        "This needs a passkey sign-in from the last 15 minutes. Press the button again and confirm with your passkey.",
      /** Removing the last passkey of an account without a password. */
      lastWayIn:
        "This is your only way to sign in. Add another passkey or set a password first, then remove this one.",
      weakPassword: "Use {min, number} to {max, number} characters.",
    },
    freshSignIn: {
      title: "Sign in again to change your passkeys",
      description: "Adding or removing a passkey needs a sign-in from the last 15 minutes.",
      action: "Sign in again",
    },
    /** RFC-0060 §4: a new password without the current one, after a passkey sign-in. */
    password: {
      title: "You signed in with a passkey",
      description:
        "For 15 minutes after a passkey sign-in, you can set a new password without the current one, for example if you've forgotten it.",
      open: "Set a new password",
      dialogTitle: "Set a new password",
      dialogDescription:
        "Your current password isn't needed, because you signed in with a passkey in the last 15 minutes.",
      submit: "Set password",
      done: "Password set",
      failed: "The password wasn't set",
    },
    /** Shown once after a sign-in to a person without passkeys (RFC-0060 §3). */
    prompt: {
      title: "Sign in faster with a passkey",
      description:
        "Use your fingerprint, face or screen lock instead of your password. Adding one takes a minute.",
      add: "Add a passkey",
      dismiss: "Not now",
    },
    /** RFC-0060 §4: on the first sign-in after a passkey was added to the account. */
    notice: {
      title:
        "{count, plural, one {A passkey was added since your last sign-in: {names}} other {# passkeys were added since your last sign-in: {names}}}",
      description: "If it wasn't you, remove it and change your password.",
      /** The same for an account without a password. */
      descriptionNoPassword: "If it wasn't you, remove it and sign out your other sessions.",
      review: "Review passkeys",
      dismiss: "Dismiss",
    },
    /** `/login` (RFC-0060 §5): the passkey button, its failures and the "Last used" badge. */
    signIn: {
      button: "Sign in with a passkey",
      /** On the button of the way this browser last signed in; names a method, never an account. */
      lastUsed: "Last used",
      failed: "Couldn't sign in with a passkey",
      cancelled: "No passkey was used. Try again, or sign in with your password.",
      unknown:
        "This passkey isn't registered for this Studio. Choose another one, or sign in with your password.",
      unverified: "The passkey couldn't be checked. Try again.",
      /** A failed password, the same words for every address (P4): never say who has a password. */
      wrongPassword: "Wrong email or password. If you use a passkey, sign in with it.",
      /** The same where passkeys aren't offered. */
      wrongPasswordOnly: "Wrong email or password.",
    },
    /** Team page: an Administrator's actions on a member's passkeys. */
    members: {
      menu: "Remove passkeys…",
      removeTitle: "Remove {name}'s passkeys?",
      removeDescription:
        "{count, plural, one {Their passkey stops working at once.} other {All # of their passkeys stop working at once.}} They can still sign in with their password and add new passkeys. Use this when a device is lost or stolen.",
      removeConfirm: "Remove passkeys",
      removed:
        "{count, plural, =0 {No passkeys were removed} one {# passkey removed} other {# passkeys removed}}",
      resetCount:
        "{count, plural, =0 {This account has no passkeys.} one {This account has # passkey. A reset doesn't remove it: if the account may be compromised, remove its passkeys too.} other {This account has # passkeys. A reset doesn't remove them: if the account may be compromised, remove its passkeys too.}}",
    },
  },
} as const;

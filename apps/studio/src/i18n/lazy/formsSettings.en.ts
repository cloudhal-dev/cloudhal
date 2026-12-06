/**
 * English `formsSettings.*`, a lazy message namespace (`../namespaces.ts`, DESIGN.md §1): loaded
 * with site settings (Settings › Forms, RFC-0057 §7; in every locale for the privacy snippet). The
 * source of truth for its keys; every other `formsSettings.<locale>.ts` is typed against it.
 */
export const messages = {
  formsSettings: {
    title: "Forms",
    description:
      "Where readers' answers to your site's forms go. Cloudhal passes each post on and keeps no copy.",
    status: { on: "On", off: "Off", unavailable: "Not available" },
    noAccessTitle: "Only administrators see form settings",
    unavailableTitle: "Forms aren't available on this server",
    unavailableDescription:
      "This Cloudhal server doesn't serve reader forms. Forms on your pages stay disabled.",
    keyMissingTitle: "This deployment has no forms key",
    keyMissingDescription:
      "Set the CLOUDHAL_FORMS_KEY secret to accept posts and keep signing secrets. You can still change and save these settings.",
    enabled: {
      label: "Accept form posts",
      hint: "When off, forms on published pages show their fields disabled and nothing is sent.",
    },
    noDestinationTitle: "Posts have nowhere to go yet",
    noDestinationDescription:
      "Add a destination. A page with a form can't be published while no destination takes its posts.",
    destinations: {
      title: "Where posts go",
      hint: "Up to five. Each post goes to every destination that takes its form. Nothing readers send is stored in Cloudhal.",
      add: "Add destination",
      limit: "A site can have at most five destinations.",
      emptyTitle: "No destinations",
      emptyDescription:
        "Send posts to a mailbox, a webhook, a spreadsheet script, a form service or another Worker.",
      editLabel: "Edit {label}",
      removeLabel: "Remove {label}",
      test: "Send a test",
      allForms: "All forms",
      someForms: "{count, plural, one {# form} other {# forms}}",
      unsaved: "Not saved yet",
    },
    providers: {
      mailbox: "Mailbox",
      webhook: "Webhook",
      sheetScript: "Spreadsheet (Apps Script)",
      formEndpoint: "Form service",
      worker: "Worker on this account",
    },
    providerHints: {
      mailbox:
        "Plain-text mail with the answers attached as JSON, to addresses your mail setup can send to.",
      webhook: "A signed JSON post to an automation tool or your own backend.",
      sheetScript:
        "A signed JSON post to a Google Apps Script web app that adds a row to your sheet.",
      formEndpoint:
        "A plain form post to a hosted form service: Formspree, Getform, Basin or Formcarry.",
      worker:
        "A JSON post to another Worker through the site Worker's service binding. It never leaves your account.",
    },
    dialog: {
      addTitle: "Add a destination",
      editTitle: "Edit destination",
      description:
        "A change to where posts go is saved with the rest of the settings and needs a recent sign-in.",
      apply: "Apply",
    },
    fields: {
      provider: "Kind",
      label: "Name",
      labelHint: "Shown only in Studio.",
      labelInvalid: "Give it a name of up to 60 characters.",
      to: "Addresses",
      toHint: "One to five addresses your mail setup can send to.",
      toInvalid: "Enter one to five email addresses.",
      replyTo: "Reply-to field",
      replyToHint:
        "Optional. The name of a form field that holds the reader's email: your replies go there.",
      replyToInvalid: "Use a field name: lower-case letters, digits and underscores.",
      url: "Address (URL)",
      urlHint: {
        webhook: "An https address. Each post is signed with Cloudhal-Signature.",
        sheetScript: "Your Apps Script web app's address on script.google.com, ending in /exec.",
        formEndpoint: "Your form's endpoint on {hosts}.",
      },
      urlInvalid: "Enter an https address this kind of destination accepts.",
      binding: "Service Binding",
      bindingHint: "The site Worker's binding to the receiving Worker, such as FORM_CRM.",
      bindingInvalid: "Use FORM_ followed by capital letters, digits or underscores.",
    },
    secret: {
      label: "Signing secret",
      none: "None yet. Posts to this destination aren't sent until it has one.",
      savedOn: "Created {date}",
      create: "Create secret",
      replace: "Replace secret",
      saveFirst: "Save the settings to create its secret.",
      keyMissing: "Needs CLOUDHAL_FORMS_KEY on this deployment.",
      failed: "Couldn't create the secret",
      dialogTitle: "Signing secret for {label}",
      dialogDescription:
        "Your receiver checks each post's Cloudhal-Signature header with this secret.",
      onceTitle: "Copy it now",
      once: "Cloudhal won't show it again. If it's lost, replace it and update your receiver.",
      done: "I've copied it",
    },
    freshSignIn: {
      title: "Sign in again to change where posts go",
      description:
        "This needs a sign-in from the last 15 minutes. Your unsaved changes here are lost when you sign out.",
      action: "Sign in again",
    },
    test: {
      hint: "Sends a sample post marked Cloudhal-Test: 1 to every saved destination. Nothing a reader sent is used.",
      button: "Send a test",
      saveFirst: "Save your changes first: a test goes to the saved destinations.",
      none: "Add and save a destination to send a test.",
      failed: "Couldn't send the test",
      status: "HTTP {status}",
    },
    codes: {
      delivered: "Delivered",
      refused: "Refused",
      timeout: "Timed out",
      failed: "Couldn't connect",
      noTransport: "Not available here",
      noSecret: "No signing secret",
    },
    codeHints: {
      delivered: "The destination took the sample post.",
      refused: "The destination answered, but not with success.",
      timeout: "The destination didn't answer within five seconds.",
      failed: "The address couldn't be reached.",
      noTransport:
        "This server can't send to this kind of destination. Mail needs the FORMS_EMAIL binding, and Worker bindings work only on the site Worker.",
      noSecret: "Create its signing secret, then test again.",
    },
    protection: {
      legend: "Bot protection",
      pow: "Proof of work",
      powBadge: "Private",
      powHint: "The reader's browser solves a small puzzle. No third party, no cookies.",
      turnstile: "Cloudflare Turnstile",
      turnstileHint:
        "Cloudflare's challenge. Forms get the Turnstile widget in a later Cloudhal release; keep proof of work until then.",
      siteKey: "Turnstile site key",
      siteKeyHint: "From the Cloudflare dashboard. It is public: pages show it.",
      siteKeyInvalid: "Enter the site key from the Cloudflare dashboard.",
      secret: "Turnstile secret key",
      secretHint: "Write-only: Studio never shows it again.",
      needsSecret: "Turnstile needs its secret key to check answers.",
      secretSave: "Save secret",
      secretSavedOn: "Saved {date}",
      secretReplace: "Replace",
      secretRemove: "Remove",
      secretSavedToast: "Turnstile secret saved",
      secretRemovedToast: "Turnstile secret removed",
      secretFailed: "Couldn't save the secret",
    },
    noScript: {
      label: "Accept posts without JavaScript",
      hint: "Readers with scripts off can still send. Their posts skip the bot check and arrive labelled no-script.",
    },
    rate: {
      label: "Posts per minute",
      hint: "Per reader, across the site's forms. From 1 to 60.",
      invalid: "Use a whole number from 1 to 60.",
    },
    words: {
      label: "Blocked words",
      hint: "A post with one of these gets the usual thank-you and goes nowhere.",
      invalid: "Up to 200 words of at most 64 characters each.",
    },
    saved: "Form settings saved",
    savedPurged: "Pages with forms are being refreshed.",
    failed: "Couldn't save the form settings",
    conflictTitle: "Someone else changed these settings",
    conflictDescription:
      "Load the latest copy. Your other changes stay; then review and save again.",
    loadLatest: "Load latest",
    notice: {
      title: "For your privacy notice",
      hint: "Paste this into the privacy page your forms link to. It follows the settings above.",
      languages: "Language of the snippet",
      heading: "Forms on this site",
      base: "When you send a form on this site, your answers are passed on to the site owner, by email or to a service they chose. This site does not keep a copy.",
      turnstile:
        "Forms are protected by Cloudflare Turnstile, which may process technical data about your browser.",
      legal: "A starting point, not legal advice.",
      copy: "Copy",
      copied: "Snippet copied",
    },
    notices: {
      title: "Form notices",
      description:
        "What a form tells readers above its send button: why you ask and what you do with the answers. A form that asks for an email address, a phone number or a name can't be published until its kind of form has a notice.",
      language: "Language",
      purpose:
        "{purpose, select, contact {Contact forms} feedback {Feedback forms} quote {Quote requests} rsvp {RSVPs} newsletter {Newsletter signups} other {Other forms}}",
      version: "Version {version, number}",
      count: "{count, number} of {max, number} characters",
      tooLong: "Keep it to {max, number} characters.",
      missing: "No text yet in {languages}.",
      saved: "Form notices saved",
      failed: "Couldn't save the form notices",
    },
  },
} as const;

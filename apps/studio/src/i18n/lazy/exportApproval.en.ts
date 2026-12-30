/**
 * English `exportApproval.*`, a lazy message namespace (`../namespaces.ts`, DESIGN.md §1): the page
 * where the Owner approves a copy of a site for `cloudhal pull`, and the running copy in Site
 * settings (RFC-0064). The source of truth for its keys; the other languages are drafts from
 * `pnpm i18n:import`.
 */
export const messages = {
  exportApproval: {
    title: "Approve a copy",
    description: "The command cloudhal pull asks to copy {site} to this computer.",
    holds: {
      title: "What the copy holds",
      content: "Every page and entry, drafts included",
      history: "The whole edit history, with the names of the people who made changes",
      media: "Media files",
      takedowns: "The list of content that was taken down",
      leaves:
        "It leaves out accounts, agent keys, secrets, reader comments, analytics, schedules, approvals and the activity log.",
    },
    check:
      "Approve only if you just ran cloudhal pull on this computer. The command can read this site for up to an hour. It can't change anything.",
    approve: "Approve",
    failed: "Couldn't approve the copy",
    sent: {
      title: "Approved",
      description: "The command goes on in your terminal. You can close this tab.",
    },
    cancelled: {
      title: "Cancelled",
      description: "Nothing was copied. You can close this tab.",
    },
    invalid: {
      title: "This address doesn't work",
      description:
        "Part of it is missing or was changed. Run the command again and open the address it prints.",
    },
    unavailable: {
      title: "This server doesn't take approvals",
      description: "They work on a deployed site with a current version of Cloudhal.",
    },
    notOwner: {
      title: "Only the Owner can approve a copy",
      description: "Ask the Owner to run the command, or sign in as the Owner.",
    },
    running: {
      title: "Copy in progress",
      description: "You approved a copy of this site for cloudhal pull.",
      waiting: "Waiting for the command",
      reading: "The command is reading the site",
      times: "Approved {start}, ends {end} at the latest",
      stop: "Stop",
      stopped: "The copy was stopped",
      confirm: {
        title: "Stop this copy?",
        description:
          "The command can't read the site any more. What it has already read stays on that computer.",
      },
    },
  },
} as const;

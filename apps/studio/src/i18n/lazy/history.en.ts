/**
 * English `history.*`, a lazy message namespace (`../namespaces.ts`, DESIGN.md §1): folding old
 * snapshots of agents' edits (RFC-0059 §4.4). The setting in Site settings, the marks on folded
 * snapshots, and a rollback to one. "Fold" is the word everywhere: a folded snapshot keeps its row
 * in the list but loses its content to the last snapshot of the same session.
 */
export const messages = {
  history: {
    settings: {
      title: "Snapshot history",
      description:
        "Agents take a snapshot with every change. Folding keeps the last automatic snapshot of a session and drops the content of the ones before it, once they are old enough.",
      switch: "Fold old snapshots of agents' edits",
      switchHint: "While this is off, no snapshot loses its content.",
      days: "Fold after how many days",
      /** Under the days field, and its error for anything else. */
      daysHint: "A whole number from 1 to 999.",
      facts: {
        folds: {
          title: "What folds",
          text: "The automatic snapshots of one agent's session, or of one run, into the last one of it. A folded snapshot stays in the list with its date and author, and says where it went.",
        },
        keeps: {
          title: "What never folds",
          text: "Snapshots that were ever live, that a person took or named, that an approval or a release names, or that hold changes of several authors or runs, and imports, rollbacks and scheduled publishes. Snapshots from before Cloudhal could fold them stay whole too.",
        },
        lost: {
          title: "What can't be brought back",
          text: "The content of a folded snapshot. It can't be published, compared or previewed, and a rollback to it goes to the snapshot it was folded into. Switching this off stops the folding but brings nothing back.",
        },
        stays: {
          title: "What stays",
          text: "Every page's and article's own version history. Each version in it can still be opened and restored.",
        },
      },
      /** The badge beside the title: the saved setting. */
      badges: { off: "Off", on: "{days, plural, one {After # day} other {After # days}}" },
      confirm: {
        title:
          "{days, plural, one {Fold snapshots older than # day?} other {Fold snapshots older than # days?}}",
        description:
          "You can't undo this for what folds: the content of a folded snapshot is gone, even if you switch this off later.",
        /** When it was off. */
        first:
          "Folding runs in the background and can start within minutes. Version histories of pages and articles stay.",
        /** When the days get fewer; `days` is the saved number. */
        sooner:
          "{days, plural, one {Until now, snapshots kept their content for # day. More of them will fold now, and this can start within minutes.} other {Until now, snapshots kept their content for # days. More of them will fold now, and this can start within minutes.}}",
        switchOn: "Switch on folding",
        shorten: "{days, plural, one {Fold after # day} other {Fold after # days}}",
      },
      saved: "Snapshot history setting saved",
      failed: "Could not save the snapshot history setting",
    },
    /** A folded snapshot's row in the list. */
    mark: {
      badge: "Folded",
      /** A link to the snapshot it went into; `name` is that one's label or id. */
      into: "Folded into {name}",
      /** Tooltip of the disabled Compare and Publish buttons. */
      reason: "This snapshot was folded, so its content is gone",
    },
    /** The Compare dialog. */
    diff: {
      folded: "This snapshot was folded",
      foldedDescription:
        "Its content is gone, so there is nothing to compare. It went into “{name}” ({when}), the last snapshot of the same session.",
      /** While that snapshot's name is loading, or can't be loaded. */
      foldedPlain: "Its content is gone, so there is nothing to compare.",
      open: "Show that snapshot's changes",
      /** Above the changes, when the snapshots right before this one were folded. */
      jumped:
        "The snapshots just before this one were folded. This compares with “{name}” ({when}), the last one before them that still has its content.",
      /** No earlier snapshot still has its content. */
      noneLeft: "The snapshots before this one were folded, so their content is gone.",
      /** A small label before a person's or an agent's name, on a node added or changed. */
      changedBy: "Last changed by",
      /** The same on a removed node. */
      removedBy: "Removed by",
      /** Instead of the label and the name, on a changed, added or removed node. */
      notRecorded: "Who changed it was not recorded",
      /** After the name: other people or agents who changed the same item before that. */
      others:
        "{count, plural, one {# other changed it before that} other {# others changed it before that}}",
      /** Above the changes, instead of the names. */
      noAuthors: "Who made each change is shown only when you compare with an earlier snapshot.",
    },
    rollback: {
      title: "Roll back to another snapshot?",
      description:
        "“{name}” was folded and its content is gone. The live site will go to the snapshot it was folded into, not to this one.",
      /** Above that snapshot's name, date and id. */
      target: "The live site goes to",
      staleTitle: "Nothing was rolled back yet",
      stale: "This snapshot was folded after the list loaded. Check where the rollback goes now.",
      liveTitle: "Nothing to roll back",
      live: "“{name}” was folded into the version that is live now.",
    },
    /** Site settings › Preview links, under the snapshot choice. */
    previews: "Folded snapshots aren't listed, because their content is gone.",
    /** An agent's rollback request that names a folded snapshot: the one it named. */
    requested: "Asked for (folded)",
  },
} as const;

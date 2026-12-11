/**
 * English `presence.*`, a lazy message namespace (`../namespaces.ts`, DESIGN.md §1): live presence
 * (RFC-0058 §8, phase A7) and coordination (phase B6: claims, Stop, Take over, the work board),
 * loaded with the editors, the page and content lists, the dashboard and site settings. The source of truth for its keys; every other `presence.<locale>.ts` is typed
 * against it.
 */
export const messages = {
  presence: {
    here: "Also here",
    rowHere: "Here now",
    more: "+{count, number}",
    moreLabel: "{count, plural, one {# more} other {# more}}: {names}",
    person: "{name} · {activity}",
    agent: "{name} for {principal} · {mode} · {activity}",
    agentNoPrincipal: "{name} · {mode} · {activity}",
    activity: {
      viewing: "Viewing",
      editing: "Editing",
      reviewing: "Reviewing",
      drafting: "Drafting",
      waiting_approval: "Waiting for approval",
      idle: "Away",
      stalled: "Not responding",
    },
    status: {
      live: "Live",
      reconnecting: "Reconnecting…",
      offline: "Offline",
      reload: "Reload to stay live",
    },
    statusHint: {
      live: "You see who else is here as it happens.",
      reconnecting: "Trying to reach the live room again. Your changes still save as usual.",
      offline:
        "The live room can't be reached. Your changes still save as usual; Studio keeps trying.",
      reload: "Studio was updated. Reload the page to see who else is here.",
    },
    now: {
      title: "Now",
      empty: "Nobody else is working on this site right now.",
      who: "Who",
      where: "Where",
      agents: "{count, plural, one {# agent} other {# agents}}",
      run: "Run {id}",
      places: "{count, plural, one {# more place} other {# more places}}",
      node: {
        entry: "An entry",
        page: "A page",
        menu: "Navigation",
        term: "A category or tag",
        site: "Site settings",
      },
    },
    panel: {
      title: "Live activity",
      trigger:
        "{claims, plural, =0 {No claims} one {# claim} other {# claims}} · {agents, plural, one {# agent} other {# agents}}",
      label: "Live activity: {summary}",
      runs: "Agent runs",
      claims: "Claims",
    },
    runs: {
      title: "{count, plural, one {# agent} other {# agents}} · {label}",
      for: "For {principal} · {mode}",
      stop: "Stop",
      stopLabel: "Stop {label}",
      confirmTitle: "Stop this run?",
      confirmDescription:
        "{label} and its child runs stop: their claims end and their further changes are refused. What they already changed stays for review.",
      confirm: "Stop run",
      stopped: "{count, plural, one {Run stopped} other {# runs stopped}}",
    },
    claims: {
      you: "You",
      detail:
        "{name} · {mode, select, exclusive {Exclusive} soft {Shared} other {Shared}} · {where}",
      section: "Section {n, number}",
      field: "Field {field}",
      block: "A block of the body",
      node: "The whole document",
      andMore: "{first} and {count, plural, one {# more} other {# more}}",
      release: "Release",
      releaseLabel: "Release {intent}",
      takeOver: "Take over",
      takeOverLabel: "Take over {intent}",
      taken: "You hold this part now",
      failed: "The claim wasn't changed",
    },
    work: {
      title: "Planned work",
      summary:
        "{done, number} of {total, plural, one {# item} other {# items}} done · {agents, plural, one {# agent} other {# agents}}",
      show: "Show the plan",
      list: "Work items",
      state: {
        planned: "Planned",
        active: "In progress",
        done: "Done",
        abandoned: "Cancelled",
      },
      heldBy: "{name} is on it",
      plannedBy: "Planned by {name}",
      moveUp: "Move up",
      moveUpLabel: "Move {intent} up",
      moveDown: "Move down",
      moveDownLabel: "Move {intent} down",
      take: "Take it",
      takeLabel: "Take {intent} yourself",
      cancel: "Cancel",
      cancelLabel: "Cancel {intent}",
      taken: "You took this item",
      failed: "The plan wasn't changed",
    },
    editing: {
      offline: "Offline: changes are kept and will sync",
      hint: {
        live: "Your changes reach everyone here as you make them.",
        reconnecting: "Trying to reach the live room again. Your changes are kept and will sync.",
        offline:
          "The live room can't be reached. Your changes are kept here and sync once it's back.",
      },
      saving: "Saving…",
      saved: "Saved",
    },
    fields: {
      inField: "In this field",
      movedTitle: "{name} changed this field while you were editing",
      movedValue: "It now says: {value}",
      empty: "(empty)",
      keepMine: "Keep mine",
      useTheirs: "Use theirs",
      refused:
        "{code, select, claimed {Someone else is working on this field, so your change wasn't saved.} field_not_localized {This field is shared by every language. Change it on the original.} invalid_value {This value can't be saved here.} required_field {This field needs a value.} too_large {This value is too large to save.} other {The live room didn't save this value.}}",
    },
    follow: {
      chip: {
        go: "{label} · Show where it's working",
        markdown: "{label} · Switch to Rich text to see where it's working",
        none: "{label} · Not working in a part of this article you can go to",
        nonePage: "{label} · Not working in a part of this page you can go to",
      },
      toBlock: "Showing the block {name} is working in",
      toField: "Showing the {field} field, where {name} is working",
      toSection: "Showing section {n}, where {name} is working",
    },
    seen: {
      changed: "Changed",
      changedHint: "Changed since you last opened it in this browser",
      title: "Changed since your last visit",
      titleWhen: "Changed since your last visit, {when}",
      counts:
        "{parts, select, blocks {{blocks, plural, one {# block of the body changed.} other {# blocks of the body changed.}}} fields {{fields, plural, one {# field changed.} other {# fields changed.}}} both {{blocks, plural, one {# block of the body} other {# blocks of the body}} and {fields, plural, one {# field} other {# fields}} changed.} other {{blocks, plural, one {# block of the body} other {# blocks of the body}} and {fields, plural, one {# field} other {# fields}} changed.}}",
      removed:
        "{count, plural, one {# block was removed from the body.} other {# blocks were removed from the body.}}",
      by: "Blocks changed by {names}.",
      perBrowser: "Studio remembers what you've seen in this browser only.",
      next: "Next change",
      markSeen: "Mark as seen",
      blockChanged: "Changed since your last visit",
      new: "New",
      newHint: "Added since you last opened this page in this browser",
      pageCounts:
        "{parts, select, sections {{sections, plural, one {# section changed.} other {# sections changed.}}} fields {{fields, plural, one {# field changed.} other {# fields changed.}}} both {{sections, plural, one {# section} other {# sections}} and {fields, plural, one {# field} other {# fields}} changed.} other {{sections, plural, one {# section} other {# sections}} and {fields, plural, one {# field} other {# fields}} changed.}}",
      sectionsNew: "{count, plural, one {# section is new.} other {# sections are new.}}",
      sectionsRemoved:
        "{count, plural, one {# section was removed: {names}.} other {# sections were removed: {names}.}}",
      sectionsRemovedCount:
        "{count, plural, one {# section was removed.} other {# sections were removed.}}",
      sectionNamed: "{kind} “{text}”",
    },
    patches: {
      refusedTitle: "This change wasn't applied",
      refused:
        "{code, select, structure_changed {Someone removed or moved this part while you were changing it.} claimed {Someone else is working on this part.} catalog_unsupported {The site's theme can't show this.} unknown_component {The site's theme doesn't have this component.} missing_scope {You need permission to change forms to do this.} captions_missing {A video here needs captions in this page's language.} invalid {This change would leave the page invalid.} other {The live room didn't take this change.}}",
      dismiss: "Dismiss",
    },
    body: {
      refusedTitle: "Your change to the body wasn't kept",
      refused:
        "{code, select, claimed {Someone else is working on this part of the body.} too_large {This change is too large to send at once. Make it in smaller parts.} conflict {Someone changed the same part of the body while you were editing it in Markdown. The body now shows their change.} missing_scope {You need permission to change forms to do this.} catalog_unsupported {The site's theme can't show this.} unknown_component {The site's theme doesn't have this component.} captions_missing {A video here needs captions in this article's language.} invalid {This change would leave the body invalid.} other {The live room didn't take this change.}}",
      refusedMark: "This change wasn't kept",
      saveRefusedTitle: "The body isn't being saved",
      saveRefused:
        "The live room keeps every change and tries to save again, but the last save was refused. Check the body for a block the site can't store.",
      recoverySaved: "The body was saved as recovery revision {rev}",
      recoveryHint: "Its last saves were refused, so the room kept your changes as a revision.",
      inBlock: "In this block",
    },
    notices: {
      taken_over: "{name} took over your claim",
      claim_expired: "Your claim ended after a while without activity",
      claim_granted: "Your claim was granted",
      run_stopped: "{name} stopped an agent run",
    },
    rejectedTitle: "Not done",
    rejected:
      "{code, select, claim_conflict {Someone else holds part of that already.} not_allowed {You can't do that here.} view_only {You can only view this document.} coordination_off {Claims are off on this site.} not_found {That claim has ended.} takeover_needs_role {Only Editors and above can take over a claim.} run_stopped {That run was stopped.} other {The live room refused that.}}",
    settings: {
      title: "Live presence",
      description:
        "Show who else, person or agent, is on a page or article, in the lists and on the dashboard, and choose how closely they work together. Presence itself is never stored.",
      legend: "Live presence",
      choices: {
        off: "Off",
        presence: "Show who's here",
        coordination: "Presence and coordination",
        bodies: "Edit articles together live",
      },
      hints: {
        off: "Studio works as before: no live connection, nobody's presence is shown.",
        presence:
          "Editors, lists and the dashboard show people and agents as they work. Agents always show whom they act for and their mode; emails never show.",
        coordination:
          "Presence, plus claims and planned work: people and agents mark the parts they work on so others work elsewhere, and editors can take over a claim or stop an agent's run.",
        bodies:
          "Everything above, and everyone types in the same article body at once: you see each other's carets and changes as they happen, and the body is saved as you go, with no Save step for it.",
      },
      badges: { off: "Off", presence: "On", coordination: "Coordinating", bodies: "Live editing" },
      maxAgents: "Agents per person on a document",
      maxAgentsHint:
        "How many agent identities one person's keys may run on the same page or article at once (1–1,000).",
      maxAgentsOwner: "Only the Owner changes how many agents a person may run.",
      saved: "Live presence saved",
      failed: "Live presence wasn't saved",
      noAccessTitle: "Only administrators change live presence",
      unavailableTitle: "Live presence isn't available on this server",
      unavailableDescription:
        "This Cloudhal server has no live rooms. Studio works as before, without presence.",
    },
  },
} as const;

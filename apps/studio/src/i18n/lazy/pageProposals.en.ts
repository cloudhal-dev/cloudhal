/**
 * English `pageProposals.*`, a lazy message namespace (`../namespaces.ts`, DESIGN.md §1): agents'
 * page proposals in the page editor (RFC-0058 §6, phase C6b), accepted per part. Loaded with the
 * page editor. The source of truth for its keys; every other `pageProposals.<locale>.ts` is typed
 * against it.
 */
export const messages = {
  pageProposals: {
    title: "Agent proposals",
    description:
      "An agent changed this page while someone was working on it, so its changes wait here for you. Tick the parts you want and accept them; the parts you leave unticked are rejected.",
    count: "{count, plural, one {# open} other {# open}}",
    agent: {
      /** The agent, whom it acts for and its mode ("Claude for Ada · Auto"). */
      full: "{name} for {principal} · {mode}",
      mode: "{name} · {mode}",
      /** The run a proposal belongs to, by its label. */
      run: "Run: {label}",
      /** A run without a label, by its id. */
      runId: "Run {id}",
      /** The agent chip's name: who, then the run. */
      chip: "{who} · {run}",
    },
    /** How the room filed it: one write, or the whole run's writes on this page. */
    landing: "{landing, select, run_branch {Whole run} proposal {One change} other {One change}}",
    landingHint:
      "{landing, select, run_branch {Everything this run changed on the page while others were here, gathered in one proposal.} proposal {One change the agent made while someone was working on this part.} other {One change the agent made while someone was working on this part.}}",
    /** The checkbox group's legend. */
    parts: "Parts to accept",
    /** One part: what happens to it, then which part. */
    part: "{change, select, added {Add {part}} removed {Remove {part}} changed {Change {part}} proposed {Change {part}} other {Change {part}}}",
    /** A part's own name. */
    component: "{component} in {section}",
    section: "the {section} section",
    page: "{field, select, title {the page title} seo {search and sharing} sections {the list of sections} page {the page} other {the page}}",
    /** A section the proposal adds, whose kind is not known yet. */
    newSection: "a new section",
    /** The in-place mark's word. */
    change:
      "{change, select, added {Added} changed {Changed} removed {Removed} stale {No longer applies} proposed {Proposed} other {Proposed}}",
    staleTitle: "No longer applies",
    stale:
      "Others changed these parts since the agent proposed them, so they are left out: {parts}.",
    outOfDate: "Out of date",
    outOfDateHint:
      "None of these changes applies to the page any more. Reject the proposal, or ask the agent again.",
    chooseRequired: "Choose at least one part.",
    saveFirst: "Save or discard your changes first.",
    runHint:
      "Accepting puts these changes in the draft. If you started this run, another person approves publishing them.",
    acceptAll: "Accept all",
    acceptSome: "Accept {count} of {total}",
    reject: "Reject",
    preview: "Preview result",
    previewHide: "Back to the draft",
    /** The preview column's badge while it shows a proposal's result. */
    previewing: "Result of the proposal from {who}",
    previewFailed: "This result can't be shown: {reason}",
    accepted: "{count, plural, one {Accepted # part} other {Accepted # parts}}",
    leftOut:
      "{count, plural, one {# part no longer applied and was left out.} other {# parts no longer applied and were left out.}}",
    rejected: "Proposal rejected",
    failed: "Could not decide on the proposal",
  },
} as const;

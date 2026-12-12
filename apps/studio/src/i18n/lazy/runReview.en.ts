/**
 * English `runReview.*`, a lazy message namespace (`../namespaces.ts`, DESIGN.md §1): the run
 * review for article bodies (RFC-0058 E8, DESIGN.md §2as) and the "Review run" links to it in the
 * editors. Loaded with the review and with the article, page and Build editors. The source of
 * truth for its keys; every other `runReview.<locale>.ts` is typed against it.
 */
export const messages = {
  runReview: {
    crumb: "Run review",
    title: "Review: {label}",
    titleId: "Review run {id}",
    who: "{agent} for {principal} · {mode}",
    whoMode: "{agent} · {mode}",
    description:
      "What this run changed in articles while people were working on them, block by block. Tick the changes to accept; what you leave unticked is rejected. Each article is decided once.",
    offTitle: "Run review is off",
    offDescription:
      "Reviewing a run block by block needs the site's Live presence setting at Presence and coordination or above. An Administrator changes it in Site settings.",
    truncatedTitle: "Some child runs are left out",
    truncated:
      "One review covers a run and its child runs 4 levels down, 200 runs at most. Changes from the runs left out are not shown here.",
    emptyTitle: "Nothing to review",
    emptyDescription:
      "This run has no open changes to article bodies. Changes it made where nobody was working are already in the drafts.",
    summary: {
      title: "Articles",
      article: "Article",
      changes: "Changes",
      choice: "Your choice",
      result: "Result",
      count: "{count, plural, one {# change} other {# changes}}",
      pick: "{count, plural, =0 {Reject} one {Accept # of {total}} other {Accept # of {total}}}",
      notDecided: "Open",
    },
    untitled: "Untitled article",
    acceptAll: "Accept all",
    acceptNone: "Accept none",
    ticked: "{count} of {total} ticked",
    open: "Open in editor",
    openLabel: "Open {article} in the editor at this block",
    openArticle: "Open {article} in the editor",
    problem:
      "None of this run's changes applies to the article any more. Applying rejects them; ask the agent again if you still want them.",
    failedGroups: "This article's changes could not be read.",
    change:
      "{change, select, added {New block} deleted {Deleted block} moved {Moved block} edited {Edited block} other {Edited block}}",
    stale: "No longer applies",
    staleWhy:
      "{reason, select, changed {Someone changed this block after the agent read it.} gone {This block is no longer in the article.} invalid {This change would not read as written now.} other {This change would not read as written now.}}",
    result:
      "{result, select, accepted {Accepted} partial {Partly accepted} rejected {Rejected} failed {Not decided} other {Not decided}}",
    applyTitle: "Decide",
    applyDescription:
      "Ticked changes are accepted into each article's draft and the rest rejected, one decision per article. Publishing is separate: if you started this run, another person who may publish approves it.",
    apply: "{count, plural, =0 {Reject all} one {Accept # of {total}} other {Accept # of {total}}}",
    applied: "{count, plural, one {# article decided} other {# articles decided}}",
    notApplied:
      "{count, plural, one {# article was not decided} other {# articles were not decided}}",
    grew: "The run added changes while you were reviewing. They are shown now, ticked: check them and apply again.",
    link: "Review run",
    linkLabel: "Review {label} block by block",
  },
} as const;

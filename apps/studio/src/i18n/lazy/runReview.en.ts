/**
 * English `runReview.*`, a lazy message namespace (`../namespaces.ts`, DESIGN.md §1): the run
 * review for article bodies and pages (RFC-0058 E8–E9, DESIGN.md §2as), the "Review run" links
 * to it in the editors and the Approvals page's "Runs to review" card (E10). Loaded with the
 * review, the Approvals page and the article, page and Build editors. The source of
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
      "What this run changed in articles and pages while people were working on them, part by part. Tick the changes to accept; what you leave unticked is rejected. Each article and page is decided once.",
    offTitle: "Run review is off",
    offDescription:
      "Reviewing a run block by block needs the site's Live presence setting at Presence and coordination or above. An Administrator changes it in Site settings.",
    truncatedTitle: "Some child runs are left out",
    truncated:
      "One review covers a run and its child runs 4 levels down, 200 runs at most. Changes from the runs left out are not shown here.",
    emptyTitle: "Nothing to review",
    emptyDescription:
      "This run has no open changes to article bodies or pages. Changes it made where nobody was working are already in the drafts.",
    summary: {
      title:
        "{what, select, articles {Articles} pages {Pages} both {Articles and pages} other {Articles and pages}}",
      article:
        "{what, select, articles {Article} pages {Page} both {Article or page} other {Article or page}}",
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
      "Ticked changes are accepted into each article's or page's draft and the rest rejected, one decision for each. Publishing is separate: if you started this run, another person who may publish approves it.",
    apply: "{count, plural, =0 {Reject all} one {Accept # of {total}} other {Accept # of {total}}}",
    applied:
      "{what, select, articles {{count, plural, one {# article decided} other {# articles decided}}} pages {{count, plural, one {# page decided} other {# pages decided}}} both {{count, plural, one {# article or page decided} other {# articles and pages decided}}} other {{count, plural, one {# article or page decided} other {# articles and pages decided}}}}",
    notApplied:
      "{what, select, articles {{count, plural, one {# article was not decided} other {# articles were not decided}}} pages {{count, plural, one {# page was not decided} other {# pages were not decided}}} both {{count, plural, one {# article or page was not decided} other {# articles and pages were not decided}}} other {{count, plural, one {# article or page was not decided} other {# articles and pages were not decided}}}}",
    grew: "The run added changes while you were reviewing. They are shown now, ticked: check them and apply again.",
    /** E10: the Approvals page's "Runs to review" card. */
    runs: {
      title: "Runs to review",
      description:
        "Agent runs whose changes to articles and pages wait for a person, each with its child runs. Open one to decide its changes article by article and page by page.{more, select, yes { The newest {shown} of {total} runs are listed.} no {} other {}}{truncated, select, yes { Some runs are left out because there are too many open changes: decide some to see the rest.} no {} other {}}",
      emptyTitle: "No runs to review",
      emptyDescription:
        "When an agent's run leaves changes in articles or pages that people were working on, the run waits here until someone decides them.",
      run: "Run",
      agent: "Agent",
      changesHead: "Changes",
      stateHead: "State",
      last: "Last change",
      grouped: "{count, plural, one {# run} other {# runs, child runs included}}",
      agents: "{agent} and {count, plural, one {# more} other {# more}}",
      changes:
        "{count, plural, one {# change} other {# changes}} in {nodes, plural, one {# article or page} other {# articles or pages}}",
      state: "{state, select, running {Running} ended {Ended} other {Ended}}",
    },
    link: "Review run",
    linkLabel: "Review {label} block by block",
    /** E9: a page's card in the review. */
    page: {
      untitled: "Untitled page",
      staleWhy: "Someone changed this part of the page after the agent read it.",
      formKept: "Form kept",
      formWhy:
        "This part adds or changes a reader form, which your role can't do. It stays as it is.",
      formsKept:
        "Parts that add or change reader forms are kept as they are and rejected with the rest: an Editor or above can accept them.",
      problem:
        "None of this run's changes applies to the page any more. Applying rejects them; ask the agent again if you still want them.",
      failed: "This page's changes could not be read.",
      openLabel: "Open {page} in the editor",
      preview: "Preview result",
      previewLabel: "Preview {page} with the ticked changes",
      previewTitle: "Result: {page}",
      previewDescription:
        "The page as the ticked changes would make it now. Nothing is written until you apply.",
    },
  },
} as const;

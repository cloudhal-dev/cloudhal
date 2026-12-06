# Tracking work: GitHub is the map

People and coding agents plan and claim work in the same place: issues in `cloudhal-dev/cloudhal`, gathered in the org project **Cloudhal roadmap**. An issue says what to do and why. The project says who is on it and where it stands. Several agents can work at once without picking the same task.

## Issue types

| Type | What it is | Its sub-issues |
|---|---|---|
| **Epic** | A goal that spans several RFCs or phases (for example #413, generative UI v2) | RFCs, Features, Tasks |
| **RFC** | Tracks one `docs/rfcs/NNNN` from draft PR to shipped | One Feature or Task per rollout phase |
| **Feature** | One user-visible change, often an RFC phase | Tasks, when a phase needs several PRs |
| **Bug** | Something that does not work as documented | — |
| **Task** | One well-scoped piece of work a person or an agent can finish in one PR | — |
| **Chore** | Dependencies, CI, releases, refactors | — |

Priority (Urgent, High, Medium, Low) and Size (XS–XL) are org issue fields, not types.

## Labels

- **`area:*`** says which part of the repo an issue touches. Use one or more of: `contracts`, `storage`, `core`, `surfaces`, `schedules`, `renderer`, `cli`, `cloudflare`, `selfhost`, `agent`, `api`, `studio`, `starter`, `release`, `ci`, `rust`, `i18n`, `docs`.
- **Kept:** `triage`, `help wanted`, `good first issue`, `accessibility`, `capability`, `skill`, and Dependabot's labels.
- The old `bug`, `enhancement` and `rfc` labels give way to issue types.

## The project

- **Status** values:
  - **Backlog**: not specified yet.
  - **Ready**: fully specified and agent-ready.
  - **In progress**: someone has claimed it.
  - **In review**: a PR is open.
  - **Needs owner**: waiting on a decision.
  - **Done**: closed or merged.
- **RFC** (`0056`), **Phase** (`A`, or `B / P7`) and **Session** (who holds it: `claude feat/rfc-0056-a 2026-12-06T10:00Z`) are text fields.
- **Views:**
  - **Board**, by Status.
  - **Now**: In progress and In review, with Session.
  - **RFCs**: with sub-issue progress.
  - **Needs owner**.
  - **Triage**.
  - **Roadmap**, by target date.
- **Automation:** open issues in this repository are added automatically, and so are their sub-issues. Closed and merged items move to Done.

## How an RFC maps

1. The RFC's PR is opened and discussed (GOVERNANCE.md).
2. Once it is accepted, an **RFC** issue tracks it as a sub-issue of its Epic, if it has one.
3. Each row of the RFC's rollout table becomes a **Feature** or **Task** sub-issue. A phase that needs an earlier one is **blocked by** it.
4. A PR says `Closes #<phase issue>`. The owner closes the RFC issue when every phase is done and the RFC says Shipped.

## Claiming work

Every agent session runs as the same GitHub account, so assignees cannot tell sessions apart. A claim is the Status, the Session field and a comment:

1. **Pick an issue.** Pick a **Ready** issue that is not blocked by an open issue, whose Status is not In progress or In review.
2. **Claim it.** Set Status to **In progress**, set Session to `<agent> <branch> <UTC time>`, and comment `Claiming in <branch>`.
3. **Check for an earlier claim.** Re-read the comments after 30 seconds. GitHub has no compare-and-swap, so the earliest claim comment wins. If another claim came before yours, release yours and pick another issue.
4. **Stale claims.** A claim with no commit or comment for 48 hours is stale. Say so in a comment, then take the issue over.
5. **Open the PR.** Its description says `Closes #<n>`: the **PR closes an issue** check (`.github/workflows/pr-issue.yml`) fails a pull request into `main` that closes no issue, read from GitHub's own closing references (a `Closes`/`Fixes`/`Resolves` line or the Development sidebar; after linking in the sidebar, re-run the check). Bot PRs are exempt. When it opens, set Status to **In review**. A session that ends without a PR comments on what it did and where, clears Session, and sets Status back to **Ready**.

## Writing issues

Write an issue as a prompt: goal, acceptance criteria, files to read, out of scope. The Task form asks for exactly that. Work you discover along the way becomes its own issue (`gh issue create --type Task --parent <n>`), not a wider PR.

## Useful commands

```bash
gh issue list --repo cloudhal-dev/cloudhal --type Task --label area:renderer --state open
gh issue view 413 --repo cloudhal-dev/cloudhal --json parent,subIssues,blockedBy
gh issue create --repo cloudhal-dev/cloudhal --type Task --parent 413 --title "…" --body-file task.md
gh project item-edit --help   # set Status, Session, RFC, Phase on an item
```

# RFC-0061: The audit channel: which way a write came in

- Status: Accepted (2026-12-12, decided by Halil): every open question takes its recommended answer, recorded in §"Open questions". ADR-0062 records the decision. Phases 1–3 are to be built.
- Author: Halil (Madraka), drafted with Claude · Date: 2026-12-12
- Issue: #751 (part of #395).
- Related: RFC-0056 §"Rejected and deferred" (Studio and browser agents, owner decision 2026-12-06), RFC-0058 §11 and §"Security & policy impact" / ADR-0059 (the column, added in phase A), RFC-0060 (PR #749: step-up; it leaves the channel out), RFC-0008 / ADR-0023 (runs, the scheduler), RFC-0044 / ADR-0045 (MCP OAuth), ADR-0011 (audit), ADR-0001 (contract pipeline), `docs/security/threat-model.md` (promises 2, 3 and 5).
- Code read (`origin/main` at `a1c60809`, 2026-12-12):
  - `packages/agent-runtime/src/audit.ts` (`AUDIT_CHANNELS`, `AuditEntry.channel`, `AuditLog.withChannel`, `list({ channel })`), `policy.ts` (`Principal`);
  - `packages/storage/migrations/0037_audit_live.ts`, `0003_agent.ts`, `0017_schedules.ts` (the audit indexes);
  - `packages/api/src/audit-channel.ts` (`restChannel`, `requestAudit`), `app.ts` (the principal middleware, `csrfGuard`), `routes/activity.ts`, `schedules.ts`, `oauth-server.ts`, `mcp-oauth.ts`;
  - `packages/mcp-server/src/audit-subject.ts` (`auditSubject`), `server-call.ts`, `live-room-audit.ts`, `schedule-tools.ts` (`get_run`);
  - `packages/core-ts/src/release-apply.ts` (the scheduler's `release.publish` row);
  - `packages/cloudflare/src/admin-worker.ts`, `packages/cli/src/commands/{studio,mcp,site-build-run}.ts`;
  - `packages/core-contracts/schemas/common.schema.json` (`LiveActor.client`), `scripts/schema-list.ts` (`EMIT_DEFS`);
  - `apps/studio/src/lib/api/agents.ts` (`AuditRow`), `components/Audit.tsx`, `routes/ActivityPage.tsx`.
- Sources read on 2026-12-12: [Fetch Metadata Request Headers](https://www.w3.org/TR/fetch-metadata/) (§3, §4.2 "The `Sec-` Prefix"), [MDN: `Sec-Fetch-Site`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Sec-Fetch-Site) (forbidden request header; Baseline since March 2023).

## Summary

Every audit row names the channel its write came through: `studio`, `rest`, `mcp`, `schedule` or `cli`. The server derives it from the credential it verified and the entry point that accepted the call, never from anything the client sent. Most of this already shipped with RFC-0058 phase A; this RFC fixes the definition, closes the writers that still leave it empty, gives the enum a contract, shows it in Studio, and says plainly what it cannot prove.

## Motivation

- **The issue's premise is half out of date.** #751 and RFC-0056 say "audit rows record no channel". That was true on 2026-12-06. RFC-0058 phase A then added `audit.channel` (migration `0037_audit_live`, in every release since 0.14.0), `AUDIT_CHANNELS`, `AuditLog.withChannel` and a per-request rule (`restChannel`). RFC-0058 called it "the column RFC-0056 proposes, planned here together", but it only decided it for live writes. Nobody decided what the five values *mean* for every other writer.
- **What is still missing** (each checked in the code above):
  1. **Some writers leave it empty.** The scheduler's own `release.publish` row is a raw `INSERT` without the column. The admin Worker's and the CLI's `AuditLog` are built without a channel, so a row recorded outside a request has none. A server without auth has no principal, so its rows have none.
  2. **Nobody can see it.** The Activity routes return the field but take no `channel` filter. Studio's `AuditRow` type has no `channel`, and Activity doesn't show it.
  3. **It has no contract.** The enum is a TypeScript constant in `agent-runtime`. `LiveActor.client` repeats the five words in a description. Rust has nothing.
  4. **The threat model doesn't mention it**, so nobody knows what to conclude from a row that says `studio`.
- **Who is affected.** An owner reading Activity after something went wrong. The question is "did this come from a person's session, a key, an MCP client, an unattended run, or the deployment token?". Today the answer is in the database and nowhere else.
- **Why an RFC.** It adds a shared contract type, fixes the meaning of stored values, and changes a sentence of the threat model. It does not depend on passkeys.

## Proposal

### 1. What the channel is

**The channel names the kind of credential the server verified and the entry point that accepted the write.** It answers "which door". It does not answer "whose hand", "which program" or "which device".

Five values, as shipped. No new ones.

### 2. Derivation, per entry point

| Entry point | What the server verified | Channel | Today |
| --- | --- | --- | --- |
| `/api/*` (not `/api/admin/*`) with a session cookie: Studio, or anything else that sends the cookie | A Better Auth session: a `human` principal with no `keyId` and no `grantId` | `studio` | Shipped (`restChannel`) |
| A person's op in a live room (`field_set`, `page_patch`, `body_steps`) | The same session, on the WebSocket | `studio` | Shipped (`live-room-audit.ts`) |
| The OAuth consent screen and connections list | The same session | `studio` | Shipped (`oauth-server.ts`) |
| `/api/*` with a key or an OAuth token | The key or token | `rest` | Shipped. Rare: agent principals are refused on REST except `/api/me` |
| `/api/*` on a server without auth (`cloudhal studio --no-auth`, localhost only) | Nothing | `rest` | **Gap**: empty today (open question 3, decided `rest`) |
| `/api/admin/*` (`cloudhal push`, `pull`, `deploy`, `comments --remote`, `schedules --remote`) | The deployment token | `cli` | Shipped (by mount) |
| An audit row the `cloudhal` process writes itself (today `cloudhal site build`) | The local process | `cli` | Shipped |
| An MCP tool call, on any transport: stdio (`cloudhal mcp`), Streamable HTTP with a key, an RFC-0044 access token | The key, the token, or the local process | `mcp` | Shipped (`auditSubject`) |
| MCP OAuth events (`mcp-oauth.ts`) and an agent's op in a live room | As above | `mcp` | Shipped |
| An MCP tool call inside an automation's open run | The automation's key, inside its window | `schedule` | Shipped (open question 2, decided: kept) |
| The scheduler itself (`sys_scheduler`): publishing a release, built-in jobs, opening and closing windows | No credential; it runs inside the admin Worker or the Node process | `schedule` | **Gap**: empty today |

Rules behind the table:

1. **A session is `studio`, whatever sent it.** The server sees a valid cookie. It does not see the program holding it.
2. **A session from another origin writes nothing.** `csrfGuard` refuses a state-changing `/api` request whose `Origin` is not the server's own or a trusted one (403), before any handler runs. So there is no row to label. Reads are not audit rows.
3. **A script with a copied session cookie records `studio`.** A request with no `Origin` and no `Sec-Fetch-Site` passes `csrfGuard`, as today. Its rows say `studio`. This is the honest reading of rule 1 (see §3, and open question 1).
4. **`cli` means the deployment token, or the local `cloudhal` process.** A CI job or `curl` holding the token also records `cli`. `cloudhal studio` is a Studio server and `cloudhal mcp` is an MCP server: their rows are `studio` and `mcp`.
5. **`mcp` covers every MCP transport.** The row's actor already names the key. Splitting by transport would grow the enum for no question an owner asks.
6. **`schedule` means unattended.** The scheduler's own rows, and an automation key's calls inside its run window, which the row's `runId` and `automationId` also name.

### 3. Spoofing: what the channel reads, and what it proves

Invariants:

1. **Inputs.** The channel is a function of the route mount, the verified principal (`keyId`, `grantId`, actor kind), the transport the server itself runs, and the process. `restChannel(path, principal)` takes nothing else, and that signature is the guard.
2. **No client input.** No request header, query parameter, body field, tool argument or MCP `clientInfo` reaches it. `LiveActor.client` may carry an MCP client's name after the channel word. The audit channel is never parsed from that string.
3. **Set by the server, once.** `AuditEntry.channel` is filled by the request's `AuditLog` or by the writer. The audit table is append-only. No route or tool updates a row.
4. **Every new row has one.** After phase 1, a row written by current code has a channel. A test writes through each entry point and fails on an empty one.
5. **Empty means "not recorded".** It is never read as a default, and never backfilled.

**What a row proves.** `mcp`, `rest`, `cli` and `schedule` prove the write did *not* use a person's session. `studio` proves it used one.

**What a row does not prove.**

- **A browser agent driving a signed-in Studio records `studio`.** It uses the person's browser, cookie, origin and headers. The server cannot tell it from the person, and this RFC does not pretend otherwise (RFC-0058 says the same of rooms). A *declared* browser agent, which RFC-0058 treats as an agent, is not in scope here.
- **A script holding the session cookie records `studio`** (rule 3).
- **`cli` does not prove the `cloudhal` binary**, only the deployment token.
- **The channel is not a control.** Nothing is allowed or refused by it. The controls for a hijacked session are RFC-0060's step-up and promise 5's same-origin rules.

### 4. The contract change

There is **no audit-row schema** in `packages/core-contracts/schemas` today; the row is the TypeScript interface `AuditEntry`. The issue expected a field on such a schema. This RFC adds the smallest contract that removes the duplication:

```jsonc
// packages/core-contracts/schemas/common.schema.json, under "$defs"
"AuditChannel": {
  "type": "string",
  "description": "How a write reached the server, as the server saw it (RFC-0061): a person's session, the REST API with a key, an MCP client, a scheduled run, or the deployment token. Never client-supplied.",
  "enum": ["studio", "rest", "mcp", "schedule", "cli"]
}
```

- It follows the schema subset: a plain enum, no `default`, no new object.
- `pnpm gen` mirrors it in TypeScript and Rust. Typify emits every `$defs` entry. The TypeScript generator emits only what a root reaches, so the name goes through `EMIT_DEFS` (`scripts/schema-list.ts`), as `LiveNotices` does.
- `agent-runtime` keeps `AUDIT_CHANNELS` as the runtime list and takes the type from the contract; a test fails when the two differ. Studio's `AuditRow` gains `channel?: AuditChannel` from the same type.
- **Not run here.** This PR is documentation only, so `contract-change` has not been run on the diff. Phase 1 runs it first; if a generator refuses an enum that no root references, the fallback is open question 4's root schema.
- No fixtures: fixtures are per root schema, and no root changes. No `schemaVersion` changes.

**Storage.** No new column: `audit.channel TEXT`, nullable, exists since migration 0037. One additive index serves the new filter:

```sql
CREATE INDEX audit_channel ON audit (site_id, channel, id) WHERE channel IS NOT NULL;
```

Its migration number is **0048**, reserved by RFC-0059's owner for this index if this RFC is accepted (0046 and 0047 belong to RFC-0059 phase 3a). Without it, a filter for a rare channel walks a site's whole log, and D1 bills rows read.

**Old rows.** Rows from before 0037 have no channel, and neither do the gap rows of §2 written since. They stay empty. A channel guessed from the actor kind would be evidence nobody recorded. The values written since 0037 already follow §2, so no stored value changes meaning.

### 5. Display and filters

- **REST.** `GET /api/sites/:siteId/activity` and the deployment's activity route take `channel=<value>`, checked against the enum (400 otherwise). They already return the field. `audit:read` and the own-rows rule are unchanged.
- **Studio Activity.** Each row and the detail dialog show the channel. Activity's filters work on the rows already loaded (`filterActivity`); the channel filter is the first to ask the server, so that a rare channel is found beyond the loaded page. Labels are i18n keys: "Studio session", "REST API", "MCP", "Schedule", "CLI", and "Not recorded" for an empty one. The detail dialog adds one line for `studio`: a session, which a person or software using their browser can hold. No row is flagged or coloured by channel.
- **Exports.** There is no audit export today: site archives leave the audit log out (RFC-0039), and Activity has no CSV. Nothing changes. A future export carries the column as it is.
- **MCP.** No tool lists audit rows: `audit:read` never sits on a key, and `get_run` returns row ids only. That stays. Agents do not read the channel, and no tool takes it as input.

### 6. Phases

| Phase | Ships | Done when |
| --- | --- | --- |
| **1 · Contract and writers** | `AuditChannel` in the contract (TypeScript and Rust); the scheduler's rows and the no-auth server filled; invariant 4's test | Every entry point of §2 writes its channel on sqlite and D1; `pnpm drift` is clean |
| **2 · Reading** | The `channel` filter on both routes, the index migration, Studio's column, filter, labels and detail line | The filter answers from the index; the full Studio suite, `pnpm design:lint` and the i18n rules pass |
| **3 · Words** | The threat-model text of §7 | The text matches what the tests show |

### 7. The threat model, once phase 2 ships

Promise 3 gains one sentence:

> Each audit row names the channel the write came through (`studio`, `rest`, `mcp`, `schedule`, `cli`), which the server derives from the credential it verified and never from anything the client sent.

Promise 2 gains the paragraph RFC-0056 asked for. RFC-0060 adds the step-up sentences to the same paragraph; whichever ships first creates it:

> **A browser agent in a signed-in Studio is the person.** Approvals are decided by a signed-in person, and a session is all the server sees: software driving that person's browser, or a script holding their session cookie, acts as them and its audit rows say `studio`, like the person's own. The channel separates sessions from keys, MCP clients, scheduled runs and the deployment token. It does not separate a person from software using their session.

The "Principals" table needs no change.

## Alternatives considered

| Option | Pros | Cons | Why not |
| --- | --- | --- | --- |
| Infer the channel from the actor kind when reading (`human` → `studio`, `agent` → `mcp`, `system` → `schedule`) | No storage, works for old rows | Cannot tell `cli`, an automation run or an OAuth token on REST; the answer changes when the rule does | It is a guess shown as a record. The column exists |
| Record the `User-Agent` | Looks like evidence | Client-supplied and trivially forged; a browser agent sends the browser's own; the first user agent Cloudhal would store (promise 11 keeps it out of analytics) | Fails the one rule the issue sets |
| Record `Origin` / `Sec-Fetch-Site` in a second column | Keeps the hint apart from the channel | Forgeable outside a browser; absent on plain-http self-host | Open question 1; a hint next to a fact gets read as a fact |
| Finer values (`mcp-stdio`, `mcp-oauth`, `live`, `ci`) | More detail | Every new value is a contract change for every reader; the actor and `runId` already say most of it | Five values answer the owner's question |
| Free text, like `LiveActor.client` with the client's name | Shows "Claude Desktop" | Client-supplied text in the audit log, shown to people | Untrusted input in a trust record |
| Prove a human hand (a passkey touch per write) | Would separate a person from a browser agent | Unusable for editing | RFC-0060 does it where it pays: step-up on rare actions |
| Amend RFC-0058 instead of a new RFC | No new number | The definition covers writers RFC-0058 never touched, a contract type and the threat model | One short RFC is easier to cite. #751 allowed either |

## Compatibility & migration

- **Schema.** One new `$defs` entry. No root schema, fixture or `schemaVersion` changes. The Rust crate gains one enum.
- **Data.** No backfill. One additive index migration, `0048`.
- **REST.** The response already carries `channel`; the new query parameter is optional. An unknown value is a 400, so a typo is not silently unfiltered.
- **Older admin Workers and self-host.** Studio is served by the admin Worker, so the two always match. A deployment that has not upgraded keeps writing what it writes; after the upgrade its older rows read "Not recorded". Self-host runs the index migration on start like any other; nothing is specific to workerd or the bucket.
- **Archives, push and pull.** The audit log is in none of them. No change.
- **Rollback.** Reverting phase 1 leaves some rows empty again. Reverting phase 2 hides the field. The index can stay. Nothing stored becomes invalid.

## Security & policy impact

- **No new scope, approval point or route.** The filter is behind `audit:read` like the list.
- **Tenant isolation.** Unchanged: the site comes from the route.
- **Agents.** They neither set nor read the channel.
- **The risk is over-reading**: a `studio` row taken as proof that a person clicked. §3, the label, the detail line and the threat-model paragraph are there to prevent it.
- **Residual.** A stolen session cookie, or software in the person's browser, is indistinguishable from the person in the audit log. RFC-0060 narrows what such a session can do; this RFC only records that it was a session.

## Open questions

All six were decided on 2026-12-12 with the recommended answer (ADR-0062). Each is kept with its reasoning; the decision ends it.


1. **Should a session request with no browser fetch metadata record `rest`?** Browsers attach `Sec-Fetch-Site` themselves and page script cannot change it (Fetch Metadata §4.2; Baseline since March 2023). So a session request *without* it is not a current browser: a script. That direction can't be forged from a page. The other direction can: a script adds the header and records `studio`. **Recommendation: no.** It reads a client header, which the issue rules out. Browsers send the header only to trustworthy URLs (§3), so a self-host on plain http would label every click `rest`. And it catches only scripts that don't bother to lie. **Decided: no.**
2. **Is an automation run's MCP call `schedule` or `mcp`?** It arrives over MCP, with an automation key, inside a window the scheduler opened. It records `schedule` since RFC-0058 phase A. **Recommendation: keep `schedule`.** "Nobody was at the keyboard" is the fact an owner needs; agents only ever arrive over MCP; and stored rows keep their meaning. **Decided: `schedule`.**
3. **What does a server without auth record?** Today nothing. **Recommendation: `rest`**, read as "the HTTP API, not a verified person's session". It keeps invariant 4 testable. The cost: a developer's own clicks in a local `--no-auth` Studio read "REST API", which is accurate, because that server cannot know who clicked. **Decided: `rest`.**
4. **A full `AuditRow` root schema?** Studio's hand-written `AuditRow` has already drifted from `AuditEntry` (no `runId`, `node`, `seq` or `channel`). A root schema would end that, but a root needs `schemaVersion` (hard rule 3), which changes the REST shape. **Recommendation: not here.** Ship the enum now and file the row schema as its own issue. **Decided: not here**; the row schema is its own issue.
5. **The index now, or when measured?** Studio could instead filter the loaded rows only, like its other filters, with no server filter and no index. **Recommendation: the server filter and the index, together.** Finding the few `cli` or `rest` rows in a long log is the point, and D1 bills rows read. **Decided: the filter and the index together**, migration `0048`.
6. **The label for `studio`: "Studio" or "Studio session"?** **Recommendation: "Studio session".** The second word is the honest part. **Decided: "Studio session".**

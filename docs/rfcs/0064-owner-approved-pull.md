# RFC-0064: `cloudhal pull` with the Owner's approval

- Status: Accepted (2026-12-30, by Halil, with the recommended answer to each of the five questions). See ADR-0063. Built so far: #1000, the server (#1007, rollout step 2), Studio's page (#1011, step 3) and the command (#1016, step 4).
- Author: Halil (Madraka), drafted with Claude · Date: 2026-12-30
- Issue: #998
- Related: RFC-0005 (roles, I1, I7, I15), RFC-0044 (OAuth for agents), RFC-0048 (upload links), RFC-0060 (fresh sign-in, passkeys), RFC-0061 / ADR-0062 (audit channel), RFC-0063 (paged pull and push), [deploy-button.md](../guides/deploy-button.md)
- Blocked by: #1000 (a deploy without `secrets.json` replaces the live secrets), see §6
- Code read: `origin/main`, 2026-12-30. Nothing here is built or tried yet.

## Summary

On a site that Workers Builds deploys, nobody holds the deployment token, so nobody can copy the whole site out. This RFC lets `cloudhal pull` open Studio, where the Owner approves the copy, and gives the command a token that can only read that one site and ends after an hour. `push` and every other operator command stay as they are.

## Motivation

`cloudhal pull` authenticates with `CLOUDHAL_DEPLOY_TOKEN`, which it reads from `.cloudhal/deploy/secrets.json`. Workers Builds starts every build from a fresh clone, so `cloudhal deploy` makes a new token there each time, uses it for the first push and keeps no copy (`deploy/workers-builds.ts`). The owner of such a site gets a 401.

- **Who is affected:** everyone who used the Deploy to Cloudflare button or connected a repository to Workers Builds.
- **What they cannot do:** take a backup, move to another account or to self-hosting, or work on the real content locally. Studio has no export of a whole site either.
- **Why now:** since 0.20.0 a pull works for a site of any size (RFC-0063). The missing credential is what is left.

## Proposal

### 1. What the owner sees

```
$ cloudhal pull
No deployment token here. Approve this copy in Studio:
  https://studio.example.com/pull/approve?…
Waiting for approval (10 minutes, Ctrl-C to stop) …
Approved by Ada. Reading the site …
```

1. The command opens the address in the browser and also prints it.
2. Studio asks for a sign-in if there is none, then shows the site's name, what the copy holds (§4) and **Approve** and **Cancel**.
3. After **Approve** the browser goes back to the command, which reads the site and ends its token.

The command asks only when it has no deployment token, or when the deployment refuses the one it has (401), and only in a terminal. In CI it fails as today, and the message names `--approve`, which forces the question.

A fresh clone has no `state.json`. The admin address is then `--admin-url`, else `domains.studio` from `cloudhal.json`. With neither, the command stops and says to pass `--admin-url`.

### 2. The exchange

The command listens on a free port of `127.0.0.1` and makes a random `verifier` and `state`. This is the loopback redirect of [RFC 8252 §7.3](https://www.rfc-editor.org/rfc/rfc8252#section-7.3) with a PKCE-style check, without an OAuth server behind it.

```
GET  <admin>/pull/approve?site=<id>&challenge=<S256(verifier)>&port=<n>&state=<random>   Studio page
POST /api/sites/:siteId/export-grants          { challenge }        → { id, code, expiresAt }
     → http://127.0.0.1:<port>/?code=…&state=…                      browser, back to the command
POST /api/export-grants/redeem                 { code, verifier }   → { token, expiresAt, siteId, approvedBy }
DELETE /api/export-grants/current              Bearer <token>       → 204, when the pull ends
```

**Cancel** takes the browser to the same address with `error=access_denied` and the `state`, so the command stops waiting (#1011).

| Route | Requirement |
|---|---|
| `POST …/export-grants` | `owner`, plus a sign-in from the last 15 minutes (`FRESH_ROUTES`) |
| `POST /api/export-grants/redeem` | `public`; the code and verifier are the credential; rate-limited per address |
| `DELETE /api/export-grants/current` | the export token itself |
| `GET /api/sites/:siteId/export-grants`, `DELETE …/export-grants/:grantId` | `owner`: the running copy and **Stop** in Studio (§5) |

The `code` lives for 2 minutes and works once. The token (`chx_` and 256 random bits) lives for 1 hour from redemption. A pull that needs longer stops with a message; running it again asks again and does not download stored media twice.

### 3. What the token opens

A new route requirement, `export-grant`, marks routes that accept the deployment token **or** an export token for the site in the path. It covers exactly these:

- `GET /api/admin/features` (with an export token, `siteId` may only be the token's site)
- `GET /api/admin/sites/:siteId/export`, `/export/nodes`, `/export/snapshots`, `/export/ledger`
- `POST /api/admin/sites/:siteId/export/objects` (a read; it is a POST because it takes a list of hashes)
- `GET|HEAD /api/admin/sites/:siteId/media/:sha256`

These reads are already bound to the site in the path: a cursor or hash of another site returns nothing (`export-pages/objects.ts`). What is new is the check that the path names the token's site.

The older one-piece `GET …/bundle` stays with the deployment token: any deployment that knows export tokens also has pages.

### 4. What a copy holds

The same as `cloudhal export` ([site-archives.md](../guides/site-archives.md)): every node including drafts, the whole edit history, media files and the list of taken-down content. It includes the names of people who made changes. It does not include accounts, sessions, roles, agent keys, reader comments, analytics, the audit log, schedules, approvals or secrets.

### 5. Storage and audit

```sql
-- the next free migration
CREATE TABLE export_grants (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  challenge TEXT NOT NULL,
  code_hash TEXT NOT NULL UNIQUE,
  token_hash TEXT UNIQUE,          -- NULL until redeemed
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,        -- the code's, then the token's
  ended_at TEXT
);
```

Redeeming is one guarded `UPDATE … WHERE code_hash = ? AND token_hash IS NULL AND expires_at > ?`, so two requests cannot both win. Expired rows go with the next approval. The table joins `SITE_TABLES`, so deleting a site removes its rows.

Three audit rows, with ids only: `export.approve` (who, which site), `export.start` (the token was issued) and `export.end` (finished by the command, or stopped in Studio). Single page reads are not logged. A pull with the deployment token leaves no audit row today, and this RFC does not change that.

Site settings shows a running copy with **Stop**, which ends its token at once.

### 6. #1000 comes first

Today a fresh clone has no local site, so `cloudhal deploy` stops there. After a pull it has one. The next local `deploy` would then create new secrets and, when the Workers' name is the site's slug (as with the button), upload them over the live ones. Sealed data such as commenters' email addresses could then no longer be read. This feature would lead people straight to that bug, so it ships only after #1000 is fixed.

### Invariants

1. An export token never writes, and never reads another site or anything outside the list in §3. `test/route-scopes.test.ts` pins that list.
2. Only the Owner creates one, in a session, with a recent sign-in. Agent keys and OAuth tokens cannot (I7, I15).
3. Every call checks the row and that its person is still the Owner. Losing the role ends the token at the next call.
4. The database holds only hashes of the code and the token. Neither appears in audit rows or logs.
5. Studio sends the code only to `127.0.0.1`. The page takes a port number (1024–65535), never an address.
6. The command keeps the token in memory and never writes it to disk.

## Alternatives considered

| Option | Pros | Cons | Why not |
|---|---|---|---|
| **Approved pull** (this RFC) | Nothing long-lived to lose; uses the paged pull as it is; the result is a working local copy | New table, page and requirement kind; needs a browser | Chosen |
| Reuse the OAuth server (RFC-0044) | Code, consent page and revocation exist | Its tokens make an *agent*, which must never hold a person's powers (I7) and which REST refuses (I15); can be switched off per deployment | Would weaken two rules to save one table |
| Device code: the terminal shows a code, the person types it in Studio | Works over SSH | An attacker can start it and talk the Owner into approving ([RFC 8628 §5.4](https://www.rfc-editor.org/rfc/rfc8628#section-5.4)); with a loopback redirect the code lands on the Owner's own computer | Weaker against phishing |
| **Download** in Studio | No command line needed | A Worker would have to build one file from a site of any size, within its memory and query limits. That is the problem RFC-0063 solved by paging | Possible later, on top of the pages |
| A long-lived operator key made in Studio | Would also serve `push` and CI | A stolen key rewrites every site until someone notices | Too much power for reading out |
| Keep the token in a Workers Builds secret | No new code | Everyone has to set it up by hand; it opens every operator route; values cannot be read back from Cloudflare | Moves the problem |

## Compatibility & migration

- **Contracts:** no change, `schemaVersion` stays.
- **Database:** one new table. An older admin Worker ignores it, so rolling back is safe.
- **New CLI, older deployment:** the deployment does not list `features.exportGrants`. That answer needs a credential, so the command asks the public `GET /api/health` instead, which gains `exportGrants: 1`. Without it the command says to update the deployment.
- **Older CLI:** works as before with the deployment token.
- **Self-host:** the same routes. The deployment token stays the normal way there.
- **`cloudhal studio --no-auth` and the playground:** no Owner to ask. The routes answer 404, in a playground 403 like every operator route.

## Security & policy impact

| If this leaks or happens | What it allows |
|---|---|
| The token | Reading one whole site, drafts and history included, for at most an hour. No writes, no other site, no accounts, comments or secrets |
| The code from the browser's address bar | Nothing without the `verifier`, which never leaves the command |
| Someone sends the Owner an approval link | If approved, the code goes to the Owner's own computer, not to the sender |
| Another program on the Owner's computer takes the port | It gets the code but has no `verifier` |
| A program on that computer starts its own pull and the Owner approves | It gets the copy. The page therefore says to approve only a pull you just started |
| An agent that drives the Owner's signed-in browser | It could approve within 15 minutes of a sign-in. Agent keys and consent have the same gap today (RFC-0060); accepted for this version (question 3) |

No new scope, and no change for agents. `threat-model.md` gets a row for the export token.

## Rollout

1. #1000.
2. Server: table, routes, requirement kind, audit rows. Tests on sqlite and D1: single use, expiry, wrong verifier, wrong site, lost role, and every other admin route refusing the token.
3. Studio: the approval page, the running copy with **Stop**, words in every language.
4. CLI: asking, the loopback listener, `--approve`, the deploy-button guide.
5. A real pull from a Workers Builds site, compared by node, snapshot and media counts.

## Open questions, answered

Halil took the recommended answer to all five on 2026-12-30.

1. **Who may approve?** Only the Owner. A copy holds every draft and the full history, and widening it later is easy.
2. **How long does the token live?** 1 hour. Shorter breaks large sites on slow lines; longer helps only a thief.
3. **Is a sign-in from the last 15 minutes enough?** Yes, the rule for agent keys and member roles. A passkey each time would be safer, but Owners without one would need another way.
4. **What about a computer without a browser (SSH)?** Not in this version. Run the pull on your own computer, then move the archive. Showing a code to paste would bring part of the phishing risk back.
5. **Does `push` follow the same way?** Decided separately. It replaces a live site, so it needs its own RFC.

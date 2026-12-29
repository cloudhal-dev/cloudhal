# RFC-0060: Studio sign-in with passkeys

- Status: Accepted (2026-12-12, by Halil, with every open question's recommended answer; see §"Open questions"). Decision record: ADR-0061. Phases 0–4 are to be built; phase 5 is decided after phases 0–4 have run for a release.
- Amendment (2026-12-12, #793): phase 0 passed; its answers are in §0, "Phase 0 results".
- Addendum (2026-12-14, #828): phase 5, accounts with a passkey and no password. **Accepted** 2026-12-28 by Halil, with the recommended answers; see §"Addendum: phase 5".
- Author: Halil (Madraka), drafted with Claude · Date: 2026-12-12
- Issue: #395 (step 1; step 2, several signed-in accounts, stays deferred). Research: #388.
- Related: ADR-0010 (Better Auth), RFC-0005 (roles, invites, reset links, §11 one organization per deployment), RFC-0036 §5 (the playground has no sign-in), RFC-0044 §4 (the OAuth sign-in and consent pages), RFC-0047 (self-host on workerd), RFC-0056 §"Rejected and deferred" (Studio and browser agents), RFC-0057 §6 (the 15-minute fresh sign-in), `docs/security/threat-model.md` (promises 2, 5, 6).
- Code read (`origin/main` at `668c41b7`): `packages/api/src/auth.ts`, `auth/{instance,types,principal}.ts`, `auth-node.ts`, `routes/{forms,members,password-reset,instance}.ts`; `packages/cloudflare/src/admin-worker.ts` (`adminAuth`); `packages/cli/src/commands/{studio,studio-options,studio-auth}.ts`, `selfhost/{settings,start,workerd-config}.ts`; `packages/storage/migrations/0002_auth.ts`; `apps/studio/src/lib/auth.ts`, `routes/{LoginPage,AccountPage}.tsx`.
- Sources read on 2026-12-12:
  - `@better-auth/passkey@1.7.30` as published on npm (`dist/index.mjs`, `dist/client.mjs`, `dist/index-*.d.mts`). The repo's catalog pins Better Auth at 1.7.30 (`pnpm-workspace.yaml`); the plugin is its own package and is **not installed** today.
  - `better-auth@1.7.30` in `node_modules`: `plugins/last-login-method`, `api/routes/session.mjs` (`freshSessionMiddleware`), and `@better-auth/oauth-provider@1.7.30` (`oauth_query` hooks).
  - `@simplewebauthn/server@13.3.3` (`helpers/iso/isoCrypto/getWebCrypto.js`, README).
  - [WebAuthn Level 3](https://www.w3.org/TR/webauthn-3/) (RP ID; [validating the origin](https://www.w3.org/TR/webauthn-3/#sctn-validating-origin)), [passkeys.dev](https://passkeys.dev/docs/use-cases/bootstrapping/) (autofill), [Better Auth passkey docs](https://better-auth.com/docs/plugins/passkey).

## Summary

Studio members can add passkeys to their account and sign in with one, offered by the browser's autofill on the sign-in field, with no password typed. A passkey is a complete sign-in on its own, next to the password, which stays; recovery uses the paths Studio already has. The same ceremony becomes Studio's step-up: a touch renews the 15-minute "fresh sign-in" that RFC-0057 introduced, and that check extends to the sensitive actions RFC-0056 deferred.

## Motivation

- **The password is the only way in.** Studio has email and password and nothing else (`emailAndPassword` in `auth/instance.ts`). An Owner's password is the whole deployment: every site, every key, every approval. It can be phished, reused and guessed; a passkey can't be.
- **#388 stopped one step short.** The guest-only `/login`, the field hints and the remembered accounts shipped in 0.12.0. The step that makes "last used account" real is the browser offering the account itself, which is passkey autofill.
- **Re-authentication is awkward today.** Form destinations already need a sign-in from the last 15 minutes (`Principal.signedInAt`, `FRESH_SIGN_IN_MS` in `routes/forms.ts`), and the only way to renew it is to sign out and type the password again. RFC-0056 wants the same check on approvals, elevations, key minting, OAuth consent and member changes, "ideally with passkeys". Without a one-touch renewal, that check is too costly to widen.
- **Why an RFC.** It adds an auth table and a dependency to both Workers, fixes the relying-party identity of every deployment (a choice that can't be changed later without voiding every passkey), and changes who can approve what.

## Proposal

### 0. Facts this design rests on

Each was read in the published 1.7.30 package or in this repo; the phase 0 gate (§10) re-checks them in a test before anything ships.

| # | Fact | Where |
| --- | --- | --- |
| F1 | The plugin is `@better-auth/passkey`, with a server entry and `./client`. It depends on `@simplewebauthn/server` ^13.3.2 and `@simplewebauthn/browser` ^13.3.0 | npm metadata |
| F2 | One table, `passkey`: `id`, `name?`, `publicKey`, `userId` (→ `user.id`, indexed), `credentialID` (indexed, **not unique**), `counter`, `deviceType`, `backedUp`, `transports?`, `createdAt?`, `aaguid?`. There is **no last-used column** | `src/schema.ts` in `dist/index.mjs` |
| F3 | Endpoints: `GET /passkey/generate-register-options`, `POST /passkey/verify-registration`, `GET /passkey/generate-authenticate-options`, `POST /passkey/verify-authentication`, `GET /passkey/list-user-passkeys`, `POST /passkey/delete-passkey`, `POST /passkey/update-passkey` | `dist/index.mjs` |
| F4 | Registration needs a session that is fresh (`freshSessionMiddleware`, Better Auth's `freshAge`, one day by default) unless `registration.requireSession` is `false`. Delete and rename need only a session and ownership of the row | same |
| F5 | `verify-authentication` finds the row by `credentialID`, verifies, writes the new `counter`, and **always creates a new session**. It has no second-step mode and does not look at an existing session | same |
| F6 | `rpID` and `origin` are static options. Unset, the RP ID is `baseURL`'s hostname (else `localhost`), and the expected origins are `baseURL`'s origin plus the origin the credential reports **when `trustedOrigins` lists it exactly** | `getRpID`, `getExpectedOrigins` |
| F7 | Attestation is always `none`. Defaults: `residentKey: "preferred"`, `userVerification: "preferred"`; user verification is enforced only when the option says `"required"` | `generateRegistrationOptions` call |
| F8 | The challenge is a `verification` row, single-use (`consumeVerificationValue`), named by a signed cookie `better-auth-passkey`, valid 300 s | same |
| F9 | The plugin opens a database transaction only when registration is asked to create a session (`createSession`), which this design never does | `verifyPasskeyRegistration` |
| F10 | The client adds `signIn.passkey({ autoFill })`, `passkey.addPasskey({ name, authenticatorAttachment })` and the `listPasskeys` atom; delete and rename are plain endpoint calls | `dist/client.mjs` |
| F11 | `last-login-method` already maps `/passkey/verify-authentication` to `"passkey"`; it writes a non-HttpOnly cookie for 30 days and, with `storeInDatabase` off, no column | `better-auth/dist/plugins/last-login-method` |
| F12 | SimpleWebAuthn's server takes its crypto from `globalThis.crypto` (WebCrypto) | `getWebCrypto.js` |
| F13 | The admin Worker and the self-host image build Better Auth per request with `baseURL: url.origin`, the origin the request came to. `cloudhal studio` builds it once with `--base-url` or `http://localhost:<port>` | `adminAuth`, `studioAuthOrigins` |
| F14 | Auth tables are storage migrations only, generated with `getMigrations(...).compileMigrations()` and checked in. None has a contract schema | `0002_auth.ts`, ADR-0010 |

Not yet verified, and therefore gates in phase 0: the bundle of `@simplewebauthn/server` and its `@peculiar/*` dependencies loads on workerd without a Node-only import (hard rule 5) and within the admin Worker's size budget; the membership hook sees the session a passkey sign-in creates (§3); how an OAuth request continues after a passkey sign-in (§7).

**Phase 0 results** (#793, 2026-12-12). The gate passed. Its tests are `packages/api/test/passkey-gate.test.ts` (sqlite and Miniflare D1) and `packages/cloudflare/test/passkey-workerd.test.ts` (workerd). Both use a software authenticator: a P-256 key, `none` attestation, flags chosen per test.

| Question | Answer |
| --- | --- |
| Does the bundle load on workerd, with no Node-only import? | **Yes.** In a Worker with the prelude, on the D1 binding, the plugin registers a passkey and signs in with it, taking its crypto from WebCrypto (F12). The admin Worker's bundle gains no new `node:` import; the three it has (`node:crypto`, `node:fs/promises`, `node:path`) were there before |
| Does it fit the size budget? | **Yes**, measured with `wrangler deploy --dry-run` on the admin Worker's entry. Without the plugin: 13,452 KiB, 2,596.5 KiB gzip. With it: 14,178 KiB, 2,727.0 KiB gzip. That is +726 KiB, +130.5 KiB gzip, leaving 345 KiB of the free plan's 3 MiB compressed limit (it was 475 KiB). Phase 1 adds a size check on the admin Worker so later growth is seen |
| No transaction (F9)? | **Confirmed.** Registration without `createSession`, and sign-in, complete on D1, which has none, and on the Node auth database |
| Does the membership `after` hook see the session a passkey sign-in creates (§3)? | **Yes.** `ctx.context.newSession` is set on `/passkey/verify-authentication`, as on `/sign-in/email`, so phase 1 adds that path to the existing check |
| Does `oauth_query` survive `verify-authentication` (§7)? | **Yes, for the hooks.** The endpoint's schema lists only `response`, but a `before` hook sees `ctx.body.oauth_query`. The OAuth provider's `before` hook matches on exactly that, and its `after` hook matches on the session cookie that the sign-in sets. So §7's first way (sending `oauth_query` with the assertion) should work. Phase 3 still proves the whole flow reaches consent with the provider mounted |
| User verification, origin and RP ID | With `userVerification: "required"`, an assertion without the UV flag is refused (400). So is one from another origin, and one for another RP ID |

One more finding supports §6. Under wrangler's local server the Worker sees the request URL, and its `Origin` header, as `http:`, while the browser signs `https:` into `clientDataJSON`. Taking the expected origin from the request would then refuse every ceremony. The same happens behind any proxy that rewrites the scheme. So phase 1 takes the RP ID and origin from configuration wherever one is set, and from the request only on Cloudflare's deployed Worker, where the URL is the browser's.

**Phase 1 notes** (#794, 2026-12-12). How the server half was built, where it differs in detail from the text below:

- **Migration `0051_passkeys`.** It was generated from the plugin's schema with the two Cloudhal columns added. The gate test now also checks that Better Auth's `compileMigrations()` finds nothing left to add.
- **`lastUsedAt` and `rpId`.** They are written by Cloudhal's own wrappers around `verify-authentication` and `verify-registration`, after a `200`, with the `SqlDriver`, not from the plugin's hooks. Those wrappers sit in front of the plugin in `packages/api/src/routes/passkeys.ts`, as do the 10-per-member count (`409 passkey_limit`), the name check (`400`) and the fresh sign-in for adding (`403 fresh_sign_in_required`, Cloudhal's 15 minutes, before the plugin's own one-day `freshAge`). The plugin's `list-user-passkeys` is fenced (`404`) along with delete and rename; Studio reads `GET /api/account/passkeys`, which never returns the credential ID or the key.
- **Where passkeys work (§6).** This is `CLOUDHAL_STUDIO_ORIGIN` on Cloudflare (`cloudhal deploy` sets it for a custom Studio domain), or `CLOUDHAL_BASE_URL` when that pins the deployment (#750). With a pin, any other host offers none.
  - **Self-host:** the image's config writes `CLOUDHAL_PASSKEYS=pinned`, so only `CLOUDHAL_BASE_URL` counts and, without it, `features.passkeys` is `false`.
  - **Rollback:** `CLOUDHAL_PASSKEYS=off` (any runtime) turns them off. Rows stay.
  - **Not offered:** plain `http` beyond `localhost`, or an IP address.
  - **`cloudhal studio`:** without `--base-url` it uses the RP ID `localhost`, with its port and the Studio dev server as origins.
- **Not done here:** the size check on the admin Worker that phase 0 promised. It has its own issue.

**Phase 2 notes** (#795, 2026-12-13). The Studio half, where it differs in detail from §2 and §4:

- **The name is asked before the browser's prompt, not after,** so one registration carries it and one audit row names it. It is prefilled from the device label. The plugin's `getAuthenticatorName` is only exported from its server package, and importing it would put server code into Studio.
- **"Set a new password"** is `POST /api/account/passkeys/password`. A session counts as opened by a passkey when it began in the last 15 minutes and one of the person's passkeys was used within a minute of its start (`403 passkey_sign_in_required` otherwise).
- **The notice** reads `addedSinceLastSignIn` from `GET /api/account/passkeys`: the passkeys created after the person's previous live session began and before this one. Where older sessions have expired, the window only grows, so the notice can show more but never less.
- **Members:** managers see each member's `passkeys` count, which the reset-link dialog and "Remove passkeys" use.

**Phase 3 notes** (#796, 2026-12-13). The sign-in half, where it differs in detail from §5 and §7:

- **§7 took the first way.** Studio sends `oauth_query` with `verify-authentication`, and the provider answers `{redirect: true, url}` to the consent screen, as it does for a password. This is tested by `packages/api/test/passkey-oauth.test.ts` (shared suite `testing-passkey-oauth.ts`, sqlite and D1). Its test "continues to consent after a passkey sign-in that carries oauth_query, then issues tokens" goes on through consent to the token. The OAuth sign-in page therefore has autofill and the button. The fallback (back to the authorization endpoint) is not built.
- **Not `signIn.passkey()`.** The client's `signIn.passkey()` writes its own body, so `oauth_query` could not be added. It also cannot be cancelled from outside. So Studio calls the plugin's two endpoints with `@simplewebauthn/browser` directly (`lib/passkey-client.ts`, `signInWithPasskey`). Studio now depends on that package at the version the plugin resolves (13.3.0, a catalog entry), so both share one `WebAuthnAbortService`. Cancelling uses an `AbortSignal`, which calls `cancelCeremony()` only while its own ceremony is pending. The module is imported only on `/login` and only when passkeys are offered.
- **How the signed-out page knows.** `/api/instance` is members-only, so a signed-out `/login` cannot read `features.passkeys`. The public `GET /api/sign-in-options` answers `{ passkeys }` with the same test (never on a playground) and names no account. The button, autofill and the field's hint follow it.
- **When autofill runs.** It runs while the sign-in fields are on the page, not just on mount, because conditional mediation needs the `webauthn` field. So it starts again after a switch back from sign-up, after the remembered-account chooser, and after a failed password or button attempt.
- **The field's hint.** It becomes `username webauthn` only where the button would show (`/api/sign-in-options` says `passkeys` and the browser has `PublicKeyCredential`). Without WebAuthn the page is byte-for-byte what it was.
- **"Last used"** is Better Auth's `last-login-method` in cookie mode, mounted only beside the passkey plugin. The badge shows only where passkeys are offered, on the button of the method the cookie names (`email` or `passkey`).
- **Challenge rows.** The hourly system job `auth.verification.prune` (`packages/api/src/verification-prune-job.ts`) deletes expired `verification` rows of any kind. It runs four statements of up to 500 rows each, with no transaction, and runs wherever `oauth.clients.prune` does: the admin Worker's `adminSystemJobs` (and so the self-host image) and Node's `localSystemJobs`.
- **The browser test** is `scripts/passkey-browser.ts`, CI job `passkey-chrome`. It registers through the plugin's endpoints with `navigator.credentials.create`, not through the Account page's dialog, then signs in by autofill with nothing clicked.

**Phase 4 notes** (#797, 2026-12-13). The step-up, where it differs in detail from §8:

- **One guard.** The window is `freshSignInGuard` (`packages/api/src/fresh-sign-in.ts`), after the route guard on `/api/*`, with a table of routes. It covers:
  - `POST /api/agent-keys`; `PATCH /api/agent-keys/:id`, only for a mode more autonomous than the key's own (otherwise a permanent mode change would get round the elevation's check); `POST /api/agent-keys/:id/elevation`;
  - `POST /api/agent-grants/consent`, only with `accept: true`;
  - `PATCH` and `DELETE /api/members/:userId`, `PUT /api/members/:userId/sites`, `POST /api/members/:userId/password-reset`, `DELETE /api/members/:userId/passkeys` and `POST /api/invites`;
  - Better Auth's `POST /api/auth/change-password`, for a member's session only;
  - `POST /api/sites/:siteId/approvals/:approvalId/approve`, only for a pending request filed by the approver's own agent. Every elevation request is one, so `auto` elevations are covered.

  Adding and removing a passkey and the form destinations keep their own checks. The passkey password reset (`POST /api/account/passkeys/password`) is not a change-password call, and ownership transfer keeps its password. Revoking a key, ending an elevation, declining consent, denying a request and revoking an invite stay free.
- **Who is refused.** Agent keys and OAuth access tokens are refused by the route guard before the window is checked (403 `forbidden`). Any other principal without `signedInAt` is never fresh. Servers without accounts and playgrounds have no sign-in to ask for. A session that began after the server's clock (skew between instances) counts as fresh; before this change such a session was refused.
- **The confirmation reaches the server** as `POST /api/account/step-up` {replacedSessionId}, sent after the passkey sign-in. The session must have been opened by a passkey in the last 15 minutes, as §4's password reset judges it (403 `passkey_sign_in_required` otherwise). The route ends the replaced session only when it is another session of the same person, and writes `account.step-up` with `{method: "passkey"}`. "Sign in again" cannot be told apart from any other sign-in, so it writes no row: `method: "password"` is never recorded.
- **Studio asks wherever the refusal happens.** Studio's API client hands a `fresh_sign_in_required` answer to one "Confirm it's you" dialog (`StepUpDialog`, mounted beside the router). It offers Confirm with passkey where the server has passkeys, the browser has WebAuthn and the person holds one, and Sign in again otherwise. Once the person confirms, the client sends the same request again, so key minting, consent, members and approvals need no screen of their own. The banner of §2 and of form destinations has the same button, and a retry: adding opens the dialog again, a removal or a save is sent again. The password change, which goes through Better Auth's client, shows the banner.
- **`Permissions-Policy: tools=()`** is sent by `apps/studio/public/_headers`, the admin Worker's shell (merged into a policy already there) and `cloudhal studio`, and in dev by Vite.
- **Revisit:** granting `auto` (an elevation, or a key's mode) still needs only a fresh window, not a confirmation for each action. Whether it should is open question 4's follow-up, to decide after a release with this window.

### 1. Data

**A storage migration, no contract schema** (F14). It takes the next free number at implementation, coordinated with the PM. It holds:

1. the plugin's `passkey` table, generated as `0002_auth` was;
2. a **unique** index on `credentialID`. The plugin looks rows up by it and only indexes it (F2); WebAuthn requires the relying party to refuse a credential ID it already knows;
3. two nullable columns Cloudhal owns, written with the `SqlDriver` and never through Better Auth's adapter:
   - `lastUsedAt`, set from the plugin's `authentication.afterVerification` hook;
   - `rpId`, set when the row is made, so Studio can say where a passkey works (§6).

Nothing else is stored: no attestation, no device name beyond what the member types, no IP. The public key and the credential ID are not secrets. `aaguid` names an authenticator model, not a device, and privacy-preserving platforms send zeros.

**Limits**, enforced in the `before` hook, since the plugin has none: at most 10 passkeys per member; a name is 1–64 characters after trimming.

### 2. AccountPage: add, list, rename, remove

A new **Passkeys** `SectionCard` between Password and Sessions, in its own module (`AccountPage.tsx` is 767 lines; the ratchet is 800).

- **Add.** A button, shown where `PublicKeyCredential` exists. It runs `passkey.addPasskey`, then asks for a name, prefilled from the plugin's `getAuthenticatorName(aaguid)` or the device label Sessions already computes.
- **List.** Name, added, last used, where it works (`rpId`, shown only when it differs from the current host), and one badge from `backedUp`: *synced* or *this device only*.
- **Rename and remove** go through Cloudhal routes, `PATCH` and `DELETE /api/account/passkeys/:id`, as membership does (RFC-0005 I3). The plugin's `delete-passkey` and `update-passkey` answer 404 to requests, like its organization endpoints.
- **Fresh sign-in.** Adding and removing need a sign-in from the last 15 minutes: the same `fresh_sign_in_required` answer and banner as form destinations, tighter than the plugin's one day (F4). Renaming does not.
- **Audit.** `account.passkey-added`, `-renamed`, `-removed`, with the passkey's id and name; never the credential ID or key.
- **An Administrator can remove a member's passkeys** (`members:manage`, the rank rule of removal, never the Owner's, audited as `member.passkeys-removed`): the answer to a lost or stolen device. Removing a member deletes their passkeys, as it revokes their sessions and disables their keys.

### 3. One factor or two

| Option | What it means | Verdict |
| --- | --- | --- |
| **A. A passkey signs in on its own, next to the password** | Either the password or a passkey opens a session. The passkey requires user verification, so it is possession plus a biometric or PIN | **Recommended** for phases 1–4 |
| B. Password, then passkey | The passkey is a second step | The plugin has no such mode (F5). It also keeps the phishable step and loses autofill, which is the point of #395 |
| C. Passkey only | The account has no password | Deferred to phase 5 as an opt-in. **Owner decision** |

With A:

- **`userVerification: "required"` and `residentKey: "required"`.** The first makes a passkey two factors in one gesture (and F7 says it is enforced only then). The second makes every passkey discoverable, which autofill needs.
- **Sign-up and invitations do not change.** The first Owner and every invited member still set a password (`first-user`, invite acceptance). Registration needs a session (F4), so a passkey can never create an account, and `signUp: "closed"` keeps meaning what it says. After the first sign-in without a passkey, Studio offers "Add a passkey" once, dismissible.
- **The membership rule covers both doors.** Today the `after` hook refuses a sign-in without a membership on `/sign-in/email` only. It must do the same on `/passkey/verify-authentication`.
- **What A does not give.** While the password works, the account is as phishable as the password. A gives members a phishing-resistant path and Studio a cheap step-up (§8). Only C removes the weak door, which is why it is listed and not rejected.

**Phase 5 (C), if the owner wants it:** a member with two passkeys, or one synced passkey, may turn password sign-in off for their own account. An Administrator's reset link turns it back on. A deployment-wide "Administrators and the Owner must use a passkey" rule is left for later.

### 4. Recovery

Because the password stays, losing a passkey loses nothing: sign in with the password, remove the passkey, add a new one. The remaining cases use what exists.

| Lost | Path | New? |
| --- | --- | --- |
| A passkey or its device | Password sign-in; remove it under Account. If the device was stolen and the member can't sign in, an Administrator removes their passkeys (§2) | The Administrator action |
| Password, passkey still works | Sign in with the passkey; set a new password under Account. This needs the *current* password today, so Account gains "Set a new password" behind a fresh passkey sign-in | Small |
| Both, a member | The email reset where mail is configured (RFC-0011), or an Administrator's one-time link (`chrst_`, RFC-0005) | No |
| Both, the Owner | `cloudhal owner transfer --to <email>` with the deploy token (RFC-0005, "Lockout"); on `cloudhal studio`, the operator owns the database file | No |
| The Studio host changes | Every passkey stops working (§6). Members sign in with the password and add passkeys again | Documented |

**Abuse cases.**

- A reset link does not remove passkeys, and a passkey does not survive as a back door: any reset already revokes the account's sessions, and the Administrator who issues a link for a compromised account also removes its passkeys. The reset page says how many passkeys the account has.
- An Administrator can already take over a non-Owner account with a reset link (an accepted risk in the threat model). Removing passkeys adds no power to that.
- Somebody at an unlocked, signed-in Studio can't add their own passkey quietly: adding needs a fresh sign-in, is audited, and shows in the list. Studio also shows a one-line notice on the next sign-in after a passkey was added.

### 5. Autofill and the sign-in UI

- **The field.** In sign-in mode the email field's hint becomes `autoComplete="username webauthn"` (it is `username` today). In sign-up mode nothing changes.
- **Autofill.** When `/api/instance` reports `features.passkeys` and `PublicKeyCredential.isConditionalMediationAvailable()` resolves true, `LoginPage` starts `signIn.passkey({ autoFill: true })` on mount. The browser lists the member's passkeys in the field's suggestions; picking one signs in. The pending request is cancelled when the member switches to sign-up, submits the password form or starts the button's ceremony.
- **The button.** "Sign in with a passkey" under the form runs the same call without `autoFill`, for browsers without conditional mediation and for security keys. It is hidden where `PublicKeyCredential` is missing, which includes every insecure context.
- **Fallback.** The password form is always there. A cancelled or failed ceremony shows no error unless the member pressed the button.
- **"Last used".** `last-login-method` in cookie mode (F11), so no column. The badge sits on the passkey button or the password form's submit. It names a method, never an account, and the remembered accounts of #390 stay as they are.
- **Cost.** Each visit to `/login` that starts autofill writes one `verification` row, valid five minutes (F8). The options endpoint gets its own rate rule, and expired rows are pruned with the hourly jobs.
- **Words.** Every string goes through `useT()`; the section's words live in a lazy namespace (hard rule 10). The UI is Kumo only (hard rule 7).

### 6. Where it runs: the RP ID

A passkey is bound to its RP ID for life. The rule: **the RP ID is the exact host members open Studio at, never a parent domain.** A parent domain would let every sibling host ask for assertions, and a deployment's sites, which render agent-written content, are often siblings of its Studio.

| Runtime | RP ID and expected origin | Notes |
| --- | --- | --- |
| Admin Worker on Cloudflare | The request's host and origin (F13), or the pinned origin when `CLOUDHAL_STUDIO_ORIGIN` (new, optional) is set | Cloudflare only routes hosts the Worker is bound to. A Worker reachable at two hosts (`workers.dev` and a custom domain) has two sets of passkeys unless pinned; with the pin, the other host shows no passkey UI |
| Self-host image (workerd) | `CLOUDHAL_BASE_URL`'s host and origin. **Without it, passkeys are off** | Here the `Host` header is whatever the proxy forwards, so it is not trusted as an identity. The image passes `CLOUDHAL_BASE_URL` to the admin Worker, which it does not do today |
| `cloudhal studio` with `--base-url` | That origin | Built once (F13) |
| `cloudhal studio` on loopback | `localhost`; origins `http://localhost:<port>` and the Vite dev server, which `trustedOrigins` lists exactly (F6) | An RP ID has no port: every local project shares `localhost`, so the browser may offer a passkey from another project, and the sign-in then fails cleanly. `127.0.0.1` and LAN addresses can't have passkeys (an IP is not an RP ID, and plain `http` beyond `localhost` is not a secure context); the UI is hidden there |
| Playground | None | `/api/auth/*` answers 403 there (RFC-0036); the plugin is not mounted and `features.passkeys` is false |
| Studio on another host than the API | Not supported | Studio is same-origin with its API (`lib/auth.ts`). Related Origin Requests are out of scope |

`/api/instance` gains `features.passkeys`, true only when the runtime has a usable RP ID. `origin` is always set explicitly from the same source as `rpID`, so a request can never choose what it is verified against.

**Owner decision:** the hosted Cloud's RP ID, because it can't be changed afterwards. Recommended: each tenant's exact Studio host.

### 7. The MCP OAuth sign-in page (RFC-0044)

The provider's `loginPage` is Studio's `/login`, opened with the signed request in the query string, and `LoginPage` posts it along with the password as `oauth_query`. A passkey must work there too: an MCP client's first connection is exactly when a member is sent to sign in.

- **Autofill and the button work on that page as on any `/login`.**
- **Continuing the request.** The provider's `before` hook picks `oauth_query` out of any request body and its `after` hook acts on any response that sets the session cookie, so sending `oauth_query` with `verify-authentication` should continue to the consent screen. This is read from the source, not run. If the passkey endpoint's body check drops the field, Studio instead sends the browser back to the authorization endpoint with the original request, now signed in. Phase 3's test decides which; until it passes, the OAuth sign-in page keeps the password form only.
- **Consent** gets the step-up of §8: approving a client needs a fresh sign-in, which a member who just signed in has.

### 8. Step-up and audit: what this RFC takes from RFC-0056

**The mechanism needs no new state.** A passkey sign-in always creates a new session (F5), and `Principal.signedInAt` is the session's creation time. So "confirm it's you" is `signIn.passkey()` run in place: one touch, a new session, `signedInAt` is now, and the refused call is retried. Studio's fresh-sign-in banner gains **Confirm with passkey**; members without a passkey keep today's path. Two rules make it safe:

1. Studio checks that the confirmed user is the signed-in one; if not, it treats it as a change of account and reloads.
2. The session it replaces is revoked, so step-ups don't pile up sessions.

| RFC-0056's measure | Here? | Why |
| --- | --- | --- |
| Step-up for key minting, granting elevations, OAuth consent, member changes (role, removal, invites, reset links) | **Yes**, phase 4, plus adding or removing a passkey and changing the password. One window: 15 minutes | Rare, high-impact, and the mechanism is free once passkeys exist. Ownership transfer keeps its password re-entry (RFC-0005) |
| Step-up for approvals | **Owner decision.** Recommended: only for deciding a request from one's own agent, and for `auto` elevations; other approvals stay as they are | This is the hole RFC-0056 names (a browser agent approving its own MCP agent's request). Every approval would nag editors |
| `Permissions-Policy: tools=()` on admin responses | **Yes**, phase 4 | One header, already sent by sites (RFC-0056 §5); Studio registers no WebMCP tools |
| A threat-model paragraph under promise 2 | **Yes**, with the phase that ships each control | The model must say what a browser agent in a signed-in Studio can do |
| An audit `channel` (`studio`, `rest`, `mcp`, `schedule`, `cli`) | **No**, its own issue | It changes the audit contract and every writer, and it does not depend on passkeys |

**What step-up does and doesn't stop.** A browser agent driving Studio can't perform user verification: the prompt belongs to the operating system, outside the page. It *can* act inside a 15-minute window the person opened, and a password manager can fill a password for it. So the window narrows the exposure, and only passkeys make the renewal something an agent can't do. Whether granting `auto` should need a confirmation per action, not per window, is an open question.

**Audit rows** added here: the passkey rows of §2, and `account.step-up` with the method. Sign-ins are not audit rows today, and this RFC does not change that.

### 9. Phases

Each is one sub-issue of #395, with these acceptance criteria.

| Phase | What | Done when |
| --- | --- | --- |
| **0 · Gate** | The dependency on a scratch branch, no product change | The admin Worker bundle builds with the plugin, loads on workerd, has no Node-only import and stays within its size budget. A test with a software authenticator registers and signs in on sqlite and Miniflare D1 without a transaction (F9). The unverified points of §0 are answered and written back into this RFC. A failure here stops the RFC |
| **1 · Server and data** | The migration (§1); the plugin behind `features.passkeys`; the RP ID per runtime (§6); the membership check, limits and rate rules; `lastUsedAt` and `rpId`; the Cloudhal routes and audit rows (§2) | The shared suite passes on sqlite and D1. A non-member's passkey is refused. An assertion for another origin or RP ID is refused. The 11th passkey is refused. The plugin's delete and rename answer 404. Self-host without `CLOUDHAL_BASE_URL` reports `passkeys: false` |
| **2 · Account** | The Passkeys section; the Administrator's removal; the notice after a passkey is added | The full Studio suite, `pnpm design:lint` and `design:shots` pass. Every string is in every language's file |
| **3 · Sign-in** | Autofill, the button, `last-login-method`, the OAuth sign-in page (§7) | A browser test signs in by autofill with a virtual authenticator. The OAuth flow reaches consent after a passkey sign-in. Without WebAuthn the page is what it is today |
| **4 · Step-up** | Confirm with passkey; the fresh check on §8's actions; `Permissions-Policy`; the threat model | Each listed route answers `fresh_sign_in_required` after 15 minutes. A confirmation renews it without leaving the page. Promise 2's paragraph is merged |
| **5 · No password** *(owner decision)* | §3's opt-in | Only if accepted; a short addendum first |

### Invariants

1. A passkey never creates an account, and never signs in someone who is not a member.
2. The RP ID is an exact Studio host taken from configuration or from Cloudflare's routing, never from a header a client can set, and never a parent domain.
3. User verification is required at registration and at every sign-in.
4. Adding and removing a passkey need a sign-in from the last 15 minutes and are audited. The credential ID and public key never appear in an audit row or a log.
5. Agents have no part in any of it: no MCP tool, no key scope, no REST route an agent principal can reach.
6. No interactive transaction (hard rule 4); nothing Node-only on a Worker path (hard rule 5).
7. Removing a member removes their passkeys.

### Out of scope

- **Several signed-in accounts** (`multi-session`, #395 step 2): deferred until one Studio serves several organizations.
- **WebAuthn for site readers** (comments, forms): readers have no accounts.
- Attestation and authenticator allow-lists, Related Origin Requests, passkeys as an OAuth client credential, and the audit `channel`.

## Addendum: phase 5, password-less accounts (2026-12-14, accepted 2026-12-28, #828)

Phases 0–4 shipped in 0.17.0 and have run for a release (0.18.0 is out). §3 option C was left for this addendum: an account whose only way in is its passkeys. This section answers the questions that decide it, each with a recommendation. The owner accepted every recommendation on 2026-12-28; ADR-0061 records it, and implementation sub-issues of #828 follow.

### P0. Facts this rests on

Read in the installed packages (`better-auth@1.7.30` and `@better-auth/passkey@1.7.30`, the catalog's pins; AGENTS.md's table still says 1.7.28) and in this repo on `origin/main` at `08fcff4b`:

| # | Fact | Where |
| --- | --- | --- |
| G1 | `/sign-in/email` looks for a `credential` account with a password. Without one it hashes the given password anyway and answers `401 INVALID_EMAIL_OR_PASSWORD`, the same as a wrong password. So "no password" is simply "no `credential` row", and the sign-in page cannot tell anyone which accounts have one | `api/routes/sign-in.mjs` |
| G2 | Better Auth's own `/reset-password` creates the `credential` row when it is missing (`resetCredentialPassword`). The server-only `setPassword` does the same, and refuses when a password is already set | `utils/password.mjs`, `api/routes/update-user.mjs` |
| G3 | Cloudhal's reset link (`chrst_`, `POST /api/password-reset/complete`, issued by an Administrator or requested by email) calls `staff.setPassword`, which also creates the row when it is missing. **A reset link already turns a password-less account back into a password account.** | `packages/api/src/auth/staff.ts`, `routes/password-reset.ts` |
| G4 | `/unlink-account` refuses to remove a user's last account unless `allowUnlinkingAll` is set. A passkey is not an account, so a member whose only account is `credential` can't drop it through this route. Turning the password off is therefore a Cloudhal route deleting the row (`internalAdapter.deleteAccount`), not this one | `api/routes/account.mjs` |
| G5 | The passkey plugin can register without a session: `registration.requireSession: false` plus `resolveUser({ctx, context})`, where `context` is an opaque string from the options request; `afterVerification` may move the passkey to another `userId`. Today Cloudhal sets `requireSession: true` | `@better-auth/passkey` `dist/index.mjs`, `packages/api/src/auth/passkeys.ts` |
| G6 | `magic-link`, `email-otp` and `one-time-token` plugins ship in `better-auth/plugins`. There is no recovery-code feature outside `two-factor`'s backup codes | `dist/plugins/` |
| G7 | Two Cloudhal routes check the password itself: `POST /api/members/transfer-ownership` (`{userId, password}`) and invite acceptance by an existing account (`staff.verifyPassword`) | `routes/members.ts`, `routes/invites.ts` |
| G8 | Mail is optional everywhere. Without a sender `POST /api/password-reset/request` answers `404 email_unavailable`; the self-host image has a sender only with `CLOUDHAL_SMTP_URL` (#291). An Administrator can't issue a link for the Owner (the rank rule). `cloudhal owner transfer --to <email>` (deployment token) needs a second member to hand the Owner role to | `routes/password-reset.ts`, `selfhost/settings.ts`, `cli/src/commands/owner.ts` |
| G9 | `CLOUDHAL_PASSKEYS=off`, an unset `CLOUDHAL_BASE_URL` on self-host, and a change of Studio host all stop every passkey. With passwords that loses nothing (§4); without them it locks the account out | Phase 1 notes, §6 |

### P1. Turning the password off

Phase 5 is opt-in per member, as §3 said: a member removes their own password under Account.

| Option | Pros | Cons |
| --- | --- | --- |
| **A. A Cloudhal route deletes the `credential` row** (`DELETE /api/account/password`), behind a session opened by a passkey in the last 15 minutes (the test phase 2's "Set a new password" uses) | One row, no schema change; sign-in then fails as any wrong password does (G1); "Set a new password" (phase 2) and every reset link put it back (G2, G3) | A Cloudhal-owned write to a Better Auth table, like `setPassword`'s |
| B. Keep the row with `password` set to `null` | Same effect for sign-in (G1) | `setPassword` and `changePassword` treat a null password differently from no row (G2); two shapes of "no password" to test |
| C. Better Auth's `unlink-account` with `allowUnlinkingAll` | Upstream route | Opens unlinking the last account for every caller (G4); it is not gated on passkeys |

**Recommendation: A.** The preconditions are those of §3: at least two passkeys, or one that is synced (`backedUp`). The member must also hold the password-off session (a passkey sign-in in the last 15 minutes), and the action is audited as `account.password-removed`. Studio shows the account as "Passkey only" under Account and on the Members page (a count, like `passkeys`). The route refuses for the Owner while P5's Owner rule is unmet, and on a playground (403, like `/api/auth/*`).

### P2. Recovery when the only passkey is lost and there is no password

| Option | Pros | Cons |
| --- | --- | --- |
| **1. The email reset link** (`/api/password-reset/request`, RFC-0011) | Built: the link sets a password and recreates the row (G3); 3 mails per address per hour; revokes every session; audited | Needs mail (G8). The mailbox becomes the credential, as it already is for password accounts. The account leaves "passkey only" until the member turns the password off again |
| **2. The Administrator's one-time link** (`chrst_`, RFC-0005) | Built; works without mail (handed over out of band) | Never for the Owner (G8). The Administrator could take over the account, an accepted risk today |
| 3. A recovery link that enrolls a new passkey directly (G5: `requireSession: false`, `resolveUser` checks a single-use hashed token passed as `context`) | The account stays password-less; no password is ever typed | New plugin configuration on the main registration path (the session check moves entirely into Cloudhal's wrapper). A token that registers a credential is more powerful than one that sets a password. More code, and a second recovery flow to test on both runtimes |
| 4. Magic links or email codes (G6) | Familiar | A new standing sign-in method that only needs the mailbox, so the weakest door comes back; already rejected in "Alternatives considered" |
| 5. Recovery codes | No mail, no Administrator | Not in Better Auth outside two-factor (G6): a new table, generation, display once and storage; members lose them |

**Recommendation: 1 and 2, as they are.** Recovery from "no passkey, no password" becomes "a password again". This means recovery always goes through one of today's audited links, never through anything new. Once the member has added a new passkey, they can turn the password off again. Option 3 stays possible later, if members ask to stay password-less through a recovery.

### P3. The Administrator's removal path

Today "Remove passkeys" (`DELETE /api/members/:userId/passkeys`, `members:manage`, the rank rule, step-up of phase 4) answers a stolen device. For a passkey-only member it would leave an account with no way in.

| Option | Pros | Cons |
| --- | --- | --- |
| **A. One action: remove the passkeys and create a reset link.** For a passkey-only member the dialog says so, and its answer carries the link (shown once, as today's reset link) | The account is never left with no way in; one audit row (`member.passkeys-removed` with `{resetLink: true}`); mail sends the link where configured | The dialog differs by account type |
| B. Refuse removal while the member has no password; the Administrator issues a reset link first | No new combined action | Two steps in the wrong order for a stolen device: the thief's passkey works until the second step |
| C. Allow it and leave the account with no way in | Simple | A member locked out until someone remembers the link |

**Recommendation: A.** Removing a member keeps deleting their passkeys (invariant 7). A member removed while passkey-only and invited back later hits invite acceptance's password check (G7). Its answer is P6.

### P4. The MCP OAuth sign-in page (RFC-0044)

Phase 3 already gives that page autofill and the button, and a passkey sign-in continues to consent (`oauth_query`, tested). What is left is the password form, which a passkey-only member may still try.

| Option | Pros | Cons |
| --- | --- | --- |
| **A. No change, plus a generic hint.** A failed password on a server that offers passkeys says "Wrong email or password. If you use a passkey, sign in with it." for everyone | No account-specific signal (G1 keeps the same answer); the button is already one tap away | A passkey-only member needs a second attempt |
| B. Hide the password form when the `last-login-method` cookie says `passkey` | One less wrong turn for the common case | The cookie names a method, not an account; a shared browser hides the form from the next person. Needs a "Use a password" link anyway |
| C. An account lookup before the password ("this account has no password") | Precise | Tells anyone which addresses are members and how they sign in |

**Recommendation: A**, on Studio's `/login` and the OAuth page alike (they are one page). Consent's step-up (phase 4) is satisfied by the passkey sign-in that just happened.

### P5. Self-host without mail, and the Owner

Without mail, recovery option 1 is gone, and for the Owner option 2 is gone too (G8). Today a solo Owner who loses every passkey and has no password has no way back short of editing the database.

| Option | Pros | Cons |
| --- | --- | --- |
| **A. The Owner may turn the password off only when a recovery path exists:** the deployment has a mail sender, or there is at least one other Administrator `cloudhal owner transfer` could promote | No new mechanism; the route explains which is missing | A solo Owner without mail keeps a password |
| B. A deployment-token command that issues a reset link for the Owner (`cloudhal owner reset-link`), next to `owner transfer` | Works for a solo Owner, mail or not; the operator is already root (RFC-0005 open question 7) | A new admin endpoint behind the deployment token, and one more thing the token can do |
| C. No rule; document it | Nothing to build | A real lockout, found when it is too late |

**Recommendation: A now, B if solo Owners ask for it.** For every member without mail, the Administrator's link handed over out of band (option 2) remains the path, and Studio's dialog already shows it once. `cloudhal studio`: the operator owns the database file, and `cloudhal owner transfer --admin-url` reaches it as any deployment.

### P6. The places that still ask for a password

| Where | Today | Recommendation |
| --- | --- | --- |
| Ownership transfer (`POST /api/members/transfer-ownership`) | The Owner's password | Accept a passkey-opened session from the last 15 minutes instead, for an Owner without a password. The step-up dialog of phase 4 already produces one |
| Invite acceptance by an existing account (G7) | That account's password | An existing account with no `credential` row sets a password from the invite, as a new account does. The invite was issued by an Administrator for that address, the same power as a reset link. Audited |
| Change password (Better Auth, `/change-password`) | The current password | Unchanged; a passkey-only member uses "Set a new password" (phase 2) |

### P7. Rollback, host changes and the playground

- **Rollback.** `CLOUDHAL_PASSKEYS=off` must not lock anyone out silently. While it is off and passkey-only accounts exist, `/api/instance` reports their count and the Members page marks them, so an Administrator can send links. `cloudhal doctor` warns before the switch is set. Recommended over keeping the plugin mounted when "off" means off.
- **A change of Studio host** (`CLOUDHAL_STUDIO_ORIGIN`, `CLOUDHAL_BASE_URL`) voids every passkey (§6). `cloudhal deploy` and the self-host config warn when passkey-only accounts exist, and the guides say to send reset links first.
- **Playground.** Nothing changes: it has no sign-in (RFC-0036 §5) and no passkeys, and the new route answers 403 there.

### P8. What the owner decided

Each as recommended, on 2026-12-28.

1. **Phase 5 at all:** yes, as the opt-in of P1 A (recommended), or not now.
2. **Recovery (P2):** today's links, restoring a password (recommended), or also a passkey enrolment link (option 3).
3. **Administrator removal (P3):** remove plus link in one action (recommended).
4. **OAuth and sign-in page (P4):** unchanged, plus a generic hint (recommended).
5. **The Owner (P5):** password-off only with mail or a second Administrator (recommended), or add `cloudhal owner reset-link`.

What follows:
- **Implementation:** one sub-issue for the server half (P1, P3, P6, P7, with tests on sqlite and D1) and one for Studio (Account, Members, the hint), as phases 1 and 2 were split.
- **Invariants:** they gain an 8th, "an account always has a way back that exists on this deployment: a password, a reset link it can receive, or an Owner transfer".
- **Threat model:** promise 6 drops the accepted risk "the password stays valid beside a passkey" for passkey-only accounts.

### Phase 5 implementation notes (server, #947)

- **Invites (P6).** An Editor can invite too and is given the link, so an invite is not always as strong as a reset link. An account without a password takes one from an invite only when the invite was mailed to its address, or when its issuer still holds `members:manage`. Its old passkeys and sessions end in the same batch.
- **Warnings (P7).** `cloudhal doctor` stays offline (RFC-0049). It asks the deployment about such accounts only with `--remote`; offline it warns when `CLOUDHAL_PASSKEYS=off` is set.
- **Setting a password (G2, G3)** was not atomic. It is one batch now, with the end of all sessions for a reset link.
- **The Owner's only Administrator** can't be demoted or removed while the Owner has no password and there is no mail sender.
- **Left open:** a mail sender that is configured but does not deliver counts as a way back. An Owner and an only Administrator who both use passkeys only, without mail, are locked out together when Studio's host changes; the deploy, the start and Studio warn.

### Phase 5 implementation notes (Studio, #948)

- **Before the password goes off,** the dialog lists what is needed and what is missing, says that signed-in devices stay signed in, and explains the person's own way back. That text has five forms, by role, mail and Administrators. The button stays disabled while a condition is known to be missing; the server checks again.
- **The way back of an Owner without mail** has two steps. An Administrator becomes the Owner with `cloudhal owner transfer`, then gives the former Owner a reset link. The former Owner comes back as an Administrator. The dialog says so.
- **The passkey sign-in (P1)** is **Confirm with passkey** (§8), asked in place unless a passkey opened the session in the last 15 minutes.
- **`owner_recovery_required` on a member** can only be met by the Owner: an Administrator who demotes or removes another one is still an Administrator. Its words speak to the Owner.
- **The Team page warns** only when somebody can't sign in or the Owner has no way back, not merely because accounts without a password exist.
- **Account is asked for the password's state even where passkeys are off,** so a person who would be locked out by signing out is told first.

## Alternatives considered

| Option | Pros | Cons | Why not |
| --- | --- | --- | --- |
| Our own WebAuthn code on SimpleWebAuthn | Full control of the table and the step-up | Sessions, cookies and challenges written again beside Better Auth's | ADR-0010 chose Better Auth for identity; the plugin fits with hooks |
| TOTP (`two-factor`) as the second factor | Works everywhere | Phishable, a secret to store, no autofill, a recovery-code flow to build | It answers neither #395 nor the browser-agent case |
| Magic links or email codes | No password | Needs mail, which many self-hosted Studios lack; the mailbox becomes the credential | Not a default we can ship everywhere |
| Passkey as a second step after the password (§3 B) | Familiar "2FA" | Not in the plugin; keeps the phishable step; no autofill | See §3 |
| RP ID from the request everywhere | No configuration | On self-host the `Host` header is the proxy's word | §6 keeps it only where the platform vouches for the host |
| RP ID = the registrable parent domain | Passkeys survive a move between subdomains | Sibling hosts, including sites, could ask for assertions | Invariant 2 |
| A separate step-up token or session flag | Does not replace the session | New state on two runtimes and a second freshness clock | `signedInAt` already is the clock (§8) |

## Compatibility & migration

- **Contracts:** none. No schema, no `schemaVersion`, no `pnpm gen`. `/api/instance` gains one optional feature flag.
- **Storage:** one additive migration (a table, an index, two nullable columns). Nothing existing is rewritten.
- **Dependencies:** `@better-auth/passkey` at the catalog's Better Auth version, in `packages/api` and Studio. It moves with every Better Auth bump, in the same PR.
- **Configuration:** `CLOUDHAL_STUDIO_ORIGIN` (optional, admin Worker); `CLOUDHAL_BASE_URL` reaches the self-host admin Worker. No existing setting changes meaning.
- **Existing deployments:** nothing changes until a member adds a passkey. The step-up of phase 4 is the one visible change for everyone: five kinds of action start asking for a recent sign-in.
- **Rollback:** turn `features.passkeys` off (the plugin is not mounted). Rows stay, passwords still work, nobody is locked out. That holds through phase 4; phase 5 would need its own rollback rule, one reason it is separate.
- **Changing the Studio host** voids passkeys (§4, §6); the self-host and deploy guides say so.

## Security & policy impact

- **New scopes:** none. Passkeys belong to the signed-in person; the Administrator's removal uses `members:manage`.
- **New approval points:** none. Phase 4 adds a freshness requirement to existing ones.
- **Phishing.** The browser and the authenticator bind an assertion to the RP ID, and the server checks the origin against configuration (F6, invariant 2). A proxy on another host gets nothing it can replay. The password remains phishable until phase 5.
- **Counters and cloning.** The plugin stores the new counter after each sign-in (F5). Synced passkeys report zero, so a counter that fails to rise is logged, not refused; refusing would lock out the most common kind.
- **Attestation:** `none` (F7). Studio does not need to know the authenticator's make, and asking would cost privacy and reach.
- **Stored personal data:** per passkey, a name the member typed, a public key, a credential ID, the authenticator model's id, two flags and two times. Removed with the passkey or the member. The `last-login-method` cookie holds one word.
- **Tenant isolation:** rows are per user in the deployment's one organization (RFC-0005 §11); the RP ID is per Studio host.
- **Rate limits:** the options and verify endpoints get rules in Better Auth's database limiter, as sign-in has.
- **Threat model:** promise 6 gains "a passkey never creates an account"; promise 5 the challenge cookie; promise 2 the step-up paragraph and what a browser agent can still do; the accepted risks gain "the password stays valid beside a passkey".

## Open questions

All seven were settled on acceptance (2026-12-12) with the recommended answer.

1. **Password-less accounts (§3 C, phase 5):** not now. Phases 0–4 are accepted; phase 5 is decided after they have run for a release, with a short addendum first.
2. **Step-up for approvals (§8):** only for deciding a request from one's own agent, and for `auto` elevations. Other approvals stay as they are.
3. **The hosted Cloud's RP ID (§6):** each tenant's exact Studio host.
4. **The fresh window:** one constant, 15 minutes, the one RFC-0057 set, for every action. Phase 4 revisits a per-action confirmation for granting `auto`.
5. **Pinning on Cloudflare:** yes. `cloudhal deploy` sets `CLOUDHAL_STUDIO_ORIGIN` when the project has a custom Studio domain, so `workers.dev` never grows a second set of passkeys.
6. **The "Add a passkey" prompt:** shown to every role, once.
7. **Phase 0's unverified points (§0):** tests, not choices. Phase 0 answers them and amends this text; a failure there stops the RFC.

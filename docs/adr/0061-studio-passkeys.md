# ADR-0061: Studio passkeys: a complete sign-in beside the password, the exact Studio host as RP ID, one-touch step-up

- Status: Accepted
- Date: 2026-12-12 (decided by Halil). RFC-0060 was accepted on 2026-12-12 with every open question's recommended answer. Phases 0–4 are to be built; phase 0 is a gate whose failure stops the work.
- Amendment (2026-12-28, [#828](https://github.com/cloudhal-dev/cloudhal/issues/828), decided by Halil): phase 5, accounts with a passkey and no password (below).
- Related:
  - RFC-0060; issue #395 (step 1).
  - ADR-0010: Better Auth for identity.
  - RFC-0005: roles, invites, reset links, one organization per deployment.
  - RFC-0044: the MCP OAuth sign-in and consent pages.
  - RFC-0056 / ADR-0058: Studio and browser agents, deferred there.
  - RFC-0057: the 15-minute fresh sign-in.
  - RFC-0047: self-host on workerd.
  - `docs/security/threat-model.md`.
- Sources:
  - `@better-auth/passkey@1.7.30` as published on npm, and `better-auth@1.7.30` (`last-login-method`, `freshSessionMiddleware`), read 2026-12-12 (RFC-0060 §0, facts F1–F14).
  - `@simplewebauthn/server@13.3.3`.
  - [WebAuthn Level 3](https://www.w3.org/TR/webauthn-3/) (RP ID, [validating the origin](https://www.w3.org/TR/webauthn-3/#sctn-validating-origin)).
  - [passkeys.dev](https://passkeys.dev/docs/use-cases/bootstrapping/) (autofill).
  - The [Better Auth passkey docs](https://better-auth.com/docs/plugins/passkey).

## Context

Studio signs members in with an email and password and nothing else.
- **One password guards everything.** An Owner's password guards every site, key and approval of the deployment, and it can be phished, reused or guessed.
- **Renewing a fresh sign-in is costly.** Form destinations already need a sign-in from the last 15 minutes, and the only way to renew one is to sign out and type the password again.
- **RFC-0056's step-ups are blocked by that cost.** It wanted the same check on approvals, elevations, key minting, OAuth consent and member changes, and was deferred partly because there was no one-touch renewal.

Better Auth publishes a WebAuthn plugin. Its facts are in RFC-0060 §0:
- one table;
- a sign-in that always creates a new session;
- static RP ID and origin options;
- attestation `none`;
- user verification enforced only when it is set to `required`.

## Decision

1. **A passkey is a complete sign-in, beside the password** (RFC-0060 §3, option A).
   - Registration and sign-in both require user verification and a discoverable credential, so one gesture is two factors and autofill works.
   - The password stays.
   - Password-less accounts (phase 5) were decided later; see the amendment below.
2. **A passkey never creates an account, and never signs in someone who is not a member.**
   - Registration needs a session.
   - The membership check that guards `/sign-in/email` also guards `/passkey/verify-authentication`.
3. **The RP ID is the exact host members open Studio at, never a parent domain.** A parent domain would let sibling hosts, which can include agent-written sites, ask for assertions. Per runtime:

   | Runtime | Where the RP ID comes from |
   | --- | --- |
   | Admin Worker on Cloudflare | The request's host, which Cloudflare routes, or the pinned `CLOUDHAL_STUDIO_ORIGIN`. `cloudhal deploy` sets the pin for a custom Studio domain |
   | Self-host | `CLOUDHAL_BASE_URL` only. Without it, passkeys are off |
   | `cloudhal studio` | `--base-url`, or `localhost` |
   | Playground | Passkeys are off |
   | Hosted Cloud | Each tenant's exact Studio host |

   The expected origin is always set from the same source as the RP ID. No client header decides it.
4. **Plugin, plus Cloudhal-owned extras.**
   - **What Cloudhal adds on top of the plugin's table:**
     - a unique index on `credentialID`;
     - two Cloudhal columns, `lastUsedAt` and `rpId`, written with the `SqlDriver`;
     - limits: 10 passkeys per member and names of 1–64 characters;
     - rate rules on the options and verify endpoints;
     - audit rows for add, rename and remove, which never carry the credential ID or key.
   - **Rename and removal go through Cloudhal routes.** The plugin's own delete and rename endpoints answer 404.
   - **An Administrator can remove a member's passkeys** (`members:manage`, never the Owner's).
   - **Removing a member removes their passkeys.**
5. **Step-up reuses the session clock.** "Confirm it's you" is a passkey sign-in run in place.
   - It makes a new session, so `Principal.signedInAt` is now. The replaced session is revoked.
   - Studio checks that the confirmed user is the signed-in one.
   - There is one window for every action: 15 minutes.
   - The window covers key minting, granting elevations, OAuth consent, member changes, adding or removing a passkey, and changing the password.
   - Approvals need it only when deciding a request from one's own agent, or for `auto` elevations.
6. **Agents have no part in it.** There is no MCP tool, key scope or agent-reachable route for passkeys. Studio's responses send `Permissions-Policy: tools=()`.
7. **Rollout is phased** (RFC-0060 §9). Each phase is a sub-issue of #395:
   - **0:** the gate. The bundle has to load on workerd within budget and with no Node-only import, and a software authenticator has to work on sqlite and D1 without a transaction.
   - **1:** server and data.
   - **2:** Account.
   - **3:** autofill sign-in and the OAuth sign-in page.
   - **4:** step-up and the threat model.

   Turning `features.passkeys` off is the rollback through phase 4.

### Amendment (2026-12-28, #828): accounts with a passkey and no password

RFC-0060's addendum, accepted with every recommendation. A member may turn their own password off.

- **Turning it off** deletes the `credential` row through a Cloudhal route. It needs a passkey sign-in from the last 15 minutes, and either two passkeys or one that is synced.
- **Recovery** uses today's audited links, the email reset link and the Administrator's link. Either gives the account a password again.
- **An Administrator who removes such a member's passkeys** creates a reset link in the same action.
- **The sign-in page** never says which accounts have no password. It shows one hint to everyone.
- **The Owner** may turn the password off only when the deployment has a mail sender or a second Administrator.
- **Turning passkeys off, or moving Studio to another host,** warns first when such accounts exist.

An account always keeps a way back that exists on this deployment.

## Alternatives considered

| Alternative | Pros | Cons | Why not |
|---|---|---|---|
| Our own WebAuthn code on SimpleWebAuthn | Full control | Sessions, cookies and challenges written again beside Better Auth's | ADR-0010; the plugin fits with hooks |
| TOTP as a second factor | Works everywhere | Phishable, a stored secret, no autofill, recovery codes | It answers neither #395 nor the browser-agent case |
| Passkey as a second step after the password | Familiar | Not in the plugin; keeps the phishable step; no autofill | Decision 1 |
| RP ID from the request everywhere | No configuration | On self-host the `Host` header is the proxy's word | Decision 3 |
| RP ID = the registrable parent domain | Passkeys survive a move between subdomains | Sibling hosts could ask for assertions | Decision 3 |
| A separate step-up token or session flag | Keeps the session | New state on every runtime and a second clock | Decision 5 |

## Consequences

- **Positive:**
  - Members get a phishing-resistant sign-in, offered by the browser's autofill.
  - Sensitive actions get a step-up that a browser agent can't perform, because the verification prompt belongs to the operating system.
  - Recovery needs nothing new: the password stays, and an account without one gets a password again through the reset links that already exist.
- **Negative:**
  - A new dependency on both Workers. It moves with every Better Auth bump, in the same PR.
  - One new auth table and migration.
  - Five kinds of action start asking for a sign-in from the last 15 minutes.
  - Changing the Studio host voids every passkey. The self-host and deploy guides say so.
- **Risks:**
  - **Phase 0 can fail.** The bundle may not load on workerd or may exceed the budget; that stops the work.
  - **The OAuth sign-in page may not continue after a passkey sign-in.** It then keeps the password form until phase 3's test passes.
  - **An account with a password stays as phishable as that password.** A member ends this for their own account by turning the password off (the amendment). Nobody can do it for them, and no setting requires it. The threat model lists it as an accepted risk.
  - **An account without a password is as safe as its way back.** Whoever reads its mailbox, or an Administrator, can give it a password again. Both could already do that to an account with a password.
  - **An account without a password can be locked out from outside.** Turning passkeys off, or moving Studio to another host, stops its passkeys. The start of a self-hosted server, `cloudhal deploy`, `cloudhal doctor --remote` and Studio's Team page warn, but none of them prevents it.

# Release signing keys

The public keys that sign Cloudhal release bundles ([RFC-0046](../rfcs/0046-release-bundles.md)). A key signs exactly one kind of file: a release's `release-statement.json`. The signature is the release asset `release-statement.sig`, a raw 64-byte Ed25519 signature over the exact bytes of the statement. The statement pins the SHA-256 and size of `manifest.json` and of `cloudhal-release-<version>.tar.gz`, and the manifest pins every part inside the tarball.

A consumer pins the keys below by key id, and must refuse a release whose `signing.keyId` it does not pin, whose key it treats as revoked, or whose signature does not verify. There is no soft-fail mode.

## Keys

| Key id | Algorithm | Public key (raw 32 bytes, base64) | Status | Since | Not after |
|---|---|---|---|---|---|
| `cloudhal-release-2026a` | Ed25519 | `7az3pPc4oT0AOfRcdfOZZQkM6XAGHo2jXEdDZ1qEVR8=` | active | 2026-11-12 | 2027-11-12 |

Other forms of `cloudhal-release-2026a`, for cross-checking:

- Raw public key, hex: `edacf7a4f738a13d0039f45c75f39965090ce970061e8da35c4743675a84551f`
- SHA-256 of the raw public key, hex: `da578ea6508924721c9343d29a94b598e4e3df9af0f5f37c6bcd0df6c9327dae`
- SPKI PEM:

  ```
  -----BEGIN PUBLIC KEY-----
  MCowBQYDK2VwAyEA7az3pPc4oT0AOfRcdfOZZQkM6XAGHo2jXEdDZ1qEVR8=
  -----END PUBLIC KEY-----
  ```

A release key signs a statement only while its window lasts: the statement's `createdAt` must lie within `[since, not after]`. `bundle-sign` enforces this, and it refuses to sign once the not-after date is less than 90 days away. Every consumer checks it too. The 90 days are the rotation window.

Statuses:

- `active` signs new releases.
- `retiring` signs nothing new. It verifies releases created inside its window, and after its not-after date it does so only while a fresh, root-signed `keys.json` lists it as `retiring`.
- `revoked` verifies nothing: a consumer refuses every release the key signed.

**Expiry.** With pinned keys only, and no `keys.json`, a consumer refuses a key past its not-after date (`key-expired`). A stolen key could backdate a statement's `createdAt`. The answer to that is revocation, not the date.

Releases are immutable and can never gain an asset, so a release signed by a revoked key can never be re-signed. The remedy is a new version signed by an active key. Releases up to and including `v0.8.0` carry no bundle and no signature.

## Root keys

The root signs only `keys.json`, at the yearly rotation or in an emergency (RFC-0046 §9). `@cloudhal/release-verify` pins the root's public key as `PINNED_ROOTS`, and a test keeps it equal to this table.

| Key id | Algorithm | Public key (raw 32 bytes, base64) | Since |
|---|---|---|---|
| `cloudhal-root-2026a` | Ed25519 | `/rtDvlSlCYV402NiA/7OOFk+ryBv4DIWmkqwRyrVzqw=` | 2026-11-15 |

Other forms of `cloudhal-root-2026a`, for cross-checking:

- Raw public key, hex: `febb43be54a5098578d3636203fece38593eaf206fe032169a4ab0472ad5ceac`
- SHA-256 of the raw public key, hex: `16d77b0a2ab4643802ca6e37000c39863f0f0611b133141e22784b38bac9d4a2`
- SPKI PEM:

  ```
  -----BEGIN PUBLIC KEY-----
  MCowBQYDK2VwAyEA/rtDvlSlCYV402NiA/7OOFk+ryBv4DIWmkqwRyrVzqw=
  -----END PUBLIC KEY-----
  ```

The first `keys.json` was signed by it on 2026-11-15 (`issuedAt` 2026-11-15T07:00:45Z, expiring 2027-11-15T07:00:45Z) and is committed as `security/keys.json` with `security/keys.json.sig`.

**Custody.**
- The root is generated offline by `node scripts/release-keys.ts root-init`. The private key is only ever written encrypted with a passphrase (PKCS#8 PBES2: PBKDF2-HMAC-SHA256 at 600,000 iterations, AES-256-CBC), and the script never prints it.
- There is one holder for now. The *encrypted* file has two sealed copies:
  - one in the private repository `cloudhal-dev/key-custody`, which only the owner can read. It has no Actions, no apps and no deploy keys, and it holds neither the passphrase nor a plaintext key;
  - one kept offline.
- The passphrase is kept apart from both copies, in an end-to-end encrypted password manager and on sealed paper.
- That repository copy is the one exception to the rule that no key is ever in a repository or a cloud service (*Custody of the release key*). It is the encrypted root only, never its passphrase.
- A YubiKey with firmware 5.7 or later, which can hold Ed25519, is an option.
- A second holder is added when there is a second maintainer.
- The root is never a GitHub secret.
- **A root made before 600,000 iterations.** `root-init` used to write the root with Node's default of only 2,048 PBKDF2 iterations. `sign-keys` reads both forms. Re-encrypt such a file once, offline, with the same passphrase or a new one:

  ```bash
  openssl pkcs8 -topk8 -v2 aes-256-cbc -v2prf hmacWithSHA256 -iter 600000 -in <id>.key.enc -out <id>.key.enc.new
  ```

  Check it with `openssl asn1parse -in <id>.key.enc.new`: the PBKDF2 `INTEGER` is `0927C0` (600,000) and the prf is `hmacWithSHA256`. Then replace both sealed copies with it and delete the old file. `cloudhal-root-2026a` was re-encrypted this way on 2026-11-15.

## The yank key and the two lists

- **The yank key.** `cloudhal-yank-2026a` has role `yank` in `keys.json`. It signs only `yanked.json`.

  | Key id | Algorithm | Public key (raw 32 bytes, base64) | Status | Since | Not after |
  |---|---|---|---|---|---|
  | `cloudhal-yank-2026a` | Ed25519 | `kCnR6ndVCEVQ+EoNDFsP9tKuScP6xB95emcQCzZsNG4=` | active | 2026-11-15 | 2027-11-12 |

  Raw public key, hex: `9029d1ea7755084550f84a0d0c5b0ff6d2ae49c3fac41f797a67100b366c346e`; SHA-256 of it: `a4be5c2588264f4d824705d85bf96cd4b214ab553c52e66364e71d18c0e9f390`. A test keeps this row equal to the committed `keys.json`.

  - It lives as the secret `RELEASE_YANK_KEY` of the GitHub environment `release-yank`, whose branch policy allows `main` only.
  - That secret is its only copy: the plaintext key was deleted once the secret was set. If it is lost, the yank key is rotated (one `keys.json`, below), never restored. The same holds for the `yank-list` deploy key (*First-time setup*, step 7).
  - It can only reduce trust: it yanks versions and revokes release key ids, and it can never add or re-enable a key.
  - A stolen yank key can yank good versions and revoke good keys (denial of service).
    - It can also *undo* yanks and revocations for stateless consumers, such as a Worker deployer, by signing a fresh list without them.
    - Consumers that keep state, such as the CLI, refuse such a list: they remember every entry and the highest serial they have seen. They also remember the newest `keys.json` and every revoked or replaced yank key, so an older `keys.json` replayed with a list from the stolen key is refused too.
  - **One active yank key at a time.** `keys.json` lists at most one yank key as `active`, and `sign-keys` refuses two. Rotate the yank key by replacing it in one `keys.json` (old key `revoked` or removed, new key `active`), never by overlapping.
    - The recovery is a root-signed `keys.json` that revokes the stolen key and lists a new one. That is also why every emergency revocation is recorded in `keys.json` within days (*Revocation*, step 2).
- **`keys.json`** (`cloudhal.release-keys@1`, signed by the root in `keys.json.sig`).
  - It lists every release and yank key with its window and status.
  - It carries signed `issuedAt` and `expires`, at most 13 months apart, and the root re-signs it at every rotation.
  - Its source is `security/keys.json`, with `security/keys.json.sig`.
- **`yanked.json`** (`cloudhal.release-yank-list@1`, signed by the yank key in `yanked.json.sig`).
  - It lists yanked versions and revoked release key ids.
  - It expires exactly 30 days after `issuedAt`, and carries a signed `serial`, one higher at every signing. A weekly workflow in `release-yank` re-signs it from `security/yank-list.json`, which is append-only.
  - Before the workflow carries the published list forward, `sign-yanked` verifies it exactly as a consumer would: its signature by the active yank key of the pinned-root `keys.json`, its schema and its freshness. A list that fails fails the run loudly and is never re-signed.
  - The CLI remembers the highest serial it has seen and refuses a lower one, which would be a rolled-back list. A stateless consumer, such as a Worker, cannot detect a rollback inside the 30 days.
  - A stale `yanked.json` blocks `cloudhal deploy --release` only; installed sites keep running.
- **Where they live.** `https://cloudhal.dev/.well-known/cloudhal/keys.json` and `.../yanked.json`, each with its `.sig`. Every GitHub release also attaches the copies current when it was made. The signatures make the location trust-free.
  - cloudhal.dev serves `yanked.json` and its `.sig` only as a pair whose signature verifies with the yank key of its static `keys.json`, cached together for at most five minutes. When the `yank-list` branch answers a mismatched pair (GitHub's raw CDN caches each file on its own) or fails, it serves the last good pair, else 502.
- **How consumers use them.** Online consumers fetch both on every run and refuse when a fetch or a check fails. They use both only to reduce trust in the keys they pin (`mergeTrust`).

## Custody of the release key

- In GitHub, the private key exists only as the secret `RELEASE_SIGNING_KEY` (PKCS#8 PEM) of the GitHub environment `release-signing` in `cloudhal-dev/cloudhal`. The environment requires a reviewer and allows deployments from `main` only.
- Only one step of the `bundle-sign` job in `.github/workflows/release.yml` receives the secret. That job checks out no code and runs no package install. It signs only after two checks pass: `gh attestation verify` has checked the files against `bundle-build.yml`, and the statement's digests match the files. Before signing, it checks that the key it was given derives the public key above. The key id, public key and window are written inline in that job, and a repository test keeps them equal to this file.
- No other job, workflow or repository receives the key.
- Outside GitHub, the maintainer holds the key.
  - The copies are the PKCS#8 file the key was generated into, kept readable by its owner only, and the maintainer's backups.
  - Apart from their environment secrets, no copy of the release key or the yank key is ever in a repository, a chat, an issue or a cloud service, and no passphrase is ever in a repository, a chat, an issue, or a cloud service other than an end-to-end encrypted password manager. The one exception is the root's *encrypted* file, without its passphrase, in the private `cloudhal-dev/key-custody` repository (*Root keys*, Custody).
  - Once the environment secret is set, and before the first signed release, the maintainer moves the generated file to offline storage. From then on, the environment secret and the offline backups are the only copies.
- KMS custody (RFC-0046 §9 phase 3) is deferred by decision: see *Why the key stays an environment secret* below. It is triggered by a second maintainer, or by any exposure of this secret.

### Why the key stays an environment secret (decided 2026-11-29, #234)

The owner decided to keep the release key as the `RELEASE_SIGNING_KEY` environment secret. It does not move to a KMS or a signing service for now.

**The second factor already guards deploys.**
- `cloudhal deploy --release` checks two independent things before it uploads a byte (RFC-0046 §9, §11b):
  - the Ed25519 signature by the release key;
  - the build-provenance attestation of `bundle-build.yml`, checked with `gh attestation verify`. Only a run of that workflow, in this repository and from `main`, can produce it.
- A failed attestation is always refused. A missing `gh` is refused unless `--allow-single-factor` is given, and that flag prints a warning and is never implied, in CI or anywhere else.
- The self-host image is built only after `docker.yml` has checked the attestation.
- So a stolen release key alone does not get a forged bundle deployed by default.

**What a stolen release key can do:**
- sign a statement that every signature check accepts, including one with a backdated `createdAt` inside the key's window;
- get a forged bundle installed by a consumer that checks the signature only. Those consumers are:
  - `deploy --release --allow-single-factor`;
  - a Worker or script that calls `verifyRelease` without the attestation;
  - `cloudhal selfhost fetch` run outside `docker.yml`;
  - anyone verifying by hand who skips step 3 of *Verifying a release by hand*.

**What it cannot do:**
- produce the attestation;
- publish a GitHub release or an npm package (neither needs or trusts this key);
- change `keys.json` or `yanked.json` (the root and the yank key sign those);
- outlast a revocation for online consumers: see *First 15 minutes* below.

**What neither design covers.** The secret, a KMS, and a signing Worker all trust GitHub, the last two through its OIDC tokens. None of them helps when:
- **the maintainer's GitHub account is taken over.** The attacker can merge a workflow change to `main`, approve `release-signing`, and run the real `bundle-build.yml`. Both factors then cover the attacker's bytes, whoever holds the key.
- **a malicious commit or a compromised build dependency lands on `main`.** Both factors then cover bad bytes (RFC-0046 §9).

A KMS or a signing Worker would add one thing: the key could not be **exported**. Someone who once read the secret, or the offline backup, could not go on signing after their access ends. For one maintainer, that gain is modest next to a new account or a new component, each with risks of its own.

**Triggers to revisit.**
- A second maintainer joins: then also add the second root holder, RFC-0046 §9.
- The secret is exposed, or suspected to be: revoke first (*First 15 minutes*), then decide on custody.

**The upgrade path.** Sketches for when a trigger fires. Closed [PR #350](https://github.com/cloudhal-dev/cloudhal/pull/350) has a full draft of the first one: a CloudFormation template, the `bundle-sign` path, the dry run, a public key helper and tests.

1. **AWS KMS, preferred when an AWS account is possible.**
   - **The key.** `KeySpec` `ECC_NIST_EDWARDS25519`, `KeyUsage` `SIGN_VERIFY`, generated inside KMS and non-exportable.
     - `Sign` with `SigningAlgorithm` `ED25519_SHA_512` and `MessageType` `RAW` is pure Ed25519 (RFC 8032) over 1 to 4096 bytes. That is exactly the statement's limit (RFC-0046 §2, invariant 6), so no format changes.
     - KMS has no automatic rotation for asymmetric keys, so each year's key is a new KMS key, which is the normal rotation here. CloudTrail logs every `Sign`. It costs about $1 a month.
     - Google Cloud KMS was ruled out: its Ed25519 is software-only and its Data Access logs are off by default. Azure has no Ed25519.
   - **Access.** An IAM role trusts GitHub's OIDC provider with `StringEquals` on `aud` = `sts.amazonaws.com` and on the exact `sub`.
     - This repository was created after 2026-07-15, so GitHub issues the immutable subject. `gh api repos/cloudhal-dev/cloudhal/actions/oidc/customization/sub` answered `"use_immutable_subject": true` on 2026-11-29. The `sub` of `bundle-sign` is therefore `repo:cloudhal-dev@339305508/cloudhal@1426885062:environment:release-signing`, not `repo:cloudhal-dev/cloudhal:environment:release-signing`.
     - The key policy lets administrators manage the key without `kms:Sign` or `kms:CreateGrant`. Only the role may call `kms:Sign` (with `kms:SigningAlgorithm` = `ED25519_SHA_512` and `kms:MessageType` = `RAW`) and `kms:GetPublicKey`.
     - `aws-actions/configure-aws-credentials` with `output-env-credentials: false` keeps the session's credentials out of the job environment. Only the sign step reads them.
   - **Runtime checks.** AWS does not document Ed25519's output formats, so `bundle-sign` checks them, never assumes them:
     - `GetPublicKey` must answer for exactly the configured key ARN, with a 44-byte DER SubjectPublicKeyInfo starting `302a300506032b6570032100`.
     - The 32-byte key after that prefix must equal the pinned key **before** `Sign` is called.
     - The signature must be 64 bytes, and must verify locally against that key before anything is uploaded.
   - **The switch.** The key becomes `cloudhal-release-2026b` through the normal rotation (*Rotation*). Then a pull request moves `bundle-sign`'s pin to it, and a repository variable selects the KMS path; between the two, signing fails closed.
2. **A Cloudflare signing Worker, if no cloud KMS account is possible.**
   - **The key.** A Durable Object generates the Ed25519 key with WebCrypto on an explicit one-time init. It keeps the PKCS#8 in its own storage and exposes only the public key.
   - **`POST /sign`.** It accepts a GitHub OIDC token and checks it against GitHub's JWKS:
     - `iss`, the Worker's own `aud`, `exp` and `nbf`;
     - the exact immutable `sub` above;
     - `ref` = `refs/heads/main`;
     - `job_workflow_ref` = `cloudhal-dev/cloudhal/.github/workflows/release.yml@refs/heads/main`.
   - **Before it signs,** it checks the statement:
     - schema and canonical bytes, at most 4096 bytes;
     - the key's window and the 90-day refusal;
     - no version lower than the last one signed, and no second statement for a version already signed;
     - a `createdAt` that is not old. It is the commit time and comes before the environment's approval, so allow hours, not minutes.

     It then signs, returns the 64-byte signature, and keeps an audit record. A dry run signs with a throwaway in-memory key. `bundle-sign` verifies the signature locally against the pin, as above.
   - **Weaker than an HSM.** Anyone who can deploy a Worker on the Cloudflare account can deploy code that reads the key. The mitigations are 2FA on the account, its audit log, and as few deployers as possible. It also trusts GitHub OIDC, so it does not help against a GitHub takeover either.

### Owner checklist (state on 2026-11-29)

| Check | State | Verified by |
|---|---|---|
| GitHub account: 2FA with a security key or passkey (not SMS), recovery codes offline | To confirm | The owner (not visible to the project) |
| No classic personal access tokens; fine-grained ones short-lived and minimal (*Settings › Developer settings*) | To confirm | The owner |
| Cloudflare account (serves cloudhal.dev and the lists): 2FA, few members | To confirm | The owner |
| npm account: 2FA for writes (publishing itself uses trusted publishing) | To confirm | The owner |
| `release-signing`: required reviewer `Madraka`, deployments from `main` only | Done | `gh api repos/cloudhal-dev/cloudhal/environments/release-signing` and `…/deployment-branch-policies` (2026-11-29) |
| `release-signing`: `prevent_self_review` | Off, on purpose | Same call: `false` |
| The offline copy of `cloudhal-release-2026a`: sealed, readable by the owner only | To confirm | The owner |
| `--allow-single-factor` used by no automation (this repository's workflows, cloudhal-template, cloudhal.com, try.cloudhal.com) | Done | PM review (2026-11-29) |

**Why `prevent_self_review` stays off.** It stops the person who triggered a run from approving its deployment. A release run is triggered by merging the release pull request, and with one maintainer that person is also the only reviewer, so every release would wait forever. Turn it on when a second maintainer can approve. The approval is then a real second pair of eyes, which also covers part of the account-takeover case above.

## First-time setup (the owner's ceremony)

This runs once, offline where it says so. Nobody else generates or holds these keys.

1. **Root.** On an offline machine, run `node scripts/release-keys.ts root-init --key-id cloudhal-root-2026a --out <dir>`. It asks for a passphrase twice, then writes `<dir>/cloudhal-root-2026a.key.enc` (encrypted PKCS#8, 600,000 PBKDF2 iterations) and `<dir>/cloudhal-root-2026a.pub.json`. Seal two copies of the encrypted file (*Root keys*, Custody) and keep the passphrase apart from them.
2. **Pin the root.** Add its public key to the *Root keys* table above and to `PINNED_ROOTS` in `packages/release-verify/src/trust.ts`, in one reviewed pull request.
3. **Yank key.** Run `node scripts/release-keys.ts yank-init --key-id cloudhal-yank-2026a --out <dir>`. It writes `<dir>/cloudhal-yank-2026a.pem` (mode 0600, never printed) and `<dir>/cloudhal-yank-2026a.pub.json`.
4. **Environment.** In the repository settings, create the environment `release-yank`, with deployment branches `main` only and no required reviewer. Set its secret: `gh secret set RELEASE_YANK_KEY --env release-yank < <dir>/cloudhal-yank-2026a.pem`. Then delete the `.pem` file: the secret is its only copy, and a lost yank key is rotated, not restored.
5. **First `keys.json`.** List `cloudhal-release-2026a` and `cloudhal-yank-2026a` in `security/keys.source.json`, then run `node scripts/release-keys.ts sign-keys --root-key <dir>/cloudhal-root-2026a.key.enc --root-pub <dir>/cloudhal-root-2026a.pub.json`. It writes `security/keys.json` and `security/keys.json.sig`, after verifying the exact signed bytes as a consumer would.
6. **Publish the key list.** Commit `security/keys.json`, `security/keys.json.sig` and `security/keys.source.json` in a reviewed pull request. The yank list needs it on `main` (the workflow reads `security/keys.json`). **Merge it only while no release is pending, and do steps 7 to 9 straight after:** from this merge on, every release attaches the trust lists and refuses to publish until cloudhal.dev serves a `yanked.json` that verifies.
7. **Protect the `yank-list` branch, with a deploy key as its only writer.**
   - Run `ssh-keygen -t ed25519 -N "" -C yank-list -f <dir>/yank-list-deploy`. Add `<dir>/yank-list-deploy.pub` as a deploy key of the repository with write access, named `yank-list`. Set the private half as a secret of `release-yank`: `gh secret set YANK_LIST_DEPLOY_KEY --env release-yank < <dir>/yank-list-deploy`. Then delete both files. If the secret is lost, make a new deploy key the same way and remove the old one.
   - In the repository settings, add a ruleset for the branch `yank-list`: block force pushes, restrict deletions, and restrict updates, with the `yank-list` deploy key as the **only** bypass actor (not "GitHub Actions", which would let every workflow's token with `contents: write` push).
   - The branch then only ever gains commits, and only from a job that holds the deploy key, which is a job in `release-yank` on `main`.
   - **What remains.** Anyone who can run a job in `release-yank` (a reviewed change to a workflow on `main`) or a repository admin (who can edit the ruleset) can push to it. A deploy key with write access can also push to other branches no ruleset protects. Such a push can only deny service: a crafted list fails the next run and the cloudhal.dev pair check. A replayed older, genuinely signed pair would be served to stateless consumers until it expires (at most 30 days); consumers with memory refuse it. A rollback needs a new commit that the branch history shows.
8. **First `yanked.json`.** Run the *Yank list* workflow once by hand with `first_run` checked (Actions › Yank list › Run workflow). It creates the `yank-list` branch with serial 1. After that it runs weekly, on Mondays. Before `security/keys.json` exists, the weekly run skips with a notice.
9. **Deploy cloudhal.dev once.** Run `pnpm --filter @cloudhal/docs run deploy`. This ships the Worker route that serves `/.well-known/cloudhal/yanked.json` from the branch, and the static `keys.json`. From then on the *Docs deploy* workflow (`.github/workflows/docs-deploy.yml`, in the `docs-deploy` environment) redeploys it on every push to `main` that changes `security/**`, so a re-signed `keys.json` is online once it merges. Check its run after a rotation or an emergency re-sign.

## Rotation (yearly)

1. **Start in time.** Start no later than 120 days before the active release key's not-after date: for `cloudhal-release-2026a`, by 2027-07-15. `bundle-sign` refuses once fewer than 90 days remain.
2. **New key.** Generate the new release key offline and name it `cloudhal-release-<year><letter>` (`cloudhal-release-2027a`).
3. **Announce it.** In one reviewed pull request:
   - add it to `security/keys.source.json` as `active`, and set the old key to `retiring`;
   - re-sign with `sign-keys`, using the root;
   - add its row to the *Keys* table above, and add it to `PINNED_KEYS` in `packages/release-verify/src/keys.ts`;
   - set the old key's row to `retiring`.

   Consumers pin new keys only through a release of their own, so this happens well before the key's first use.
4. **Switch.** Replace the `RELEASE_SIGNING_KEY` secret of `release-signing`, update the inline key id, public key and window in the `bundle-sign` job (a test keeps them equal to this file), and run the release workflow's dry run (`workflow_dispatch`, `dry_run: true`).
5. **Re-sign yearly.** Re-sign `keys.json` at least once a year, even without a new key, because it expires within 13 months.

## First 15 minutes: the release key may be exposed

Use this when `RELEASE_SIGNING_KEY` or its offline copy may have been read by someone else. This includes a workflow change on `main` that could print it, a lost backup, or a GitHub-side incident. Act first and investigate after: a revocation costs one rotation, while a forged bundle costs users. The steps below are the short form of *Revocation*, with the exact commands.

**Minutes 0 to 5: revoke online, with the yank key.** This needs no offline root.

1. Revoke the key, and yank any version you cannot vouch for, in one run. A second run started while one is pending cancels the older one.

   ```bash
   gh workflow run yank-list.yml --repo cloudhal-dev/cloudhal --ref main -f revoke=cloudhal-release-2026a -f reason="Release key exposure suspected; advisory to follow"
   ```

   - Add `-f yank=<version>[,<version>]` for versions created while the key may have been exposed.
   - Revoking the key already refuses **every** release it signed (`revoked` verifies nothing). Yanks matter beyond that, because they stay attached to the version through the rotation.

2. Watch the run, then check what cloudhal.dev serves:

   ```bash
   gh run watch --repo cloudhal-dev/cloudhal "$(gh run list --repo cloudhal-dev/cloudhal --workflow yank-list.yml --limit 1 --json databaseId --jq '.[0].databaseId')"
   ```

   ```bash
   curl -fsS https://cloudhal.dev/.well-known/cloudhal/yanked.json | jq '{serial, issuedAt, revokedKeys, versions: [.versions[].version]}'
   ```

   A failed run opens the issue "Yank list run failed". Fix its inputs and run it again.

3. Stop new signatures with the key: delete the secret, and reject any `release-signing` approval that is waiting.

   ```bash
   gh secret delete RELEASE_SIGNING_KEY --env release-signing --repo cloudhal-dev/cloudhal
   ```

   ```bash
   gh run list --repo cloudhal-dev/cloudhal --workflow release.yml --status waiting
   ```

**Minutes 5 to 15: make it permanent with the root, and serve it.** Do this on the offline machine, as soon as it is at hand. Until then the revocation rests on the yank key alone.

4. Mark the key `revoked` and re-sign `keys.json`:

   ```bash
   jq '(.keys[] | select(.keyId == "cloudhal-release-2026a") | .status) = "revoked"' security/keys.source.json > keys.source.json.new && mv keys.source.json.new security/keys.source.json
   ```

   ```bash
   node scripts/release-keys.ts sign-keys --root-key <dir>/cloudhal-root-2026a.key.enc --root-pub <dir>/cloudhal-root-2026a.pub.json
   ```

   In the same pull request:
   - set `status: "revoked"` in `PINNED_KEYS` (`packages/release-verify/src/keys.ts`) and in the key's row of *Keys* above;
   - add the revocation, and any yanks, to `security/yank-list.json`.

   A test keeps the source, `PINNED_KEYS` and the table equal. Merge it.
5. Check that cloudhal.dev serves the new list. The merge changes `security/**`, so the *Docs deploy* workflow redeploys cloudhal.dev:

   ```bash
   gh run list --repo cloudhal-dev/cloudhal --workflow docs-deploy.yml --limit 1
   ```

   ```bash
   curl -fsS https://cloudhal.dev/.well-known/cloudhal/keys.json | jq '{issuedAt, key: (.keys[] | select(.keyId == "cloudhal-release-2026a") | .status)}'
   ```

   If the workflow did not run, deploy by hand: `pnpm --filter @cloudhal/docs run deploy`.
6. Rotate (*Rotation*, steps 2 to 4). Generate a new key, list it with the root, set it as the new `RELEASE_SIGNING_KEY`, and release a new version signed by it. Then publish an advisory under [SECURITY.md](../../SECURITY.md), and decide on custody (*Why the key stays an environment secret*, Triggers).

**How consumers notice, and the window.**

| Consumer | When it refuses the key |
|---|---|
| `cloudhal deploy --release`, online | On its next run after cloudhal.dev serves the new `yanked.json`: the yank run, plus at most five minutes of cache. It fetches both lists on every run, never falls back to an old copy, and remembers revocations, so a later list cannot undo them. |
| `cloudhal selfhost fetch` (and the image build) | On its next run, as above |
| A verifier that fetches the lists on each use (a Worker deployer) | On its next fetch, about five minutes |
| `deploy --release --from <dir>` | Only once the lists in `<dir>` are refreshed. They may be up to 30 days old (`yanked.json` expiry) until the root's `keys.json` is in them. |
| A verifier with `PINNED_KEYS` only, no lists | Not until it updates `@cloudhal/release-verify` to a version that marks the key `revoked`; until then, the key's not-after date. This is why every consumer should use the lists (*Verifying a release*). |

Two more things hold throughout:
- A forged bundle has no `bundle-build.yml` attestation, so two-factor consumers refused it even before the revocation.
- Installed sites keep running: the risk is a new deploy, not a running one.

## Revocation (emergency)

The full procedure. In an emergency, start with *First 15 minutes* above.

1. **Revoke at once with the yank key.** Run the *Yank list* workflow by hand with `revoke` set to the key id (several: comma-separated) and a `reason`. Wait for a running *Yank list* run to finish before you start another: GitHub keeps one pending run per workflow and cancels an older pending one. A failed or cancelled run opens (or comments on) the issue "Yank list run failed"; check its inputs and run it again. Within minutes every online consumer refuses the key. This does not need the offline root. Then record the entry in `security/yank-list.json` in a reviewed pull request. Published entries are carried forward anyway, so the record never decides whether the revocation stays.
2. **Make it permanent with the root, within days.** Set the key to `revoked` in `security/keys.source.json`, re-sign `keys.json` with the root, publish it, and mark the key's row `revoked` above. Until then, the revocation rests on the yank key alone, which a stateless consumer would lose if the yank key were also stolen.
3. **Tell people.** Publish an advisory under [SECURITY.md](../../SECURITY.md).
4. **Recover.** Rotate to a new release key (*Rotation*, steps 2 to 4) and release a new version signed by it.
5. **A stolen yank key, or the yank key's rotation.** A stolen key can deny service, and for stateless consumers it can undo yanks and revocations.
   - Generate a new yank key (`yank-init`). In one `keys.json`, set the old key `revoked` (stolen) or `retiring` (rotation), keeping it listed, and list the new key as the only `active` yank key. Re-sign it with the root and publish it as in *First-time setup*, steps 6 and 9.
   - Replace `RELEASE_YANK_KEY`, and the key id in `.github/workflows/yank-list.yml`'s Sign step.
   - Let the next run sign (or run the *Yank list* workflow by hand). It verifies the old key's published list with the old key as `keys.json` lists it, carries every entry forward, and continues the serial. Consumers with memory move to the new key, because the newer `keys.json` no longer lists the old one as active; they refuse the old key from then on.
   - **Pruning, or a stolen key whose list you no longer trust:** record every yank and revocation that still matters in `security/yank-list.json` first, then run the workflow once with `rotate` checked. It carries nothing of the old key's list forward and starts again at serial 1.

## Yanking a version

1. **Yank it now.** Run the *Yank list* workflow by hand with `yank` set to the version (several: comma-separated) and a `reason`. As with a revocation, wait for a running *Yank list* run to finish first. From then on `cloudhal deploy --release` and every other consumer refuse that version. Installed copies keep running.
2. **Record it.** Add `{ version, yankedAt, reason }` to `versions` in `security/yank-list.json`, in a reviewed pull request. The list is append-only: the workflow carries every published entry forward, and `sign-yanked` refuses a list that drops one. For a yank that can wait, this pull request alone is enough, and the next weekly run publishes it.
4. **After an outage.** If the published list expired (no successful run for 30 days), the next run refuses to carry it forward. Run the workflow once with `accept_expired` checked: the old list is still verified (signature, schema, the key's window as of its issue), then re-signed fresh.
3. **Fix forward.** Release a fixed version. A yank is never undone.

## Verifying a release

[`@cloudhal/release-verify`](../../packages/release-verify/README.md) can do two of the steps below for you:

- **Step 1:** `verifyRelease` checks the statement, its signature and every digest, including each entry of the tarball, on Node, Workers or in a browser. Its `PINNED_KEYS` is kept equal to the table above.
- **Step 3:** the attestation is a separate call. On Node, `verifyAttestation` (in `@cloudhal/release-verify/attestation`) runs `gh attestation verify` for you.

Step 2, `gh release verify-asset`, stays manual. To check by hand instead, follow these steps.

## Verifying a release by hand

Download the release's assets into an empty directory, for example with `gh release download v<version> --repo cloudhal-dev/cloudhal --dir <dir>`.

### 1. The statement, the key lists and every part (required)

Use `@cloudhal/release-verify`, the verifier every consumer shares. In an empty directory, run `npm install @cloudhal/release-verify`. Then run this with Node 24 from the directory holding the assets (`node verify.mjs <version>`):

```js
import { createReadStream, readFileSync } from "node:fs";
import { Readable } from "node:stream";
import {
  mergeTrust, PINNED_KEYS, TRUST_BASE_URL, verifyKeys, verifyRelease, verifyYanked,
} from "@cloudhal/release-verify";

const version = process.argv[2];
const get = async (name) => {
  const res = await fetch(TRUST_BASE_URL + name);
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`); // never fall back to an old copy
  return new Uint8Array(await res.arrayBuffer());
};
// The root-signed key list and the yank list: fresh, verified, and used only to reduce trust.
const keys = await verifyKeys({ document: await get("keys.json"), signature: await get("keys.json.sig") });
const yanked = await verifyYanked({
  document: await get("yanked.json"), signature: await get("yanked.json.sig"), keys,
});
const release = await verifyRelease({
  // Invariant 7: refuse a validly signed older release, or another channel, served under this name.
  request: { version, channel: version.includes("-") ? "next" : "stable" },
  statement: readFileSync("release-statement.json"),
  signature: readFileSync("release-statement.sig"),
  manifest: readFileSync("manifest.json"),
  tarball: () => Readable.toWeb(createReadStream(`cloudhal-release-${version}.tar.gz`)),
  planVersion: 1,
  keys: mergeTrust(PINNED_KEYS, { keys, yanked }), // revocations, retiring keys, windows
  yanked,                                      // a yanked version is refused
});
let parts = 0;
for await (const _ of release.entries()) parts++;  // every tar entry against the manifest
console.log(`ok: ${version} signed by ${release.statement.signing.keyId}, commit ${release.statement.commit}, ${parts} parts`);
```

This checks:
- the sizes, the Ed25519 signature over the exact bytes (never parsed and re-serialised first), and that the statement is for the version and channel you asked for;
- that the key was valid when the release was created (`createdAt` in its window), and is still trusted today;
- that the version is not yanked and the key not revoked;
- both schemas, the manifest's binding to the statement, and every entry of the tarball.

Before the first `keys.json` is published (the root ceremony), drop the `keys` and `yanked` lines and pass `keys: PINNED_KEYS`. The window and expiry are still checked, but yanks and revocations are not.

### 2. GitHub's release record (recommended)

```sh
for f in cloudhal-release-<version>.tar.gz manifest.json release-statement.json release-statement.sig; do
  gh release verify-asset v<version> "$f" --repo cloudhal-dev/cloudhal
done
```

This shows that GitHub served these bytes as assets of the immutable release `v<version>`. It is not a trust factor on its own.

### 3. The build-provenance attestation (recommended; the second factor)

```sh
for f in cloudhal-release-<version>.tar.gz manifest.json release-statement.json; do
  gh attestation verify "$f" --repo cloudhal-dev/cloudhal \
    --signer-workflow cloudhal-dev/cloudhal/.github/workflows/bundle-build.yml \
    --source-ref refs/heads/main --deny-self-hosted-runners
done
```

This shows that the files were built by this repository's `bundle-build.yml` on GitHub-hosted runners. Offline, pass `--bundle cloudhal-release-<version>.sigstore.json` (the attestation bundle attached to the release). Add `--source-digest <commit>` with the statement's `commit` to pin the exact commit.

# ADR-0047: The self-host image's workerd pin: an npm lockfile that Dependabot bumps weekly, gated on the image's smokes
- Status: Accepted
- Date: 2026-11-29 (#294; RFC-0047 §1 and §11, accepted 2026-11-23)
- Related: RFC-0047, ADR-0012 (the Miniflare 4 pin of the test suites), #290 (the cluster failover test), #263
- Sources: [Dependabot options: `package-ecosystem`, `directory`, `allow`](https://docs.github.com/en/code-security/dependabot/working-with-dependabot/dependabot-options-reference) · [Triggering a workflow from a workflow: events made with `GITHUB_TOKEN` start no new runs](https://docs.github.com/en/actions/writing-workflows/choosing-when-your-workflow-runs/triggering-a-workflow#triggering-a-workflow-from-a-workflow) · [`npm ci`](https://docs.npmjs.com/cli/v11/commands/npm-ci) · [package-lock.json `integrity`](https://docs.npmjs.com/cli/v11/configuring-npm/package-lock-json)

## Context
Cloudhal has two workerd pins, and they move for different reasons.
- **The test suites** run workerd through Miniflare 4.20260730.0. That pin is patched (#190) and stays until Miniflare 5 is stable (ADR-0012).
- **The self-host image** runs a workerd of its own (RFC-0047 §1). The cluster, D1, R2-on-S3 and OTLP features it needs are weeks old, so it has to follow workerd closely. RFC-0047 §11 asks for a weekly bump that lands only when the store conformance suite and the cluster smoke pass on the new binary.

Until now the image's pin was a text file (`deploy/docker/workerd-version`). The build installed that version with `npm install` and no lockfile, so the binary was checked against whatever the registry answered that day, and no tool could see the pin to bump it.

## Decision
1. **The pin is an npm package of its own:** `deploy/docker/workerd/package.json`, which depends on exactly one `workerd` version, plus its `package-lock.json`.
   - The lockfile holds the SHA-512 `integrity` of the `workerd` package and of every platform's binary package (`@cloudflare/workerd-linux-64`, `-linux-arm64`, …).
   - It is outside the pnpm workspace, so the monorepo's lockfile and its Miniflare pin never see it.
2. **The image installs from that lockfile.** `install.mjs` runs `npm ci --ignore-scripts` there, so npm refuses a tarball whose hash differs. It then checks that the installed platform package is the pinned version, and copies that platform's binary.
3. **Dependabot bumps it weekly.** An `npm` entry for `/deploy/docker/workerd` in `.github/dependabot.yml` allows only `workerd`. Each PR updates the version and every checksum together, in one commit.
   - **Why not a scheduled workflow.** A PR it opens with `GITHUB_TOKEN` starts no workflows, so the gates would never run. Using an App or a personal token instead means a long-lived write credential for one file. Dependabot's PRs run CI like any other.
4. **The gate is `docker.yml` on the PR.** The PR touches `deploy/docker/**`, so it runs the full image build: store conformance (SeaweedFS, RustFS), the docker, Swarm and Helm (kind) smokes, the cluster failover test (#290) and Trivy, all on the new binary.
   - A bump is merged only when that run is green.
   - "Build edge" is deliberately not a required check of `main`'s ruleset. docker.yml runs only on PRs that touch its paths, and a required check that never reports would block every other PR. Bumps follow the same rule as every image PR: they merge on a green Build edge.
5. **The Miniflare pin is untouched.** The root `npm` entry is unchanged, and ADR-0012's upgrade recipe still governs Miniflare.
6. **The tcmalloc-free arm64 build follows when it can.** `workerd-no-tcmalloc` is used only when its version equals the image's workerd. When a bump outruns the community build, the build warns and the arm64 image carries no fallback until a matching build is pinned. 39-bit kernels then get the message that says what to do. Before this change the build failed instead, which would have blocked every bump.

## Consequences
- The image's workerd has a checksum pin for every platform, and it is reviewed in the same diff as the version.
- One Dependabot PR a week at most, and each one runs the image's whole gate (about 30–40 minutes of CI).
- A bump that breaks the cluster shows up as a red failover or smoke step on its own PR, never on `main`.

## Addendum (2026-12-05): a green gate does not prove a bucket-format change is safe (#414)
- **What happened.** workerd 1.20261202.1 renamed the cluster's per-object record in the bucket from `do/<ns>/<actor>/own.json` to `leader.json` ([cloudflare/workerd@e6ae26db0a](https://github.com/cloudflare/workerd/commit/e6ae26db0a3d8a0d74795e92775c362c33e65087)). The new version reads no `own.json`, refuses no bucket that holds one and migrates nothing. The cluster guide's only advice is to start on a new prefix ([workerd.dev/docs/cluster](https://workerd.dev/docs/cluster/)).
  - An installation from 0.11 or 0.12 would open every Durable Object, `cloudhal-d1` included, as new. It would write over the old epoch-1 log.
  - During a rolling update, an old and a new instance would each lead the same object.
- **Why the gate of §4 misses it.** Store conformance, the smokes and the failover test each start from an empty bucket. A bump that changes how an existing bucket is read passes all of them.
- **Decision.**
  1. Dependabot ignores `workerd >= 1.20261202.1` until #414 is done.
  2. The bump past it ships together with three things:
     - a migration of the bucket's records;
     - a guard in `cloudhal selfhost start` that refuses a bucket holding the old records;
     - an upgrade smoke in `docker.yml` that starts the previous pin on a bucket, then the new pin on the same bucket, and checks the data.
  3. That release is upgraded with a full stop, not a rolling update.
  4. The upgrade smoke stays in the gate for every later bump.
- **Reviewing a bump.** A workerd bump's diff under `src/workerd/server/cluster/` is read for changes to bucket keys or record formats, not only judged by CI.
- **Done (#414).** The image moves to workerd 1.20261203.1 together with all three parts of the decision, and Dependabot's `ignore` is gone.
  - `cloudhal selfhost start` refuses a bucket that holds `own.json` records (`packages/cli/src/selfhost/bucket-guard.ts`).
  - `migrate-bucket` moves them to `leader.json` with every instance stopped (`bucket-migrate.ts`; `CLOUDHAL_MIGRATE_BUCKET=1` for Swarm and Helm).
  - `scripts/upgrade-smoke.ts` runs in `docker.yml`'s gate: the previous release's bucket, then the candidate's refusal, the migration and the data.
  - The upgrade from 0.13 or older is a full stop, in `docs/guides/self-host.md#upgrades`.

# Release signer (AWS KMS)

The AWS side of Cloudhal's release key ([RFC-0046](../../docs/rfcs/0046-release-bundles.md) §9 phase 3, issue #234). `release-signer.yaml` is a CloudFormation template that creates:

- **The key.** An Ed25519 KMS key (`ECC_NIST_EDWARDS25519`, `SIGN_VERIFY`), with the alias `alias/cloudhal-release-signer`. Its private half never leaves KMS: nobody can export it, the owner included.
- **The key policy.**
  - The account's administrators manage the key: describe, enable, disable, tag, schedule deletion and change the policy.
  - Only the signer role may call `kms:Sign` (only `ED25519_SHA_512` over a `RAW` message) and `kms:GetPublicKey`.
  - Nobody may create grants. Signing as anyone else first needs a `PutKeyPolicy`, which CloudTrail records.
- **The GitHub OIDC provider.** It is the IAM OIDC provider for `token.actions.githubusercontent.com`, with audience `sts.amazonaws.com`. If the account already has one, pass its ARN as `ExistingOidcProviderArn`.
- **The role `cloudhal-release-signer`.**
  - It can be assumed only with a GitHub OIDC token whose `aud` is `sts.amazonaws.com` and whose `sub` is exactly the `OidcSubject` parameter. That is the `bundle-sign` job of `release.yml`, in the `release-signing` environment (a required reviewer, `main` only).
  - Its inline policy allows `kms:Sign`, with the same algorithm and message-type conditions, and `kms:GetPublicKey`, on this key's ARN only.

The stack outputs `RoleArn` and `KeyArn`. Nothing here is a secret, and no credential ever goes into the repository: GitHub gets a 15-minute role session per run through OIDC.

The whole switch from the environment secret to KMS is the owner checklist in [docs/security/release-signing-keys.md](../../docs/security/release-signing-keys.md#moving-the-release-key-to-aws-kms-owner-checklist). This page covers its AWS steps.

## 1. The AWS account

The owner does every step on this page. Nobody else creates the account or holds its credentials.

1. **Create the account.** Use an email address that only the owner reads; a dedicated alias is a good choice. The cost is about $1 a month per key, plus $0.03 per 10,000 `Sign` calls.
2. **Protect the root user.**
   - Sign in as root and add MFA: IAM › *Security credentials* › *Multi-factor authentication* › *Assign MFA device*. Use a hardware key or passkey, and a second device as backup.
   - Create no access keys for root.
   - After step 3, use root only for account-level tasks.
3. **Create an admin IAM user.**
   - In IAM › *Users* › *Create user*, create a user such as `owner-admin`, with console access and the AWS managed policy `AdministratorAccess`.
   - Sign in as that user and add MFA to it, as for root.
   - For the CLI steps below, create an access key for it (IAM › the user › *Security credentials* › *Create access key* › *Command Line Interface*), and keep it in `aws configure --profile cloudhal-admin`, never in a repository. Delete the access key when the setup is done, or use the console's CloudShell instead, which needs no access key.
   - IAM Identity Center with MFA works as well; anything that gives one human administrator with MFA does.
4. **Pick a region** and keep it, for example `eu-central-1`. The key ARN carries it, and `bundle-sign` reads the region from the ARN.
5. **Optional, recommended.**
   - A budget alert (Billing › *Budgets*, for example $5 a month).
   - A CloudTrail trail to S3, for a longer record than the 90 days of *Event history*. Every `kms:Sign` is a management event, and *Event history* already shows it, free, for 90 days.

## 2. Check the OIDC subject

The role trusts one exact `sub`. This repository was created after 2026-07-15, so GitHub issues the immutable form, which carries the owner and repository ids:

```bash
gh api repos/cloudhal-dev/cloudhal/actions/oidc/customization/sub
```

On 2026-11-29 this answered `"use_immutable_subject": true` and `"sub_claim_prefix": "repo:cloudhal-dev@339305508/cloudhal@1426885062"`. The template's default is therefore:

```
repo:cloudhal-dev@339305508/cloudhal@1426885062:environment:release-signing
```

If the answer differs, pass the prefix it shows plus `:environment:release-signing` as `OidcSubject`. The answer can differ after a rename or a transfer, or if someone changes the OIDC settings. The authoritative value is what the token carries. Every KMS run of `bundle-sign` prints, in its *Show the OIDC subject* step, the token's claim names and its `sub`, and never the token itself. If `AssumeRoleWithWebIdentity` is denied, compare that line with the stack's `OidcSubject` first.

## 3. Deploy the template

**AWS CLI** (as the admin user, from a checkout of this repository):

```bash
aws cloudformation deploy --profile cloudhal-admin --region eu-central-1 \
  --stack-name cloudhal-release-signer \
  --template-file deploy/release-signer/release-signer.yaml \
  --capabilities CAPABILITY_NAMED_IAM
```

```bash
aws cloudformation update-termination-protection --profile cloudhal-admin --region eu-central-1 \
  --stack-name cloudhal-release-signer --enable-termination-protection
```

```bash
aws cloudformation describe-stacks --profile cloudhal-admin --region eu-central-1 \
  --stack-name cloudhal-release-signer --query "Stacks[0].Outputs" --output table
```

Add `--parameter-overrides OidcSubject=… ExistingOidcProviderArn=…` only when step 2 or an existing provider calls for it.

**Console instead:**

1. CloudFormation › *Create stack* › *With new resources* › *Upload a template file*, and choose `release-signer.yaml`.
2. Name the stack `cloudhal-release-signer`, and keep the defaults unless step 2 says otherwise.
3. Tick *I acknowledge that AWS CloudFormation might create IAM resources with custom names*, then create the stack.
4. Then use *Stack actions* › *Edit termination protection* › *Activated*. The stack's *Outputs* tab shows `RoleArn` and `KeyArn`.

The key has `DeletionPolicy: Retain`. Deleting the stack, or an update that would replace the key, leaves the key in place. Deleting the key is always a separate, deliberate `ScheduleKeyDeletion`, with a 30-day wait.

## 4. Hand the outputs to GitHub

Set them as repository variables. They are not secrets.

```bash
gh variable set RELEASE_SIGNER_ROLE_ARN --repo cloudhal-dev/cloudhal --body "<RoleArn>"
```

```bash
gh variable set RELEASE_SIGNER_KEY_ID --repo cloudhal-dev/cloudhal --body "<KeyArn>"
```

- `RELEASE_SIGNER_KEY_ID` takes the key ARN (`arn:aws:kms:<region>:<account>:key/<uuid>`), not the alias. `bundle-sign` refuses anything else, and checks that KMS answers for exactly that key.
- Do not set `RELEASE_SIGNER=kms` yet. Releases keep using the environment secret until the root ceremony has listed the new key (the owner checklist). A KMS dry run works without it.

## 5. The public key for the ceremony

```bash
aws kms get-public-key --profile cloudhal-admin --region eu-central-1 \
  --key-id "<KeyArn>" --output json > cloudhal-release-2026b.get-public-key.json
```

```bash
node scripts/release-keys.ts kms-key --key-id cloudhal-release-2026b \
  --public-key cloudhal-release-2026b.get-public-key.json
```

The command:

- checks that the key is an Ed25519 signing key;
- turns the DER SubjectPublicKeyInfo into the raw 32-byte key;
- prints it as base64 and hex, with its SHA-256 and SPKI PEM, which go into the key doc's table;
- prints the `keys.json` entry for the new key.

With `--write-source`, it also adds the entry to `security/keys.source.json` as `active` and sets the active release key to `retiring`. That is the normal rotation, which the offline root then signs (`sign-keys`).

A KMS dry run prints the same SHA-256 in `bundle-sign`'s *Sign the statement* step. Compare the two before the ceremony.

## If something goes wrong

- **`AccessDenied` on `AssumeRoleWithWebIdentity`.** Compare the *Show the OIDC subject* line with `OidcSubject` (step 2). Also check that the job ran in the `release-signing` environment.
- **`AccessDenied` on `kms:Sign`.** The key policy or the inline policy was changed, or the request was not `ED25519_SHA_512` over `RAW`.
- **The key is disabled, deleted, or the account is lost.** Follow the runbook's *Revocation* and *If AWS access is lost*.

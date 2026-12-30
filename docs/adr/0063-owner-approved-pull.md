# ADR-0063: The Owner approves a pull, and the command gets a short, read-only token

- Status: Accepted
- Date: 2026-12-30 (decided by Halil). RFC-0064 was accepted the same day with every open question's recommended answer. The server (#1007), Studio's page (#1011) and the command (#1016) are built.
- Related: RFC-0064, issue #998, #1000 (comes first), RFC-0005 / ADR-0018 (roles), RFC-0044 (OAuth for agents), RFC-0060 / ADR-0061 (recent sign-in), RFC-0063 (paged pull)
- Sources:
  - The code on `origin/main`, read 2026-12-30.
  - [RFC 8252 §7.3](https://www.rfc-editor.org/rfc/rfc8252#section-7.3), loopback redirects.
  - [RFC 8628 §5.4](https://www.rfc-editor.org/rfc/rfc8628#section-5.4), phishing with device codes.

## Context

Workers Builds makes a new deployment token on every build and nobody sees it. The owner of such a site cannot run `cloudhal pull`, so they cannot take a backup, move away or work on the real content locally.

## Decision

1. **`cloudhal pull` asks in Studio.** The Owner approves in the browser with a sign-in from the last 15 minutes. The code comes back to the command over a loopback redirect and is useless without the command's own `verifier`.
2. **The token reads one site for one hour.** It opens only the paged export, the media and the features answer. It never writes.
3. **It belongs to a person, not to an agent.** Agent keys and OAuth tokens can neither create nor replace it. It ends when the person stops being the Owner, when Studio stops it, or when the pull is done.
4. **Only hashes are stored**, and approving, starting and ending are audited.
5. **`push`, other operator commands and computers without a browser are left out.**
6. **#1000 is fixed first.** After a pull, a deploy from a copy without `secrets.json` could replace the live secrets.

## Alternatives considered

RFC-0064 compares them: reusing the OAuth server, a device code, a download in Studio, a long-lived operator key, and a token kept in Workers Builds.

## Consequences

- Owners of Workers Builds sites can take their whole site out without touching a Worker secret.
- One more table, one more kind of route requirement and one more Studio page to keep.
- An agent that drives the Owner's signed-in browser could approve a pull within the 15 minutes, as with agent keys today.
- A pull that takes longer than an hour asks again.

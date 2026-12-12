# ADR-0062: The audit channel: which way a write came in, derived by the server, never by the client

- Status: Accepted
- Date: 2026-12-12 (decided by Halil). RFC-0061 was accepted on 2026-12-12 with every open question's recommended answer. Phases 1–3 are to be built.
- Related:
  - RFC-0061; issue #751 (part of #395).
  - RFC-0056 / ADR-0058: Studio and browser agents, where the channel was deferred.
  - RFC-0058 / ADR-0059: the live workspace, whose phase A added `audit.channel` (migration `0037_audit_live`).
  - RFC-0060 / ADR-0061: Studio passkeys and step-up, the controls for a hijacked session.
  - ADR-0011: audit.
  - ADR-0001: the contract pipeline.
  - `docs/security/threat-model.md`: promises 2 and 3.
- Sources:
  - The code on `origin/main` at `a1c60809`, read 2026-12-12 (RFC-0061's header lists the files).
  - [Fetch Metadata Request Headers](https://www.w3.org/TR/fetch-metadata/), §3 and §4.2.
  - [MDN: `Sec-Fetch-Site`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Sec-Fetch-Site).

## Context

An owner reading Activity after something went wrong asks: did this write come from
- a person's session,
- a key,
- an MCP client,
- an unattended run,
- or the deployment token?

RFC-0058 phase A added the `audit.channel` column and the per-request rule, but only for live writes. Four things were still open:
- What the five values mean for every other writer was never decided.
- Some writers leave the column empty: the scheduler's own rows, rows recorded outside a request, and a server without auth.
- Nobody can see or filter it.
- The enum exists only as a TypeScript constant, with no contract.

## Decision

1. **The channel names the door, not the hand.**
   - It is the kind of credential the server verified, plus the entry point that accepted the write: `studio`, `rest`, `mcp`, `schedule` or `cli`.
   - Five values, as shipped; no new ones.
   - The full per-entry-point table is RFC-0061 §2.
2. **Only server-side inputs.** The channel is a function of four things:
   - the route mount;
   - the verified principal (`keyId`, `grantId`, actor kind);
   - the transport the server runs;
   - the process.

   No request header, query parameter, body field, tool argument or MCP `clientInfo` reaches it. That includes `Origin`, `Sec-Fetch-Site` and `User-Agent`.
3. **A session is `studio`, whatever holds it.**
   - A session request without fetch metadata still records `studio` (open question 1).
   - A browser agent driving a signed-in Studio, or a script with the session cookie, is indistinguishable from the person. The threat model says so.
4. **An automation's MCP calls inside its run window record `schedule`**, as shipped (open question 2).
5. **A server without auth records `rest`** (open question 3), so that every new row has a channel. This is invariant 4, enforced by a test that writes through each entry point.
6. **Empty means "not recorded".** It is never defaulted, inferred from the actor kind, or backfilled.
7. **Contract.**
   - `AuditChannel` is a plain enum in `common.schema.json#/$defs`, emitted to TypeScript through `EMIT_DEFS` and to Rust by typify.
   - `AUDIT_CHANNELS` stays the runtime list, and a test keeps the two equal.
   - A full `AuditRow` root schema is not part of this decision (open question 4); it is its own issue.
8. **Reading.**
   - The Activity routes take `channel=<value>`, with a 400 on an unknown value.
   - The filter is served by `CREATE INDEX audit_channel ON audit (site_id, channel, id) WHERE channel IS NOT NULL`, migration `0048` (open question 5).
   - Studio shows the channel on each row and in the detail dialog. Its labels: "Studio session" (open question 6), "REST API", "MCP", "Schedule", "CLI", "Not recorded".
   - Nothing is flagged or coloured by channel.
9. **The channel is a record, not a control.** Nothing is allowed or refused by it.

## Consequences

- `mcp`, `rest`, `cli` and `schedule` rows prove a write did not use a person's session; a `studio` row proves it did. Nothing proves a human hand. RFC-0060's step-up is where that is narrowed.
- Rows from before migration 0037, and the gap rows written since, read "Not recorded" forever.
- No new scope, route or approval point. Agents neither set nor read the channel.
- Phases:
  1. Contract and writers.
  2. Reading: filter, index, Studio.
  3. The threat-model words of RFC-0061 §7.
- Rollback leaves stored values valid; the index can stay.

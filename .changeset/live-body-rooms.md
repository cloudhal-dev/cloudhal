---
"@cloudhal/core-ts": minor
"@cloudhal/mcp-server": minor
"@cloudhal/api": minor
"@cloudhal/cloudflare": minor
---

RFC-0058 phase D3: live bodies in the rooms. On a site at `bodies` (still not selectable until D7; the join carries it), an entry's body goes through its room, the same code on Node and workerd.
- **Loading.** An editor's join loads the body (`@cloudhal/core-ts/body-doc`); `welcome.body` carries the version and, unless the room can catch the client up from its `bodyVersion`, the document. A body that is not markdown or has more than 5,000 blocks stays on REST saves.
- **Steps.** `steps` frames go to the authority under their sender, with a per-op policy: the store writer's body checks as one synchronous call (`bodyOpChecker`: a Form change without `forms:write`, catalog names, directive props, captions) and others' exclusive claims on the blocks a step touches (`claimed`). The sender gets `accepted`, everyone else `bodySteps`, in the next 50 ms batch; a stale batch is rebased once and a refused suffix is reported to its sender. Each committed batch is one `body_steps` op in the room's log (audit `channel: "studio"`).
- **Checkpoints.** After 2 s of quiet, every 50 steps, when the last editor leaves, and at least every 30 s: one CAS with `via: "live"` provenance and the audit rows in the same batch, the op log written first on workerd. Everyone hears `notice {code: "saved", version}` once it is stored; a refused checkpoint keeps the document and says `save_refused {version}`. New blocks get the ids the store kept.
- **Waking and resync.** A Durable Object keeps the document of its last stored checkpoint beside the log (`oplog:body`) and commits its logged batches again on it after an eviction. Every authority counts versions afresh (`freshBodyVersion`), so a tab of an earlier copy gets the whole document.
- **Outside writes.** A write that would replace unsaved steps makes the room checkpoint first; a stored body the room did not write comes in as steps by its writer. Agents' writes that would change a live body are refused until D4.
- **API.** `PresenceRoom.receive` hands `steps` to the runtime (no more `not_yet`) and returns the `hello` with its `welcome`. New: `BODY_STEPS_OP`, `SignedActor.bodies`, `LiveJoin.bodies`, `loadBodyAuthority({doc})`, `BodyAuthority.storedAs`, `BatchFrom.carry`, `nameSteps`, `stepsFromJSON`, and `@cloudhal/mcp-server/live-room`'s `stepsInRoom`, `readyBody`, `bodyFrames`, `bodyHello`, `takesSteps` and `OpLogStorage.saveBody`/`loadBody`.

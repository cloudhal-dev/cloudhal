# Live workspace: people and agents on one page

When people and agents work on the same article or page, Cloudhal shows who is where, lets them mark what they are working on, and puts every change through one live room per document. Nobody's save fails because someone else saved first. The design and its reasons are in [RFC-0058](../rfcs/0058-live-workspace.md) and [ADR-0059](../adr/0059-live-workspace.md).

> **Status.** Presence, claims and planned work, agents' writes through the room, live fields and live pages work on Cloudflare, on a self-hosted workerd cluster and in `cloudhal studio`. Live article bodies (typing together in one paragraph) are phase D and not here yet: a body is still saved as a whole.

## Turning it on

The site setting **Live presence** (Site settings) has three levels:
- **Off**: Studio works as before.
- **Show who's here**: editors, lists and the dashboard show people and agents as they work.
- **Presence and coordination**: presence, plus claims, planned work, and everything below. Live fields and live pages need this level.

Turning the level down returns the site to the lower level's behaviour at once. The rooms keep nothing the store does not have.

**Who writes live.** Anyone who may save the document over REST may change it live, with the same rules. Editors and above write every article and page. Authors write their own articles, published or not. Contributors write their own drafts until they are published. Everyone else views. The room checks every change against the document as it is then. If an article stops being yours (it is published, or its author changes), your next change is refused and Studio joins again, as a viewer.

## Live fields

The title, the summary, the SEO parts and typed custom fields are **live fields**. While a page or article is open in Studio at *Presence and coordination*, each field is sent to the room a moment after you stop typing. The room checks it, applies it, shows it to everyone, and saves it at its next checkpoint.

- **Last writer wins, per field.** Two people editing different fields never get in each other's way. On the same field, the later change wins.
- **Nobody is overwritten silently.** If someone else changed a field less than 5 seconds before your change, and you had not seen their value yet, your change is not applied. The field shows their value and who set it, with **Keep mine** and **Use theirs** (the room calls this `field_moved`). After 5 seconds, the last writer simply wins.
- **Saves from outside the room** (an old Studio tab, the REST API, `cloudhal push`) still work. When such a save changes a field the room had also changed since its last checkpoint, the room's value wins, and the outside writer is told (`merged_live`).

## Live pages and page proposals

A page's sections and components are edited the same way. Each tab sends its changes as a small patch. The room puts everyone's patches in one order, and rebases a patch made on an older version onto the current one by component id. Concurrent edits of different components never conflict. Two edits of the same property: the last one wins. A change to the structure wins over edits inside it: if someone removed a heading you were editing, your edit to it is refused and shown on its section.

Agents change pages with `patch_draft`, which goes through the same room. What happens to an agent's change depends on where people are:
- **Nobody is working on that part:** the change applies, and everyone sees it at once.
- **A person is working on that section** (they are in it, or have claimed it): the change is **not** applied. It is filed as a **page proposal**. If an agent restructures a page while someone else is on it, its changes are gathered into one proposal for the whole run.

Proposals appear under **Agent proposals** in the page editor, marked in place. Tick the parts you want and accept them; the parts you leave unticked are rejected. Parts that others have changed since are marked **No longer applies** and left out. Accepting puts the changes in the draft, never on the live site: publishing still goes through approval. The person who started an agent's run is never the only approver of what that run proposed.

The agent is told that its change became a proposal (`downgraded_to_proposal`) and does not send it again. The official `live-collaboration` skill teaches agents this.

## For agent builders

- On a live page, use `patch_draft`, one call per change. `update_page` writes around the room. It can be refused with a 409 while the room holds unsaved work on what it replaces.
- A reply with `proposal` and a `downgraded_to_proposal` notice is a finished call, not a failure: never retry it.
- A field write refused with `conflict` and `field_moved`: read the node again, and write the field only if your change still applies.
- The full process, with claims, planned work and every notice: `skill://live-collaboration/SKILL.md`.

## How it is tested

Every pull request runs the phase C gate (`packages/core-ts/bench/live/phase-c`) on rooms in Node and on workerd. In it, two people send patches and field changes while an agent calls `patch_draft` through MCP, all on one page. The gate checks four things:
- no refusal of the 409 kind;
- every accepted change landed exactly once, applied or filed as a proposal;
- every copy matches the stored page;
- `field_moved` happens only where two writers hit one field within 5 seconds.

The nightly run (`.github/workflows/live-spike.yml`) runs more seeds of the same gate.

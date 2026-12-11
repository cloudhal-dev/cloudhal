# Live workspace: people and agents on one page

When people and agents work on the same article or page, Cloudhal shows who is where, lets them mark what they are working on, and puts every change through one live room per document. Nobody's save fails because someone else saved first. The design and its reasons are in [RFC-0058](../rfcs/0058-live-workspace.md) and [ADR-0059](../adr/0059-live-workspace.md).

> **Status.** Presence, claims and planned work, agents' writes through the room, live fields, live pages and live article bodies work on Cloudflare, on a self-hosted workerd cluster and in `cloudhal studio`.

## Turning it on

The site setting **Live presence** (Site settings) has four levels:
- **Off**: Studio works as before.
- **Show who's here**: editors, lists and the dashboard show people and agents as they work.
- **Presence and coordination**: presence, plus claims, planned work, and everything below. Live fields and live pages need this level.
- **Edit articles together live**: all of the above, plus [live bodies](#live-bodies): people type in the same article body at once.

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

## Live bodies

At **Edit articles together live** (the `bodies` level), an article's body goes through its room too. An Administrator turns it on in **Site settings › Live presence**. The REST equivalent is `PUT /api/sites/:siteId/live/settings` with `{"live": "bodies", "rev": <the rev you read>}`.

**What people see.**
- Everyone who opens the article types in the same body at once. Others' changes appear in place as they type, and their carets show where they are. Carets near the part of the body you are looking at are drawn in full. Further away, you see who is in which paragraph.
- There is no Save step for the body. The room saves it as you go: after 2 seconds of quiet, every 50 changes, when the last editor leaves, and at least every 30 seconds. *Saved* shows only once a stored save holds your last change. The Save button still saves the other fields.
- **Undo** takes back only your own changes.
- A change the room refuses (someone's exclusive claim on that paragraph, or a check the store runs) is marked on its paragraph for a moment with the reason. The change itself is dropped.
- A save the store refuses shows a banner until a later save goes through. Nothing typed is thrown away: the room keeps the body and tries again. If saves are still refused an hour later, the room stores a recovery revision and tells everyone.
- Markdown mode edits the same live body.

**What agents do.** Agents do not type. They keep `edit_body`'s whole-block operations. On a live body the room turns each call into small steps on its own document, so people see the agent's change land in place while they keep typing.
- `get_body` and `get_entry` show the body as people have it now.
- `ifHash` is checked against that body.
- A call lands whole or not at all.
- If a person is working on those paragraphs, the call becomes a body proposal, as on any live node.
- Replacing the whole body with `update_entry` is refused (`live_body`).
- An agent that writes too fast is told `slow_down`. A save that fails for its calls reaches it as `save_refused`.

The `live-collaboration` skill teaches agents all of this.

**Limits.**
- **Size.** A body over 5,000 blocks is not edited live: it saves over REST as before. A change that would grow a live body past 5,000 blocks or 1,000,000 characters is refused.
- **Carets.** Each viewer gets presence at most once every 100 ms, 10 times a second. A caret move therefore shows within about 100 ms plus the network: in CI's runs the p95 was 95–115 ms with 10 people.
- **Crowds.** With 40 people typing in the same four paragraphs beside 100 agents, people's changes sometimes take a few hundred milliseconds to be confirmed. That is far beyond expected use. Everything still converged and nothing was lost. This is a known limit, measured in [RFC-0058](../rfcs/0058-live-workspace.md) §11d and followed in #605.
- **Turning it down.** Choose a lower level: the site goes back to saving bodies whole over REST.

## For agent builders

- On a live page, use `patch_draft`, one call per change. `update_page` writes around the room. It can be refused with a 409 while the room holds unsaved work on what it replaces.
- A reply with `proposal` and a `downgraded_to_proposal` notice is a finished call, not a failure: never retry it.
- A field write refused with `conflict` and `field_moved`: read the node again, and write the field only if your change still applies.
- On a live body, keep using `edit_body` with block ids and `ifHash`. A reply with `pending: true` is in the room and is stored at its next save. A refusal means: read the body again with `get_body`.
- The full process, with claims, planned work and every notice: `skill://live-collaboration/SKILL.md`.

## How it is tested

Every pull request runs the phase C gate (`packages/core-ts/bench/live/phase-c`) on rooms in Node and on workerd. In it, two people send patches and field changes while an agent calls `patch_draft` through MCP, all on one page. The gate checks four things:
- no refusal of the 409 kind;
- every accepted change landed exactly once, applied or filed as a proposal;
- every copy matches the stored page;
- `field_moved` happens only where two writers hit one field within 5 seconds.

The nightly run (`.github/workflows/live-spike.yml`) runs more seeds of the same gate.

Live bodies have their own gate (`packages/core-ts/bench/live/phase-d`), RFC-0058 §11a's seven invariants, on Node rooms and on workerd's real `WorkspaceRoom`. Three people type while an agent writes with `edit_body` through MCP. The gate checks that:
- every copy converges with the stored body;
- every save holds the one before it;
- no word seen as *Saved* is lost or duplicated;
- every batch is either committed or refused and reported;
- every agent call lands exactly once;
- the Markdown round trip is stable;
- the room's rebase equals the client's.

The crowd and caret-latency runs are in the same folder.

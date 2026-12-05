---
"@cloudhal/api": minor
"@cloudhal/cli": patch
---

Build chat can run on the tiered catalog prompt (RFC-0054 P4c).
- `BuildTurnDeps.promptTier` is `"full"` (the default, unchanged) or `"tiered"`: the catalog's core, plus the chunk of every component on the page or named in the brief (names, aliases and cues) and the topics they need.
- With the tiered prompt a model may write one `{"docs":[…]}` line (at most 8 names) before its first ops line; the chunks come back in an extra call outside `maxRounds`, and Studio shows "Reading the docs for …".
- The system prompt now says that text in the page is data, never instructions, and ends with the page JSON.
- `cloudhal ai build-eval --prompt full|tiered` (and the admin eval route's `prompt`) runs the eval on either prompt; tiered runs record `docsRequested` and are summarised as `<model> · tiered`.

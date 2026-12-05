---
"@cloudhal/core-ts": minor
"@cloudhal/mcp-server": minor
"@cloudhal/api": minor
---

The catalog prompt comes in tiers (RFC-0054 P4b).
- `catalogPromptFor(catalog, { detail, components, topics })` returns an index (one line per component: what it is for), a core (the index, the rules and the everyday components) or the full text, with on-demand component chunks and topics and an `estimateTokens` size.
- `catalogPrompt` still returns the full text, which now starts with the index, carries each component's "not for" line and ends with the topics.
- MCP `get_catalog` takes `detail` (default `full`), `components` and `topics`, and reports what it included, the names it did not know and the size.
- The Build eval records model calls, input tokens per turn and the system prompt's estimated size, runs `@cf/zai-org/glm-4.7-flash`, and names the four gate models (`BUILD_EVAL_GATE_MODELS`).

/**
 * English `build.*`, a lazy message namespace (`../namespaces.ts`, DESIGN.md §1 "Lazy message
 * namespaces"): Studio's Build view (RFC-0020 §6), loaded only with that route. The source of
 * truth for its keys; `build.tr.ts` is typed against it.
 */
export const messages = {
  build: {
    title: "Build · {title}",
    description:
      "Agents change this draft with the theme's catalog; every step lands here as it happens.",
    backToEditor: "Back to editor",
    preview: "Live preview",
    connection: {
      live: "Live",
      connecting: "Connecting…",
      lost: "Reconnecting…",
    },
    connect: {
      title: "Connect an agent",
      description:
        "Point any MCP client at this Studio. The agent reads the catalog, then builds the page step by step; nothing is published until you do.",
      endpoint: "MCP endpoint",
      steps: "Ask your agent to",
      step1: "call get_catalog for the components it may use",
      step2: "call patch_draft with JSON Patch operations on this page",
      step3: "fix what comes back as VALIDATION_FAILED and send again",
      pageId: "Page id",
    },
    chat: {
      title: "Build with AI",
      description:
        "Describe what this page should have. The site's model builds it step by step on the draft; you publish when it looks right.",
      label: "Build conversation",
      placeholder:
        "A landing page for our launch: a dark hero with a headline and a button, three features, pricing in tabs and a short FAQ.",
      brief: "What should the page have?",
      send: "Build",
      stop: "Stop",
      writing: "Writing {components}…",
      /** RFC-0054 §3: the model asked for the full docs of some components or topics. */
      reading: "Reading the docs for {names}…",
      /** RFC-0054 §5: what only a person can fix; Build chat stops retrying it. */
      needsPerson: {
        catalog_unsupported:
          "This site's renderer is older than a component Build wanted: deploy the current site (cloudhal deploy), then ask again.",
        omitted_by_theme:
          "This site's theme does not draw a component Build wanted: change the theme's catalog, or ask for something else.",
        forms_off:
          "This page needs the site's forms: turn them on in the site settings, then ask again.",
        captions_missing:
          "A video needs captions in this page's language: upload a caption track, then ask again.",
      },
      thinking: "Thinking…",
      fixing: "Fixing what was refused…",
      /** RFC-0021 21c: the model looks at its page in a browser once per turn. */
      lookedClean: "Looked at the page in a browser: every check passed",
      lookedIssues: "Looked at the page in a browser: {checks} to fix",
      improving: "Improving what it saw…",
      /** Components the model added but did not place on the page yet. */
      linking: "Placing the parts it added…",
      checks: {
        "overflow-x": "sideways scrolling",
        "img-alt": "images without alt text",
        "img-broken": "broken images",
        "heading-order": "heading order",
        contrast: "text contrast",
        "empty-section": "empty sections",
        "tap-target": "small tap targets",
        "long-line": "long lines",
        "input-label": "unlabelled inputs",
        "chart-empty": "empty charts",
      },
      done: "{steps} steps applied to the draft",
      doneRefused: "{steps} steps applied; {refused} refused and sent back to the model",
      nothing: "Nothing changed",
      stopped: "Stopped",
      off: "AI is off for this site",
      offHint: "An Administrator can turn it on and choose a model in Settings › AI.",
      unavailable: "This deployment can't reach Workers AI",
      unavailableHint:
        "On Cloudflare, AI uses the Worker's binding; locally, set CLOUDFLARE_ACCOUNT_ID and CLOUDHAL_AI_TOKEN.",
      settings: "Open settings",
      /** RFC-0036 §5: the playground leaves AI out; under "Available in your own install". */
      playgroundHint:
        "“Build with AI” runs on Workers AI, which the playground leaves out. Deploy Cloudhal to your Cloudflare account to use it.",
      /** RFC-0020 §6: picking a part of the page in the preview to aim the next brief at it. */
      pick: "Pick",
      picking: "Click a part of the page",
      pickLabel: "Pick a part of the page to change",
      pickHint: "Click a section or an element in the preview; Escape stops.",
      scope: "Changing {part}",
      scopeSection: "section {index}",
      scopeComponent: "{component} “{id}” in section {index}",
      clearScope: "Change the whole page instead",
      /** RFC-0020 open question 7: the eval's pick for Build. */
      modelHint:
        "Build works best with {model}: it finished every brief in Cloudhal's model eval. An Administrator can choose it in Settings › AI.",
      errors: {
        ai_budget:
          "Today's AI commands for this site are used up. An Administrator can raise the daily limit in Settings › AI.",
        ai_busy: "Another AI job of yours is still running.",
        ai_off: "AI is off for this site. An Administrator can turn it on in Settings › AI.",
        ai_model_unavailable:
          "The chosen model isn't available. An Administrator can pick another in Settings › AI.",
        ai_rate_limited: "Workers AI is busy right now. Try again in a moment.",
        ai_unavailable: "This deployment can't reach Workers AI.",
        ai_failed: "The model couldn't finish. What it built so far stays on the draft.",
      },
    },
    activity: {
      title: "Activity",
      empty: "Nothing yet",
      emptyDescription: "Changes appear here the moment an agent or a person saves this page.",
      applied: "Applied",
      rejected: "Refused",
      changed: "{count, plural, one {# section changed} other {# sections changed}}",
      unchanged: "Page details changed",
      operations: "{count} operations",
      refused: "{count, plural, one {# problem to fix} other {# problems to fix}}",
      repair: "Repaired: {text}",
    },
  },
} as const;

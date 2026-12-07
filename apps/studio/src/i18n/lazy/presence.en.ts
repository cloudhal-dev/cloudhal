/**
 * English `presence.*`, a lazy message namespace (`../namespaces.ts`, DESIGN.md §1): live presence
 * (RFC-0058 §8, phase A7), loaded with the editors, the page and content lists, the dashboard and
 * site settings. The source of truth for its keys; every other `presence.<locale>.ts` is typed
 * against it.
 */
export const messages = {
  presence: {
    here: "Also here",
    rowHere: "Here now",
    more: "+{count, number}",
    moreLabel: "{count, plural, one {# more} other {# more}}: {names}",
    person: "{name} · {activity}",
    agent: "{name} for {principal} · {mode} · {activity}",
    agentNoPrincipal: "{name} · {mode} · {activity}",
    activity: {
      viewing: "Viewing",
      editing: "Editing",
      reviewing: "Reviewing",
      drafting: "Drafting",
      waiting_approval: "Waiting for approval",
      idle: "Away",
      stalled: "Not responding",
    },
    status: {
      live: "Live",
      reconnecting: "Reconnecting…",
      offline: "Offline",
      reload: "Reload to stay live",
    },
    statusHint: {
      live: "You see who else is here as it happens.",
      reconnecting: "Trying to reach the live room again. Your changes still save as usual.",
      offline:
        "The live room can't be reached. Your changes still save as usual; Studio keeps trying.",
      reload: "Studio was updated. Reload the page to see who else is here.",
    },
    now: {
      title: "Now",
      empty: "Nobody else is working on this site right now.",
      who: "Who",
      where: "Where",
      agents: "{count, plural, one {# agent} other {# agents}}",
      run: "Run {id}",
      places: "{count, plural, one {# more place} other {# more places}}",
      node: {
        entry: "An entry",
        page: "A page",
        menu: "Navigation",
        term: "A category or tag",
        site: "Site settings",
      },
    },
    settings: {
      title: "Live presence",
      description:
        "Show who else, person or agent, is on a page or article, in the lists and on the dashboard. Nothing about it is stored, and saving still works as before.",
      legend: "Live presence",
      choices: {
        off: "Off",
        presence: "Show who's here",
        coordination: "Presence and coordination",
      },
      hints: {
        off: "Studio works as before: no live connection, nobody's presence is shown.",
        presence:
          "Editors, lists and the dashboard show people and agents as they work. Agents always show whom they act for and their mode; emails never show.",
        coordination:
          "Presence, plus claims and planned work: people and agents mark the parts they work on so others work elsewhere, and editors can take over a claim or stop an agent's run.",
      },
      badges: { off: "Off", presence: "On", coordination: "Coordinating" },
      saved: "Live presence saved",
      failed: "Live presence wasn't saved",
      noAccessTitle: "Only administrators change live presence",
      unavailableTitle: "Live presence isn't available on this server",
      unavailableDescription:
        "This Cloudhal server has no live rooms. Studio works as before, without presence.",
    },
  },
} as const;

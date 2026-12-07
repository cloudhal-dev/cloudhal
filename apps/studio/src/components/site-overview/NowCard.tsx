/**
 * The dashboard's "Now" card (RFC-0058 §8): who is working where on the site, from its lobby, and
 * the open agent runs, one row per top-level run with its agents and the places they work. Not
 * drawn while live is off or unavailable, so the dashboard looks as it did without it.
 */
import type { LiveNodeKind, LivePresence } from "@cloudhal/core-contracts";
import { Link, PresenceStack, SectionCard, SectionEmpty, Table, Text } from "@cloudhal/ui";
import { UsersThree } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useT } from "../../i18n/index.tsx";
import { api } from "../../lib/api.ts";
import { entryHref } from "../../lib/entry-href.ts";
import { type NodeRef, nowRows, others, type RunRow } from "../../lib/live-presence.ts";
import { useLobby } from "../../lib/use-live.ts";
import { usePresenceWords } from "../live/usePresenceWords.ts";
import { useMe } from "../useMe.ts";

const SHOWN = new Set(["live", "reconnecting", "offline"]);

export function NowCard({ siteId }: { siteId: string }) {
  const lobby = useLobby(siteId);
  if (!SHOWN.has(lobby.status)) return null;
  return <NowCardShown siteId={siteId} lobby={lobby} />;
}

function NowCardShown({ siteId, lobby }: { siteId: string; lobby: ReturnType<typeof useLobby> }) {
  const t = useT("presence");
  const self = useMe().data?.actor.id;
  // Until Studio knows who is looking, it cannot leave them out: the card waits.
  if (self === undefined) return null;
  const { loose, runs } = nowRows(others(lobby.presence, self), lobby.runs);
  const empty = loose.length === 0 && runs.length === 0;
  return (
    <SectionCard title={t("presence.now.title")} icon={<UsersThree size={16} />} flush>
      {empty ? (
        <SectionEmpty
          icon={<UsersThree size={32} className="text-kumo-inactive" />}
          title={t("presence.now.empty")}
        />
      ) : (
        <Table data-testid="now-card">
          <Table.Header>
            <Table.Row>
              <Table.Head>{t("presence.now.who")}</Table.Head>
              <Table.Head>{t("presence.now.where")}</Table.Head>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {loose.map((p) => (
              <EntryRow
                key={`${p.actor.id} ${p.at.node.kind}:${p.at.node.id}`}
                siteId={siteId}
                entry={p}
              />
            ))}
            {runs.map((run) => (
              <RunRowView key={run.runId} siteId={siteId} run={run} />
            ))}
          </Table.Body>
        </Table>
      )}
    </SectionCard>
  );
}

/** A person (or an agent outside a run) on one node. */
function EntryRow({ siteId, entry }: { siteId: string; entry: LivePresence }) {
  const { t, members, more } = usePresenceWords();
  return (
    <Table.Row data-now-actor={entry.actor.id}>
      <Table.Cell>
        <span className="flex min-w-0 items-center gap-2">
          <PresenceStack
            size="sm"
            label={t("presence.rowHere")}
            members={members([entry])}
            more={more}
          />
          <span className="grid min-w-0">
            <Text as="span" truncate>
              {entry.actor.name}
            </Text>
            <Text as="span" variant="secondary" size="sm">
              {t(`presence.activity.${entry.activity}`)}
            </Text>
          </span>
        </span>
      </Table.Cell>
      <Table.Cell>
        <NodeLink siteId={siteId} node={entry.at.node} />
      </Table.Cell>
    </Table.Row>
  );
}

/** An open run: its agents, its label, how many agents, and where they are. */
function RunRowView({ siteId, run }: { siteId: string; run: RunRow }) {
  const { t, members, more } = usePresenceWords();
  const [first, ...rest] = run.nodes;
  return (
    <Table.Row data-now-run={run.runId}>
      <Table.Cell>
        <span className="flex min-w-0 items-center gap-2">
          <PresenceStack
            size="sm"
            max={3}
            label={t("presence.rowHere")}
            members={members(run.agents)}
            more={more}
          />
          <span className="grid min-w-0">
            <Text as="span" truncate>
              {run.label ?? t("presence.now.run", { id: run.runId })}
            </Text>
            <Text as="span" variant="secondary" size="sm">
              {t("presence.now.agents", { count: run.agents.length })}
            </Text>
          </span>
        </span>
      </Table.Cell>
      <Table.Cell>
        <span className="grid min-w-0">
          {first && <NodeLink siteId={siteId} node={first} />}
          {rest.length > 0 && (
            <Text as="span" variant="secondary" size="sm">
              {t("presence.now.places", { count: rest.length })}
            </Text>
          )}
        </span>
      </Table.Cell>
    </Table.Row>
  );
}

/** A page's or entry's title linking to its editor; other nodes by kind. */
function NodeLink({ siteId, node }: { siteId: string; node: NodeRef }) {
  const t = useT("presence");
  const page = useQuery({
    queryKey: ["page", siteId, node.id],
    queryFn: () => api.pages.get(siteId, node.id),
    enabled: node.kind === "page",
    staleTime: 60_000,
    retry: false,
  });
  const entry = useQuery({
    queryKey: ["entry", siteId, node.id],
    queryFn: () => api.entries.get(siteId, node.id),
    enabled: node.kind === "entry",
    staleTime: 60_000,
    retry: false,
  });
  const fallback = t(`presence.now.node.${node.kind as LiveNodeKind}`);
  if (node.kind === "page" && page.data)
    return (
      <Link href={`/sites/${siteId}/pages/${node.id}`} variant="plain">
        <Text as="span" truncate>
          {page.data.title || fallback}
        </Text>
      </Link>
    );
  if (node.kind === "entry" && entry.data)
    return (
      <Link href={entryHref(siteId, node.id, entry.data.collection)} variant="plain">
        <Text as="span" truncate>
          {entry.data.title || t("articles.untitled")}
        </Text>
      </Link>
    );
  return (
    <Text as="span" variant="secondary">
      {fallback}
    </Text>
  );
}

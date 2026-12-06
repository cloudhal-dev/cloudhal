/**
 * "Crawlers and agents" on the Analytics screen (RFC-0006 §10.1, RFC-0056 §6; DESIGN.md §2v):
 * pages the site rendered for crawlers and for agents acting for a person, cache misses only. One
 * `renders/crawlers` report feeds both tabs; the class decides the tab (`agent` → Agents for
 * people). The server classifies by Cloudflare's verified-bot signals before the user agent.
 */
import { Badge, SectionCard, SectionEmpty, Table, Tabs, Text } from "@cloudhal/ui";
import { Robot } from "@phosphor-icons/react";
import { useState } from "react";
import { rangeQuery } from "../lib/analytics.ts";
import { type AnalyticsRenders, api } from "../lib/api.ts";
import { type AnalyticsScope, CardError, useReport } from "./AnalyticsSections.tsx";
import { TableSkeleton } from "./TableSkeleton.tsx";

type CrawlerRow = Extract<AnalyticsRenders, { report: "crawlers" }>["rows"][number];
type CrawlerTab = "crawlers" | "agents";

/** Every named crawler and agent fits (the tables hold about 40 names), so no tab is crowded out. */
const CRAWLER_LIMIT = 50;

function crawlerVariant(kind: CrawlerRow["class"]): "info" | "secondary" | "outline" {
  return kind === "ai" ? "info" : kind === "search" ? "secondary" : "outline";
}

export function CrawlersCard({ scope }: { scope: AnalyticsScope }) {
  const { t, fmt } = scope.text;
  const [tab, setTab] = useState<CrawlerTab>("crawlers");
  const report = useReport(scope, ["renders", "crawlers", CRAWLER_LIMIT], () =>
    api.analytics.renders(scope.siteId, "crawlers", rangeQuery(scope.range), CRAWLER_LIMIT),
  );
  const agents = tab === "agents";
  const rows: CrawlerRow[] = (report.data?.data.rows ?? []).filter(
    (r) => (r.class === "agent") === agents,
  );
  const columns = agents ? 2 : 3;
  return (
    <SectionCard
      id="crawlers"
      title={t("analytics.crawlers.title")}
      icon={<Robot size={16} />}
      actions={<Badge variant="outline">{t("analytics.crawlers.cacheMisses")}</Badge>}
      description={
        agents ? t("analytics.crawlers.agentsDescription") : t("analytics.crawlers.description")
      }
      flush
    >
      <div className="border-kumo-hairline border-b px-5 py-3">
        <Tabs
          variant="segmented"
          size="sm"
          value={tab}
          onValueChange={(v) => setTab(v as CrawlerTab)}
          tabs={(["crawlers", "agents"] as const).map((v) => ({
            value: v,
            label: t(`analytics.crawlers.tabs.${v}`),
          }))}
        />
      </div>
      {report.isError ? (
        <CardError onRetry={() => void report.refetch()} retrying={report.isFetching} />
      ) : !report.isPending && rows.length === 0 ? (
        <SectionEmpty
          icon={<Robot size={32} className="text-kumo-inactive" />}
          title={agents ? t("analytics.crawlers.agentsEmpty") : t("analytics.crawlers.empty")}
        />
      ) : (
        <Table data-testid={agents ? "analytics-agents" : "analytics-crawlers"}>
          <Table.Header>
            <Table.Row>
              <Table.Head>
                {agents ? t("analytics.columns.agent") : t("analytics.columns.crawler")}
              </Table.Head>
              {!agents && <Table.Head>{t("analytics.columns.kind")}</Table.Head>}
              <Table.Head className="text-end">{t("analytics.columns.rendered")}</Table.Head>
            </Table.Row>
          </Table.Header>
          {report.isPending ? (
            <TableSkeleton columns={columns} rows={3} />
          ) : (
            <Table.Body>
              {rows.map((r) => (
                <Table.Row key={r.crawler}>
                  <Table.Cell>
                    <Text as="span">{r.crawler}</Text>
                  </Table.Cell>
                  {!agents && (
                    <Table.Cell>
                      <Badge variant={crawlerVariant(r.class)}>
                        {t(`analytics.crawlers.classes.${r.class}`)}
                      </Badge>
                    </Table.Cell>
                  )}
                  <Table.Cell className="text-end whitespace-nowrap tabular-nums">
                    {fmt.number(r.hits)}
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          )}
        </Table>
      )}
    </SectionCard>
  );
}

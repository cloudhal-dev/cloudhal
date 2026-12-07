/**
 * The resource a listen stream follows (RFC-0058 §6a.1): `cloudhal://sites/{siteId}/activity/
 * {kind}/{nodeId}`. `notifications/resources/updated` tells a listener it changed; reading it
 * answers what `get_activity` answers for the node, through the same call path (policy, the
 * site's reach, audit, the touch), so a resource read is never a second way in.
 */
import { type McpServer, ResourceTemplate } from "@modelcontextprotocol/server";
import { ACTIVITY_TEMPLATE, parseActivityUri } from "./listen-uri.ts";
import { type CallRuntime, handleToolCall } from "./server-call.ts";
import type { ToolDefinition } from "./tools.ts";

const JSON_MIME = "application/json";

/** The text of a refused call, for the read's error. */
function errorText(result: { content?: unknown }): string {
  const first = Array.isArray(result.content) ? result.content[0] : undefined;
  const text = (first as { text?: unknown } | undefined)?.text;
  return typeof text === "string" ? text : "the activity could not be read";
}

export function registerActivityResource(
  server: McpServer,
  rt: CallRuntime,
  getActivity: ToolDefinition,
): void {
  server.registerResource(
    "cloudhal-activity",
    new ResourceTemplate(ACTIVITY_TEMPLATE, { list: undefined }),
    {
      title: "Who is working where on a node",
      description:
        "An article's or page's live activity: who is on it, grouped by run, its claims and free scopes (what get_activity answers). Listen to it with subscriptions/listen, narrowed with block, field or pointer query parameters.",
      mimeType: JSON_MIME,
    },
    async (uri, _variables, ctx) => {
      const parsed = parseActivityUri(uri.href);
      if (!parsed.ok) throw new Error(parsed.problem);
      const { siteId, node } = parsed.target;
      const result = await handleToolCall(rt, getActivity, { siteId, node }, ctx);
      if (!("structuredContent" in result) || result.isError === true)
        throw new Error(errorText(result as { content?: unknown }));
      return {
        contents: [
          { uri: uri.href, mimeType: JSON_MIME, text: JSON.stringify(result.structuredContent) },
        ],
      };
    },
  );
}

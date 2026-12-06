/**
 * Forms middleware (added by the `cloudhal()` integration in `cloudhal dev`; RFC-0057 §5): answers
 * the form endpoints from the local SQLite store (`forms-node.ts`). The Cloudflare Site Worker
 * answers them in its entry (`reader-endpoints.ts`).
 */
import config from "virtual:cloudhal/config";
import { analyticsBackend } from "@cloudhal/astro-renderer/runtime";
import { createNodeForms, localFormsKey, type NodeFormsBackend } from "./forms-node.ts";

interface MiddlewareContext {
  request: Request;
  clientAddress?: string;
}

const handler = createNodeForms({
  siteId: config.siteId,
  // the same local store, site row and published snapshots analytics read
  backend: analyticsBackend(config.siteId, config) as NodeFormsBackend,
  secret: () => {
    if (!config.dataDir) throw new Error("the forms middleware needs the renderer's dataDir");
    return localFormsKey(config.dataDir, { create: true });
  },
  log: (e) =>
    console.warn(
      `cloudhal: form delivery ${e.code}${e.destinationId ? ` (${e.destinationId})` : ""}`,
    ),
  onError: (m, e) => console.warn(`cloudhal: ${m}`, e),
  // RFC-0057 §8: no mail locally; the link (a sealed token, never an answer) is printed
  confirmMail: async (m) =>
    console.info(`cloudhal: newsletter signup, open this link to confirm it: ${m.link}`),
});

export async function onRequest(
  context: MiddlewareContext,
  next: () => Promise<Response>,
): Promise<Response> {
  // The socket address (Astro's `clientAddress`), never a request header.
  let ip: string | undefined;
  try {
    ip = context.clientAddress;
  } catch {
    ip = undefined;
  }
  return handler(context.request, next, ip);
}

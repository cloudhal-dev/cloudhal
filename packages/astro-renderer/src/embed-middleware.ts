/**
 * Serves Cloudhal's constant modules in `cloudhal dev`: the click-to-load player (RFC-0015 §4)
 * and the interaction runtime (RFC-0020 §4); builds write them as static assets (`integration.ts`).
 */

import { servedModules } from "./client-modules/registry.ts";

/**
 * Cloudhal's constant first-party modules `cloudhal dev` serves, from the one registry builds
 * write too (RFC-0052 §7): every current name and alias → its code.
 */
const SCRIPTS = servedModules();

interface MiddlewareContext {
  request: Request;
}

export async function onRequest(
  context: MiddlewareContext,
  next: () => Promise<Response>,
): Promise<Response> {
  const code = SCRIPTS.get(new URL(context.request.url).pathname);
  if (code === undefined) return next();
  return new Response(code, {
    headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" },
  });
}

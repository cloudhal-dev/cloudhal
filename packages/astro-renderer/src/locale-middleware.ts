/**
 * RFC-0033 §4: a localized page's internal links lead to the same locale. The page route puts a
 * localizer on `locals.cloudhalLinks` (`linkLocalizer`); this middleware rewrites the HTML it
 * rendered (`localizeLinksAsync`: a scoped snapshot first reads the `links` groups of the paths the
 * page holds, #762). Starters export it as their `src/middleware.ts`; in kit mode
 * (RFC-0050 §5) `cloudhal()` adds it itself, at `order: "post"`. It rewrites once per response:
 * the outer run marks `locals.cloudhalLinksOnce` while it waits, so an old `src/middleware.ts`
 * that re-exports it around the kit's copy does not rewrite the links twice.
 */
import { type LinkLocalize, localizeLinksAsync } from "./locales.ts";

interface MiddlewareContext {
  locals: object;
}

interface LinkLocals {
  cloudhalLinks?: LinkLocalize;
  cloudhalLinksOnce?: boolean;
}

export async function onRequest(
  context: MiddlewareContext,
  next: () => Promise<Response>,
): Promise<Response> {
  const locals = context.locals as LinkLocals;
  // Another copy of this middleware is already around this one: it does the rewrite.
  if (locals.cloudhalLinksOnce) return next();
  locals.cloudhalLinksOnce = true;
  let response: Response;
  try {
    response = await next();
  } finally {
    delete locals.cloudhalLinksOnce;
  }
  const localize = locals.cloudhalLinks;
  if (!localize || !response.headers.get("content-type")?.includes("text/html")) return response;
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  return new Response(await localizeLinksAsync(await response.text(), localize), {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

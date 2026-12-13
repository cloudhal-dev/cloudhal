/**
 * `cloudhal dev` sends the deployed site's policy as `Content-Security-Policy-Report-Only` on
 * HTML pages that set none of their own: the browser (and `render_page`) reports what the Site
 * Worker's `SITE_CSP` would block, an inline theme script say, without breaking Vite's dev client.
 * Inline styles are allowed here (#826): Vite serves every stylesheet as a `<style>` in dev, so
 * the deployed policy's `style-src 'self'` would report each one.
 */
import { SITE_CSP, withInlineStyles } from "./csp.ts";

const DEV_POLICY = withInlineStyles(SITE_CSP);

interface MiddlewareContext {
  request: Request;
}

export async function onRequest(
  _context: MiddlewareContext,
  next: () => Promise<Response>,
): Promise<Response> {
  const response = await next();
  if (!(response.headers.get("content-type") ?? "").includes("text/html")) return response;
  if (response.headers.has("content-security-policy")) return response;
  if (response.headers.has("content-security-policy-report-only")) return response;
  try {
    response.headers.set("content-security-policy-report-only", DEV_POLICY);
    return response;
  } catch {
    // Immutable headers (a fetched response): copy them.
    const headers = new Headers(response.headers);
    headers.set("content-security-policy-report-only", DEV_POLICY);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }
}

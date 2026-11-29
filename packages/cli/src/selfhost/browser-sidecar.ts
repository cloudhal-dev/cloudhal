/**
 * #292: `render_page` through an optional Chrome sidecar (RFC-0047 §6). With
 * `CLOUDHAL_BROWSER_URL` (its DevTools HTTP port, `http://chrome:9222`), the generated config gets
 * an `ExternalServer` to it and the admin Worker a `BROWSER_CDP` binding; `@cloudhal/cloudflare`'s
 * `devtoolsRenderer` drives it with the shared `cdpSession`, one browser context per render.
 *
 * The sidecar reaches the site on the private network at `CLOUDHAL_RENDER_ORIGIN` (default
 * `http://cloudhal:<site port>`, the compose and Swarm service name). It is the same on every
 * instance, as the config must be (RFC-0047 §2, invariant 2), and `render_page` opens there only
 * the page's own signed preview link.
 */

export interface BrowserSettings {
  /** `host:port` of the sidecar's DevTools HTTP endpoint. */
  readonly address: string;
  /** The origin the sidecar opens the site at. */
  readonly renderOrigin: string;
}

type Env = Readonly<Record<string, string | undefined>>;

function plainUrl(value: string, name: string, problems: string[]): URL | undefined {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    problems.push(`${name} is not a URL`);
    return undefined;
  }
  if ((url.pathname !== "" && url.pathname !== "/") || url.search || url.hash || url.username) {
    problems.push(`${name} takes a scheme, a host and a port only`);
    return undefined;
  }
  return url;
}

/** The sidecar settings, or `undefined` when `CLOUDHAL_BROWSER_URL` is unset. */
export function readBrowserSettings(
  env: Env,
  sitePort: number,
  problems: string[],
): BrowserSettings | undefined {
  const raw = env.CLOUDHAL_BROWSER_URL?.trim();
  if (!raw) return undefined;
  const url = plainUrl(raw, "CLOUDHAL_BROWSER_URL", problems);
  if (url && url.protocol !== "http:")
    problems.push(
      "CLOUDHAL_BROWSER_URL is Chrome's DevTools port over http:// (http://chrome:9222)",
    );
  const originRaw = env.CLOUDHAL_RENDER_ORIGIN?.trim() || `http://cloudhal:${sitePort}`;
  const origin = plainUrl(originRaw, "CLOUDHAL_RENDER_ORIGIN", problems);
  if (origin && origin.protocol !== "http:" && origin.protocol !== "https:")
    problems.push("CLOUDHAL_RENDER_ORIGIN is an http:// or https:// origin");
  if (!url || !origin) return undefined;
  return { address: `${url.hostname}:${url.port || "9222"}`, renderOrigin: origin.origin };
}

const q = (s: string) => JSON.stringify(s);

/** Lets the admin Worker take DevTools messages above 1 MiB (a tall page's screenshot). */
export const BROWSER_FLAGS = ["increase_websocket_message_size"] as const;

/** The admin Worker's bindings for the sidecar. */
export function browserAdminBindings(b: BrowserSettings | undefined): string[] {
  if (!b) return [];
  return [
    `(name = "BROWSER_CDP", service = "browser")`,
    `(name = "CLOUDHAL_RENDER_ORIGIN", text = ${q(b.renderOrigin)})`,
  ];
}

/** The sidecar as an `ExternalServer`: only the admin Worker is bound to it. */
export function browserServices(b: BrowserSettings | undefined): string[] {
  return b ? [`(name = "browser", external = (address = ${q(b.address)}, http = ()))`] : [];
}

/**
 * RFC-0057 invariant 4: a reader form's delivery is one POST to the destination's own address,
 * under RFC-0004 §5.7's rules (https, port 443, no credentials or IP literals, no internal names,
 * never this deployment's hosts, every resolved address public) and **never** following a
 * redirect: a `3xx` comes back as it is, and the caller decides (a sheet script's `302` counts as
 * delivered). Worker-safe; the Node transport (`@cloudhal/core-ts/media-node`) also pins the
 * vetted address.
 */
import { InvariantError } from "../errors.ts";
import {
  checkFetchUrl,
  FETCH_USER_AGENT,
  type FetchTransport,
  isPublicAddress,
  type TransportResponse,
} from "./fetcher.ts";

export interface SafePostOptions {
  readonly transport: FetchTransport;
  readonly headers: Record<string, string>;
  readonly body: string;
  readonly signal: AbortSignal;
  /** This deployment's own hosts: never posted to. */
  readonly blockedHosts?: readonly string[] | undefined;
  /** Tests only. */
  readonly isAllowedAddress?: (address: string) => boolean;
}

/** One checked POST; throws `fetch_blocked` / `fetch_failed` like `safeFetch`. */
export async function safePost(
  input: string,
  options: SafePostOptions,
): Promise<TransportResponse> {
  const { transport } = options;
  const url = checkFetchUrl(input, { blockedHosts: options.blockedHosts });
  const allowed = options.isAllowedAddress ?? isPublicAddress;
  let address: string | undefined;
  if (transport.resolve) {
    let addresses: string[];
    try {
      addresses = await transport.resolve(url.hostname);
    } catch {
      throw new InvariantError("fetch_failed", `${url.hostname} could not be resolved`);
    }
    if (addresses.length === 0)
      throw new InvariantError("fetch_failed", `${url.hostname} could not be resolved`);
    if (addresses.some((a) => !allowed(a)))
      throw new InvariantError(
        "fetch_blocked",
        `${url.hostname} resolves to a private or reserved address`,
        { host: url.hostname },
      );
    address = addresses[0];
  } else if (transport.pins) {
    throw new InvariantError("fetch_failed", "the transport cannot check addresses");
  }
  return transport.request(url, {
    ...(address !== undefined ? { address } : {}),
    method: "POST",
    headers: { "user-agent": FETCH_USER_AGENT, ...options.headers },
    body: options.body,
    signal: options.signal,
  });
}

/**
 * The isolate's client keys (RFC-0007 §6.5): HMAC(per-isolate random key, client network), so a
 * limit can count clients without keeping an IP address. An IPv6 address counts by its /64 and an
 * IPv4-mapped one as IPv4 (`clientNetwork`); a request without an address the runtime vouches for
 * gets `UNKNOWN_CLIENT_KEY`. The key never leaves the isolate and is never stored, so a client key
 * cannot be turned back into an address or matched across isolates. Comments, forms and site
 * search (RFC-0056 §4) count by it. Worker-safe.
 */
import { type HmacKey, hmac, toHex, utf8 } from "./crypto.ts";
import { clientNetwork, isClientAddress } from "./hashes.ts";

/** The isolate key of requests without a client address (an HMAC key is 24 hex characters). */
export const UNKNOWN_CLIENT_KEY = "unknown-client";

export class IsolateClientKeys {
  #key: Promise<HmacKey> | undefined;

  /** The client's key in this isolate: 12 bytes of the HMAC, hex; `UNKNOWN_CLIENT_KEY` without one. */
  async of(address: string | undefined): Promise<string> {
    if (address === undefined || !isClientAddress(address)) return UNKNOWN_CLIENT_KEY;
    this.#key ??= crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, [
      "sign",
    ]) as Promise<HmacKey>;
    return toHex((await hmac(await this.#key, utf8(clientNetwork(address)))).slice(0, 12));
  }
}

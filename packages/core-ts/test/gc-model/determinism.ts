/**
 * Makes a seed replay call for call (#787): one fake `Date` for the store, the sweep and the blob
 * store's `uploaded`, seeded ids, and digests that answer in the order they were asked (WebCrypto's
 * thread pool does not).
 */
import { createHash, webcrypto } from "node:crypto";
import { vi } from "vitest";
import { prng } from "../../src/body-doc/gates/edits.ts";

export interface FakeWorld {
  readonly setClock: (ms: number) => void;
  /** Starts the ids of `seed` over. */
  readonly reseed: (seed: number) => void;
  readonly restore: () => void;
}

export function fakeWorld(): FakeWorld {
  vi.useFakeTimers({ toFake: ["Date"] });
  let rand = prng(0);
  const fill = <T extends ArrayBufferView>(array: T): T => {
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(rand() * 256);
    return array;
  };
  const real = webcrypto as unknown as Crypto;
  const subtle = new Proxy(real.subtle, {
    get(target, prop) {
      if (prop === "digest")
        return async (algorithm: string, data: ArrayBuffer | ArrayBufferView) => {
          const bytes = ArrayBuffer.isView(data)
            ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
            : new Uint8Array(data);
          const sum = createHash(algorithm.replace("-", "").toLowerCase()).update(bytes).digest();
          return new Uint8Array(sum).buffer;
        };
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  vi.stubGlobal("crypto", {
    subtle,
    getRandomValues: fill,
    randomUUID: () => {
      const hex = Buffer.from(fill(new Uint8Array(16))).toString("hex");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`;
    },
  });
  return {
    setClock: (ms) => vi.setSystemTime(ms),
    reseed: (seed) => {
      rand = prng(seed ^ 0x5bd1e995);
    },
    restore: () => {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    },
  };
}

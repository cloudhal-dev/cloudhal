/**
 * Reader forms on Node (RFC-0057 §5): what the `cloudhal()` integration's forms middleware does for
 * `cloudhal dev`. The same `SiteForms` as the Site Worker, on the local SQLite store, with the
 * socket address as the client address and webhooks through the pinning Node transport. Mailboxes
 * and service bindings have no transport here (`no_transport`): those posts answer
 * `not_delivered`, as they would on a deployment missing the binding. A newsletter signup's
 * confirmation link is printed instead of mailed (the reader is the developer).
 *
 * The key is `CLOUDHAL_FORMS_KEY`, else the data directory's `forms.key` (created on first use,
 * 256 random bits, owner-only; `cloudhal studio` uses the same file). Nothing is stored.
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomBytes, toBase64Url } from "@cloudhal/comments";
import type { Site } from "@cloudhal/core-contracts";
import { nodeTransport } from "@cloudhal/core-ts/media-node";
import { type FormLogEvent, webhookTransport } from "@cloudhal/forms";
import { SqlFormStore } from "@cloudhal/forms/sql";
import type { SqlDriver } from "@cloudhal/storage";
import { isFormsPath, SiteForms, type SiteFormsOptions, usableFormsKey } from "./forms.ts";
import type { GraphSource } from "./source.ts";

/** The data directory's key file. */
export const LOCAL_FORMS_KEY_FILE = "forms.key";

/** `CLOUDHAL_FORMS_KEY`, else `<dataDir>/forms.key`; with `create`, a missing file is made. */
export async function localFormsKey(
  dataDir: string,
  o: { create?: boolean; env?: Record<string, string | undefined> } = {},
): Promise<string | undefined> {
  const env = o.env ?? process.env;
  if (usableFormsKey(env.CLOUDHAL_FORMS_KEY)) return env.CLOUDHAL_FORMS_KEY;
  const file = path.join(dataDir, LOCAL_FORMS_KEY_FILE);
  const stored = await readFile(file, "utf8").then(
    (s) => s.trim(),
    () => undefined,
  );
  if (usableFormsKey(stored)) return stored;
  if (!o.create) return undefined;
  const fresh = toBase64Url(randomBytes(32));
  await writeFile(file, `${fresh}\n`, { mode: 0o600 });
  return fresh;
}

export interface NodeFormsBackend {
  readonly open: () => Promise<SqlDriver>;
  readonly site: () => Promise<Site | undefined>;
  readonly snapshot: (id: string) => Promise<GraphSource>;
}

export interface NodeFormsOptions {
  readonly siteId: string;
  readonly backend: NodeFormsBackend;
  readonly secret: () => Promise<string | undefined>;
  /** #546: `CLOUDHAL_FORMS_KEY_PREVIOUS`/`_VERSION`; `process.env` when absent. */
  readonly rotation?: SiteFormsOptions["rotation"];
  readonly now?: () => Date;
  readonly log?: (event: FormLogEvent) => void;
  readonly onError?: (message: string, error?: unknown) => void;
  /** Newsletter confirmations (RFC-0057 §8): a local server has no mail, so it shows the link. */
  readonly confirmMail?: SiteFormsOptions["confirmMail"];
}

/** A request handler around the page pipeline (`next`). */
export function createNodeForms(
  options: NodeFormsOptions,
): (request: Request, next: () => Promise<Response>, clientAddress?: string) => Promise<Response> {
  let forms: Promise<SiteForms> | undefined;
  const get = () => {
    forms ??= (async () => {
      let store: SqlFormStore | undefined;
      return new SiteForms({
        siteId: options.siteId,
        secret: await options.secret(),
        rotation: options.rotation ?? process.env,
        store: async (keyring) => {
          store ??= new SqlFormStore(await options.backend.open(), { keyring });
          return store;
        },
        site: options.backend.site,
        snapshot: options.backend.snapshot,
        // local servers answer on whatever host they are reached by
        acceptRequestHost: () => true,
        transports: { webhook: webhookTransport(nodeTransport()) },
        ...(options.confirmMail ? { confirmMail: options.confirmMail } : {}),
        ...(options.now ? { now: options.now } : {}),
        ...(options.log ? { log: options.log } : {}),
        ...(options.onError ? { onError: options.onError } : {}),
      });
    })();
    forms.catch(() => {
      forms = undefined;
    });
    return forms;
  };
  return async (request, next, clientAddress) => {
    if (!isFormsPath(new URL(request.url).pathname)) return next();
    return (await (await get()).handle(request, { clientAddress })) ?? next();
  };
}

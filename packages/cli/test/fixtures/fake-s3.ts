/**
 * An in-memory S3 store behind `globalThis.fetch`, for the self-host bucket guard and migration
 * (#414): path-style `GET ?list-type=2` with small pages and continuation tokens, object GET, PUT
 * (with `If-None-Match: *`, or a store that ignores or refuses it) and DELETE. A key in
 * `modified` is listed with that `LastModified` (#643's bundle sweep).
 */
export interface FakeS3Options {
  /** Keys per listing page (default 2, so that paging is exercised). */
  readonly pageSize?: number;
  /** `ignore`: PUT overwrites whatever the header says; `refuse`: 501 NotImplemented. */
  readonly conditional?: "honour" | "ignore" | "refuse";
  /** The bucket does not exist: listings answer 404 NoSuchBucket. */
  readonly noBucket?: boolean;
}

export interface FakeS3 {
  readonly objects: Map<string, string>;
  /** `LastModified` (ISO 8601) by key; listed only for keys set here. */
  readonly modified: Map<string, string>;
  readonly calls: { method: string; key: string }[];
  /** Runs before each object PUT is applied (a racing writer). */
  beforePut?: (key: string) => void;
  install(): void;
  restore(): void;
}

const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;");

export function fakeS3(endpoint: string, bucket: string, o: FakeS3Options = {}): FakeS3 {
  const objects = new Map<string, string>();
  const modified = new Map<string, string>();
  const calls: { method: string; key: string }[] = [];
  const pageSize = o.pageSize ?? 2;
  const real = globalThis.fetch;
  const list = (url: URL): Response => {
    if (o.noBucket)
      return new Response("<Error><Code>NoSuchBucket</Code></Error>", { status: 404 });
    const prefix = url.searchParams.get("prefix") ?? "";
    const keys = [...objects.keys()].filter((k) => k.startsWith(prefix)).sort();
    const from = Number(url.searchParams.get("continuation-token") ?? "0");
    const page = keys.slice(from, from + pageSize);
    const more = from + pageSize < keys.length;
    const xml = `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>${bucket}</Name><Prefix>${esc(prefix)}</Prefix><KeyCount>${page.length}</KeyCount>${page
      .map((k) => {
        const at = modified.get(k);
        return `<Contents><Key>${esc(k)}</Key>${at ? `<LastModified>${at}</LastModified>` : ""}<Size>1</Size></Contents>`;
      })
      .join("")}<IsTruncated>${more}</IsTruncated>${
      more ? `<NextContinuationToken>${from + pageSize}</NextContinuationToken>` : ""
    }</ListBucketResult>`;
    return new Response(xml, { status: 200 });
  };
  const put = (key: string, headers: Headers, body: string): Response => {
    const guarded = headers.get("if-none-match") === "*";
    if (guarded && o.conditional === "refuse")
      return new Response("<Error><Code>NotImplemented</Code></Error>", { status: 501 });
    fake.beforePut?.(key);
    if (guarded && o.conditional !== "ignore" && objects.has(key))
      return new Response("<Error><Code>PreconditionFailed</Code></Error>", { status: 412 });
    objects.set(key, body);
    return new Response("", { status: 200 });
  };
  const handle = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const base = `/${bucket}`;
    if (!url.href.startsWith(endpoint) || !url.pathname.startsWith(base))
      return new Response("wrong bucket", { status: 400 });
    const key = decodeURIComponent(url.pathname.slice(base.length + 1));
    calls.push({ method, key });
    if (key === "" && method === "GET") return list(url);
    if (method === "GET") {
      const body = objects.get(key);
      return body === undefined
        ? new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 })
        : new Response(body, { status: 200 });
    }
    if (method === "PUT") return put(key, new Headers(init?.headers), String(init?.body ?? ""));
    if (method === "DELETE") {
      objects.delete(key);
      return new Response(null, { status: 204 });
    }
    return new Response("", { status: 405 });
  };
  const fake: FakeS3 = {
    objects,
    modified,
    calls,
    install() {
      globalThis.fetch = handle as typeof fetch;
    },
    restore() {
      globalThis.fetch = real;
    },
  };
  return fake;
}

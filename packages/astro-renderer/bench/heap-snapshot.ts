/**
 * #762's heap gate reads a V8 heap snapshot (`HeapProfiler.takeHeapSnapshot` runs a full
 * collection and counts live objects only). The snapshot is a file the bench writes and deletes;
 * this reads it without `JSON.parse` on the whole of it: the numeric arrays byte by byte into
 * typed arrays, and only the strings section as JSON.
 *
 * - `retainedBytes`: the sum of every node's self size.
 * - `outsideCache`: objects of the kinds the isolate's cache must hold alone (locale views,
 *   slices, entry records, parsed `links` and `routes` packs) reachable from a GC root without
 *   passing through the `PackCache` (nor V8's code objects, whose literal boilerplates have the
 *   same shapes), each with its retainer chain.
 */
import { readFileSync } from "node:fs";

interface Parsed {
  readonly nodeFields: readonly string[];
  readonly nodeTypes: readonly string[];
  readonly edgeFields: readonly string[];
  readonly edgeTypes: readonly string[];
  readonly nodes: Uint32Array;
  readonly edges?: Uint32Array | undefined;
  readonly strings?: readonly string[] | undefined;
}

const OPEN = 0x5b; // [
const CLOSE = 0x5d; // ]

/** The unsigned integers of the JSON array that starts at `bytes[at] === "["`. */
function numbers(bytes: Buffer, at: number, count: number): { values: Uint32Array; end: number } {
  const values = new Uint32Array(count);
  let n = 0;
  let current = -1;
  let i = at + 1;
  for (; i < bytes.length; i++) {
    const c = bytes[i] as number;
    if (c >= 48 && c <= 57) current = current < 0 ? c - 48 : current * 10 + (c - 48);
    else {
      if (current >= 0) {
        if (n < count) values[n] = current;
        n++;
        current = -1;
      }
      if (c === CLOSE) break;
    }
  }
  if (n !== count) throw new Error(`heap snapshot: ${n} numbers where ${count} were declared`);
  return { values, end: i };
}

function read(file: string, full: boolean): Parsed {
  const bytes = readFileSync(file);
  const nodesKey = bytes.indexOf('"nodes":[');
  if (nodesKey < 0) throw new Error("heap snapshot: no nodes");
  const head = bytes.subarray(0, nodesKey).toString("utf8").trimEnd();
  const header = JSON.parse(`${head.endsWith(",") ? head.slice(0, -1) : head}}`) as {
    snapshot: {
      meta: {
        node_fields: string[];
        node_types: [string[]];
        edge_fields: string[];
        edge_types: [string[]];
      };
      node_count: number;
      edge_count: number;
    };
  };
  const { meta, node_count, edge_count } = header.snapshot;
  const nodes = numbers(bytes, nodesKey + '"nodes":'.length, node_count * meta.node_fields.length);
  const base = {
    nodeFields: meta.node_fields,
    nodeTypes: meta.node_types[0],
    edgeFields: meta.edge_fields,
    edgeTypes: meta.edge_types[0],
    nodes: nodes.values,
  };
  if (!full) return base;
  const edgesKey = bytes.indexOf('"edges":[', nodes.end);
  const edges = numbers(bytes, edgesKey + '"edges":'.length, edge_count * meta.edge_fields.length);
  const stringsKey = bytes.indexOf('"strings":[', edges.end);
  const last = bytes.lastIndexOf(CLOSE);
  if (stringsKey < 0 || bytes[stringsKey + '"strings":'.length] !== OPEN)
    throw new Error("heap snapshot: no strings");
  const strings = JSON.parse(
    bytes.subarray(stringsKey + '"strings":'.length, last + 1).toString("utf8"),
  ) as string[];
  return { ...base, edges: edges.values, strings };
}

/** The live bytes a snapshot counts: every node's self size. */
export function retainedBytes(file: string): number {
  const s = read(file, false);
  const width = s.nodeFields.length;
  const size = s.nodeFields.indexOf("self_size");
  let total = 0;
  for (let i = size; i < s.nodes.length; i += width) total += s.nodes[i] as number;
  return total;
}

/** What the cache must hold alone, by the property names an object of the kind has. */
const KINDS: readonly (readonly [string, readonly string[]])[] = [
  ["locale view", ["slices", "derived", "current", "locale"]],
  ["slice", ["items", "bytes"]],
  ["entry record", ["siteId", "collection", "slug", "locale", "status"]],
  ["links target", ["path", "id", "group", "versions"]],
  ["routes pack", ["rows", "groups"]],
  ["locale pack", ["refs", "bodies", "gates"]],
];

/** Objects of `KINDS` a GC root reaches without passing through the `PackCache`, with chains. */
export function outsideCache(file: string, limit = 5): string[] {
  const s = read(file, true);
  const edges = s.edges as Uint32Array;
  const strings = s.strings as readonly string[];
  const nf = s.nodeFields.length;
  const ef = s.edgeFields.length;
  const iType = s.nodeFields.indexOf("type");
  const iName = s.nodeFields.indexOf("name");
  const iEdges = s.nodeFields.indexOf("edge_count");
  const eType = s.edgeFields.indexOf("type");
  const eName = s.edgeFields.indexOf("name_or_index");
  const eTo = s.edgeFields.indexOf("to_node");
  const count = s.nodes.length / nf;
  const first = new Uint32Array(count + 1);
  for (let i = 0; i < count; i++)
    first[i + 1] = (first[i] as number) + (s.nodes[i * nf + iEdges] as number);
  const typeOf = (i: number) => s.nodeTypes[s.nodes[i * nf + iType] as number];
  const nameOf = (i: number) => strings[s.nodes[i * nf + iName] as number] ?? "";
  const edgeName = (e: number) => {
    const t = s.edgeTypes[edges[e + eType] as number];
    const v = edges[e + eName] as number;
    return t === "element" || t === "hidden" ? `[${v}]` : (strings[v] ?? "");
  };
  const parent = new Int32Array(count).fill(-1);
  const via: string[] = new Array(count);
  const seen = new Uint8Array(count);
  const queue: number[] = [0];
  seen[0] = 1;
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q] as number;
    if (typeOf(i) === "object" && nameOf(i) === "PackCache") continue;
    // V8's own (feedback, allocation sites and their literal boilerplates) holds no data
    if (typeOf(i) === "code") continue;
    for (let e = (first[i] as number) * ef; e < (first[i + 1] as number) * ef; e += ef) {
      const t = s.edgeTypes[edges[e + eType] as number];
      if (t === "weak" || t === "shortcut") continue;
      const to = (edges[e + eTo] as number) / nf;
      if (seen[to]) continue;
      seen[to] = 1;
      parent[to] = i;
      via[to] = edgeName(e);
      queue.push(to);
    }
  }
  const out: string[] = [];
  for (const i of queue) {
    if (out.length >= limit) break;
    if (typeOf(i) !== "object") continue;
    const names = new Map<string, number>();
    for (let e = (first[i] as number) * ef; e < (first[i + 1] as number) * ef; e += ef)
      names.set(edgeName(e), (edges[e + eTo] as number) / nf);
    const kind = KINDS.find(([, props]) => props.every((p) => names.has(p)));
    // a JSON Schema's `properties` names the same keys, with objects for values
    const firstValue = kind && names.get(kind[1][0] as string);
    if (!kind || firstValue === undefined || typeOf(firstValue) === "object") continue;
    const chain: string[] = [];
    for (let n = i; n > 0 && chain.length < 24; n = parent[n] as number)
      chain.push(`${typeOf(n)}:${nameOf(n).slice(0, 40)} <-${via[n]}-`);
    out.push(`${kind[0]}: ${chain.join(" ")}`);
  }
  return out;
}

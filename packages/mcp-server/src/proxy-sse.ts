/**
 * The two readers the stdio proxy needs, both linear (hard rule 13: `indexOf` scans, no regexes):
 * newline-delimited messages from stdin, and Server-Sent Events from an `/mcp` answer.
 */

/** A message longer than this (4 MiB) is dropped, not buffered without end. */
export const MAX_LINE = 4 * 1024 * 1024;

/**
 * Splits a byte or text stream into lines (`\n`, an optional `\r` before it is dropped). A line
 * longer than `MAX_LINE` is skipped up to its end and reported through `onTooLong`.
 */
export async function* readLines(
  input: AsyncIterable<Uint8Array | string> | Iterable<Uint8Array | string>,
  onTooLong?: () => void,
): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = "";
  let skipping = false;
  for await (const chunk of input) {
    // Only the new text is searched for a newline: the buffer before it had none.
    const from = buffer.length;
    buffer += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
    let start = 0;
    let nl = buffer.indexOf("\n", from);
    while (nl >= 0) {
      const line = buffer.slice(start, nl);
      start = nl + 1;
      if (skipping) skipping = false;
      else yield line.endsWith("\r") ? line.slice(0, -1) : line;
      nl = buffer.indexOf("\n", start);
    }
    buffer = buffer.slice(start);
    if (buffer.length > MAX_LINE) {
      buffer = "";
      if (!skipping) onTooLong?.();
      skipping = true;
    }
  }
  if (!skipping && buffer.length > 0) yield buffer;
}

/**
 * The `data` of each event in an SSE body (`text/event-stream`), joined across its `data:` lines;
 * comments (keep-alives) and other fields are skipped.
 */
export async function* readSseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const lines = readLines(body as unknown as AsyncIterable<Uint8Array>);
  let data: string[] = [];
  let size = 0;
  let dropped = false;
  for await (const line of lines) {
    if (line === "") {
      if (data.length > 0 && !dropped) yield data.join("\n");
      data = [];
      size = 0;
      dropped = false;
      continue;
    }
    if (dropped || line.startsWith(":") || !line.startsWith("data")) continue;
    const colon = line.indexOf(":");
    if (colon !== 4 && line !== "data") continue;
    let value = colon < 0 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    size += value.length;
    if (size > MAX_LINE) {
      data = [];
      dropped = true;
      continue;
    }
    data.push(value);
  }
  if (data.length > 0 && !dropped) yield data.join("\n");
}

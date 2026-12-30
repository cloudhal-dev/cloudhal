/**
 * RFC-0064 §2: what `cloudhal pull` puts in the address of the approval page, and the address the
 * browser goes back to. Anyone can write such a link, so every part is checked, and the way back
 * is always `127.0.0.1`: the address names a port, never a host (invariant 5).
 */
export interface ExportRequest {
  siteId: string;
  /** The SHA-256 of the command's secret, in base64url. */
  challenge: string;
  port: number;
  /** Given back unchanged, so the command knows the answer is to its own question. */
  state: string;
}

/** The command's answer: a one-use code, or that the Owner cancelled. */
export type ExportAnswer = { code: string } | { error: "access_denied" };

const PORT_MIN = 1024;
const PORT_MAX = 65535;

/** The request in the page's query string, or undefined when a part is missing or wrong. */
export function parseExportRequest(search: string): ExportRequest | undefined {
  const params = new URLSearchParams(search);
  const [siteId, challenge, port, state] = ["site", "challenge", "port", "state"].map(
    (name) => params.get(name) ?? "",
  ) as [string, string, string, string];
  if (!/^[a-z]{1,16}_[A-Za-z0-9]{6,32}$/.test(siteId)) return undefined;
  if (!/^[A-Za-z0-9_-]{43}$/.test(challenge)) return undefined;
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(state)) return undefined;
  if (!/^[1-9]\d{3,4}$/.test(port)) return undefined;
  const number = Number(port);
  return number >= PORT_MIN && number <= PORT_MAX
    ? { siteId, challenge, port: number, state }
    : undefined;
}

/** Where the browser takes `answer`: the command, listening on this computer. */
export function exportAnswerUrl(
  { port, state }: Pick<ExportRequest, "port" | "state">,
  answer: ExportAnswer,
): string {
  return `http://127.0.0.1:${port}/?${new URLSearchParams({ ...answer, state })}`;
}

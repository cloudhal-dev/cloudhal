/**
 * What the swarm's agent calls answered when they did not succeed (#698): a histogram of the
 * statuses, with `thrown` for a `fetch` that threw, and the first few distinct messages, each cut
 * short, so a report says what its `errors` were. A pure tally: `driver.ts` feeds it, and
 * `problems()` there judges the count (see its comment for which answers fail a run).
 */

/** Distinct messages kept per swarm, and the characters kept of each. */
export const MAX_ERROR_MESSAGES = 5;
export const MAX_MESSAGE_CHARS = 200;
/** The histogram's key for a `fetch` that threw instead of answering. */
export const THROWN = "thrown";

/**
 * One agent call's outcome: 2xx is `ok`, 429 is the room asking the agent to slow down (reported as
 * `slowDowns`), and every other status is an `error`.
 */
export function classifyStatus(status: number): "ok" | "slowDown" | "error" {
  if (status >= 200 && status < 300) return "ok";
  if (status === 429) return "slowDown";
  return "error";
}

const cut = (text: string) =>
  text
    .slice(0, 4 * MAX_MESSAGE_CHARS)
    .replace(/\s+/g, " ")
    .trim();

/**
 * A thrown error's message with its causes: Node's `fetch` throws `TypeError: fetch failed` and
 * keeps the socket's reason (`UND_ERR_SOCKET`, `ECONNRESET`, …) in `cause`.
 */
export function describeError(error: unknown): string {
  const parts: string[] = [];
  let e: unknown = error;
  for (let depth = 0; e !== undefined && e !== null && depth < 4; depth++) {
    if (e instanceof Error) {
      const code = (e as { code?: unknown }).code;
      parts.push(`${e.name}${typeof code === "string" ? ` ${code}` : ""}: ${e.message}`);
      e = e.cause;
    } else {
      parts.push(String(e));
      break;
    }
  }
  return cut(parts.join(" <- ")).slice(0, MAX_MESSAGE_CHARS);
}

export interface CallErrorReport {
  errors: number;
  /** Errors by status, `thrown` for a `fetch` that threw; empty when there were none. */
  errorStatuses: Record<string, number>;
  /** Up to `MAX_ERROR_MESSAGES` distinct messages: `<status>: <body>` or the thrown error. */
  errorMessages?: string[];
}

export class CallErrors {
  #count = 0;
  readonly #statuses: Record<string, number> = {};
  readonly #messages: string[] = [];

  /** A call that answered with an error status; `body` is the start of what it answered. */
  status(status: number, body: string): void {
    this.#add(String(status), `${status}: ${cut(body)}`.slice(0, MAX_MESSAGE_CHARS));
  }

  /** A call whose `fetch` threw. */
  thrown(error: unknown): void {
    this.#add(THROWN, describeError(error));
  }

  #add(key: string, message: string): void {
    this.#count++;
    this.#statuses[key] = (this.#statuses[key] ?? 0) + 1;
    if (this.#messages.length < MAX_ERROR_MESSAGES && !this.#messages.includes(message))
      this.#messages.push(message);
  }

  report(): CallErrorReport {
    return {
      errors: this.#count,
      errorStatuses: { ...this.#statuses },
      ...(this.#messages.length ? { errorMessages: [...this.#messages] } : {}),
    };
  }
}

/** `500 ×12, thrown ×3`: a swarm row's histogram, for a failure line. */
export function statusSummary(statuses: unknown): string {
  if (!statuses || typeof statuses !== "object") return "";
  return Object.entries(statuses as Record<string, unknown>)
    .map(([status, n]) => `${status} ×${String(n)}`)
    .join(", ");
}

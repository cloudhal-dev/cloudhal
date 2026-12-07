/**
 * RFC-0058 §6a.7's two queues: a room's work runs one job at a time, and people's jobs go before
 * agents' whenever both wait. Within a lane, first in, first out. A job that fails rejects its own
 * promise only; the queue goes on.
 *
 * People's presence and claim frames never wait here (the room handles them as they arrive);
 * what does is work that needs the room's one order: writes, and the room's own flushes.
 */

export type Lane = "people" | "agents";

interface Job {
  work: () => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
}

export class FairQueue {
  readonly #lanes: Record<Lane, Job[]> = { people: [], agents: [] };
  #running = false;

  /** Runs `work` after what waits before it in its lane, and after every waiting people's job. */
  run<T>(lane: Lane, work: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.#lanes[lane].push({ work, resolve: resolve as (value: unknown) => void, reject });
      if (!this.#running) void this.#pump();
    });
  }

  /** Jobs waiting (not the one running). */
  get waiting(): number {
    return this.#lanes.people.length + this.#lanes.agents.length;
  }

  async #pump(): Promise<void> {
    this.#running = true;
    try {
      for (;;) {
        const job = this.#lanes.people.shift() ?? this.#lanes.agents.shift();
        if (!job) return;
        try {
          job.resolve(await job.work());
        } catch (e) {
          job.reject(e);
        }
      }
    } finally {
      this.#running = false;
    }
  }
}

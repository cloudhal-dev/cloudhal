/**
 * A room's duplicate checks and filings (RFC-0058 §6, §9), apart from `RoomWrites`: an identical
 * call within a minute is refused (applied, or filed as a proposal), and a write judged a
 * proposal or the run's branch is filed from the room's node (`live-room-propose.ts`); one held
 * back (a field write a person is in the way of) is refused with the reason.
 *
 * A page proposal filed (or a run's branch on the page added to) is told to the people in the
 * room (#627): `notice {code: "proposal_filed", proposalId, by}` in the next batch
 * (`proposalFrames`, `live-room-batch.ts`), so Studio asks for the page's proposals again at once. Listeners never hear
 * it; the agent hears `downgraded_to_proposal` in its reply.
 */
import type { LiveProposalFiledNotice } from "@cloudhal/core-contracts";
import type { LoggedOp, RoomWriteAnswer } from "@cloudhal/core-ts/live";
import { seededIds } from "@cloudhal/core-ts/live";
import { type ToolContext, ToolError } from "./common.ts";
import type { Verdict } from "./live-landing.ts";
import { runOf } from "./live-room-audit.ts";
import { remember } from "./live-room-load.ts";
import { fileLanding, filePageLanding } from "./live-room-propose.ts";
import { refused } from "./live-room-refusals.ts";

type Refused = Extract<RoomWriteAnswer, { status: "refused" }>;
type Proposed = Extract<RoomWriteAnswer, { status: "proposed" }>;

const DUPLICATE_MS = 60_000;
/** Filed proposals waiting for the next batch, at most (one per proposal; the oldest go first). */
const FILED_CAP = 50;

export interface FilingHost {
  now(): number;
  /** Seeds the store's ids for the filing. */
  seed(ids: (prefix: string) => string): void;
  salt(): string;
  /** The tool context the op files in (the room's node). */
  context(op: Omit<LoggedOp, "seq">): ToolContext;
  /** A page proposal was filed: the runtime sends its next batch soon. */
  filed(): void;
}

export class RoomFiling {
  readonly #h: FilingHost;
  /** Digests of filed proposals (a repeated call files nothing twice). */
  readonly #filed = new Map<string, number>();
  /** Page proposals filed since the last batch, by id (#627). */
  readonly #told = new Map<string, LiveProposalFiledNotice>();

  constructor(host: FilingHost) {
    this.#h = host;
  }

  /** The refusal of a repeated call: filed a moment ago, or applied a moment ago (`dup`). */
  repeated(digest: string, dup: { seq: number } | undefined): Refused | undefined {
    const filedAt = this.#filed.get(digest);
    if (filedAt !== undefined && this.#h.now() - filedAt < DUPLICATE_MS)
      return refused(
        new ToolError(
          "conflict",
          "this exact call was filed as a proposal a moment ago; read the node again before you repeat a change",
        ),
      );
    if (dup)
      return refused(
        new ToolError(
          "conflict",
          `this exact call was applied a moment ago (seq ${dup.seq}); read the node again before you repeat a change`,
          { seq: dup.seq },
        ),
      );
    return undefined;
  }

  /** A write judged elsewhere than the room's node (see the module comment). */
  async land(
    op: Omit<LoggedOp, "seq">,
    verdict: Verdict,
    digest: string,
  ): Promise<Proposed | Refused> {
    const notice = verdict.landing.mode === "apply" ? undefined : verdict.landing.notice;
    if (verdict.route === "held" || !notice)
      return refused(
        new ToolError(
          "conflict",
          `a person is working on this part (${notice?.reason ?? "occupied"}) and fields take no proposals, so this write was not applied. Wait for them (claim_work with wait: true queues you) or work on another part`,
          {
            landing: verdict.landing.mode,
            ...(notice ? { reason: notice.reason, holders: notice.holders } : {}),
          },
        ),
      );
    this.#h.seed(seededIds(`${this.#h.salt()}:proposal:${op.requestId}`));
    try {
      const file = verdict.write.kind === "page" ? filePageLanding : fileLanding;
      const result = await file(
        { ...op.args },
        this.#h.context(op),
        verdict,
        runOf(op as LoggedOp),
      );
      remember(this.#filed, digest, this.#h.now());
      if (verdict.write.kind === "page") this.#tell(result, op.actor);
      return { status: "proposed", result, notices: [notice] };
    } catch (e) {
      return refused(e);
    }
  }

  /** The page proposals filed since the last call, each once, as notices for the room's people. */
  take(): LiveProposalFiledNotice[] {
    const told = [...this.#told.values()];
    this.#told.clear();
    return told;
  }

  #tell(result: Record<string, unknown>, by: LoggedOp["actor"]): void {
    const proposalId = (result.proposal as { id?: unknown } | undefined)?.id;
    if (typeof proposalId !== "string") return;
    this.#told.delete(proposalId);
    this.#told.set(proposalId, { code: "proposal_filed", proposalId, by });
    for (const id of this.#told.keys()) {
      if (this.#told.size <= FILED_CAP) break;
      this.#told.delete(id);
    }
    this.#h.filed();
  }
}

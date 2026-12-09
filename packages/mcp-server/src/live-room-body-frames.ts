/**
 * A body room's frames before the runtime numbers them (RFC-0058 §2, §4, phase D3): the sender's
 * `accepted`, everyone else's `bodySteps`, the notices, and the `bodySteps` a returning client
 * catches up with after its `welcome`. Each says who gets it (`to` one connection, or everyone
 * but `except`); the runtime numbers them with the room's `seq` when it sends its batch.
 */
import type {
  LiveAcceptedFrame,
  LiveActor,
  LiveBodyStepsFrame,
  LiveNoticeFrame,
} from "@cloudhal/core-contracts";
import type { BatchAnswer, CommittedStep } from "@cloudhal/core-ts/body-doc";
import { MAX_BATCH_STEPS } from "@cloudhal/core-ts/body-doc";

type Unnumbered<F> = Omit<F, "seq">;

/** A body frame and who gets it. */
export interface RoutedBodyFrame {
  frame:
    | Unnumbered<LiveAcceptedFrame>
    | Unnumbered<LiveBodyStepsFrame>
    | Unnumbered<LiveNoticeFrame>;
  /** Only this connection (the sender's `accepted`). */
  to?: string;
  /** Everyone but this connection (others' `bodySteps`). */
  except?: string;
}

/** A routed frame numbered for sending. */
export interface NumberedBodyFrame {
  frame: LiveAcceptedFrame | LiveBodyStepsFrame | LiveNoticeFrame;
  to?: string;
  except?: string;
}

/** The answer to the sender: the batch as committed (`refused` and `code` for a refused suffix). */
export function acceptedFrame(
  answer: Extract<BatchAnswer, { kind: "accepted" }>,
): Unnumbered<LiveAcceptedFrame> {
  return {
    schemaVersion: 1,
    kind: "accepted",
    version: answer.version,
    clientId: answer.clientId,
    batchId: answer.batchId,
    steps: answer.steps as LiveAcceptedFrame["steps"],
    ...(answer.refused ? { refused: answer.refused, code: answer.code ?? "refused" } : {}),
  };
}

/** Steps someone committed, for everyone else (`clientId`/`batchId` when they were a batch). */
export function bodyStepsFrame(input: {
  version: number;
  steps: readonly unknown[];
  actor: LiveActor;
  clientId?: string | undefined;
  batchId?: string | undefined;
}): Unnumbered<LiveBodyStepsFrame> {
  return {
    schemaVersion: 1,
    kind: "bodySteps",
    version: input.version,
    steps: input.steps as LiveBodyStepsFrame["steps"],
    actor: input.actor,
    ...(input.clientId ? { clientId: input.clientId } : {}),
    ...(input.batchId ? { batchId: input.batchId } : {}),
  };
}

/**
 * The steps committed since a client's `bodyVersion` as `bodySteps`, one frame per batch (and at
 * most 1,000 steps each), each with the actor of its steps (`actorOf` names them for the frame).
 */
export function catchUpFrames(
  from: number,
  steps: readonly CommittedStep[],
  actorOf: (step: CommittedStep) => LiveActor,
): Unnumbered<LiveBodyStepsFrame>[] {
  const out: Unnumbered<LiveBodyStepsFrame>[] = [];
  let version = from;
  let i = 0;
  while (i < steps.length) {
    const first = steps[i] as CommittedStep;
    const group: CommittedStep[] = [];
    while (i < steps.length && group.length < MAX_BATCH_STEPS) {
      const s = steps[i] as CommittedStep;
      if (s.clientId !== first.clientId || s.batchId !== first.batchId) break;
      group.push(s);
      i++;
    }
    out.push(
      bodyStepsFrame({
        version,
        steps: group.map((s) => s.step.toJSON()),
        actor: actorOf(first),
        clientId: first.clientId,
        batchId: first.batchId,
      }),
    );
    version += group.length;
  }
  return out;
}

/** A body room's notice (`saved`, `save_refused`, `recovery_saved`) for everyone. */
export const bodyNotice = (notice: {
  code: "saved" | "save_refused" | "recovery_saved";
  version: number;
  rev?: number;
}): Unnumbered<LiveNoticeFrame> => ({ schemaVersion: 1, kind: "notice", ...notice });

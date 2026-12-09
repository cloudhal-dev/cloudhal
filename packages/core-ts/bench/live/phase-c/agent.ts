/**
 * The agent in phase C's gate: an MCP client that reads the page once (`get_page`) and then, until
 * the run ends, changes one heading's text per `patch_draft` call (seeded section and heading,
 * 50–200 ms between calls), each from the `rev` its last reply gave. It never retries: an applied
 * call is done, one filed as a page proposal is done too (`downgraded_to_proposal`), and any error
 * is the gate's failure.
 */
import type { AgentCall, Ledger } from "./ledger.ts";
import { GATE_HEADINGS, GATE_SECTIONS, headingPath } from "./page.ts";
import { type GateTarget, sleep } from "./target.ts";

export async function runAgent(
  t: GateTarget,
  options: { rand: () => number; ledger: Ledger; until: number },
): Promise<void> {
  const { rand, ledger, until } = options;
  const at = { siteId: t.page.siteId, pageId: t.page.id };
  const read = await t.call("get_page", at);
  if (read.error) throw new Error(`get_page: ${read.text}`);
  let rev = Number((read.data.page as { rev: number }).rev);
  let n = 0;
  while (Date.now() < until) {
    await sleep(50 + Math.floor(rand() * 150));
    const s = Math.floor(rand() * GATE_SECTIONS);
    const h = Math.floor(rand() * GATE_HEADINGS);
    const value = `Agent-${++n}`;
    const path = headingPath(s, h);
    const began = Date.now();
    const res = await t.call("patch_draft", {
      ...at,
      rev,
      ops: [{ op: "replace", path, value }],
    });
    const notices = ((res.data.notices ?? []) as { code: string; reason?: string }[]).map(
      (x) => x.code,
    );
    for (const code of notices) ledger.notice(code);
    const call: AgentCall = {
      value,
      path,
      ms: Date.now() - began,
      notices,
      outcome: outcomeOf(res),
    };
    ledger.calls.push(call);
    const next = res.data.rev ?? (res.data.page as { rev?: number } | undefined)?.rev;
    if (typeof next === "number" && next > rev) rev = next;
  }
}

function outcomeOf(res: Awaited<ReturnType<GateTarget["call"]>>): AgentCall["outcome"] {
  if (res.error) return { status: "error", code: res.code ?? "unknown", text: res.text };
  const proposal = res.data.proposal as { id?: string } | undefined;
  if (proposal?.id) {
    const reason = ((res.data.notices ?? []) as { code: string; reason?: string }[]).find(
      (x) => x.code === "downgraded_to_proposal",
    )?.reason;
    return { status: "proposed", id: proposal.id, ...(reason ? { reason } : {}) };
  }
  return {
    status: "applied",
    seq: Number(res.data.seq),
    pending: res.data.pending === true,
  };
}

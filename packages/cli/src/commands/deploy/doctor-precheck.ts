/**
 * `cloudhal deploy`'s pre-check (RFC-0049 §6): `cloudhal doctor` runs first and its findings are
 * printed. The deploy stops only on `toolchain_skew`, which would fail or break the build;
 * every other finding is advice. With `--release` nothing is built, so it never stops. A project
 * without a manifest gets warnings, never a refusal (invariant 5). `--no-doctor` skips it.
 */
import { type DoctorReport, describeFinding, doctor } from "../doctor.ts";

export interface PrecheckDecision {
  /** What to print, one line each. */
  readonly lines: string[];
  /** True: refuse the deploy. */
  readonly stop: boolean;
}

/** What the deploy prints and whether it stops, for a doctor report. */
export function precheckDecision(report: DoctorReport, release: boolean): PrecheckDecision {
  const skew = report.findings.some((f) => f.code === "toolchain_skew");
  const stop = skew && !release;
  if (report.findings.length === 0) return { lines: ["cloudhal doctor: no findings"], stop };
  const lines = ["cloudhal doctor:", ...report.findings.flatMap(describeFinding)];
  if (stop)
    lines.push(
      "deploy stopped: the installed toolchain is out of its peer ranges. Install matching versions, or pass --no-doctor to deploy anyway.",
    );
  else if (skew)
    lines.push("--release builds nothing here, so the deploy goes on despite toolchain_skew.");
  return { lines, stop };
}

/** Runs the pre-check: prints the findings and throws when the deploy must stop. */
export async function deployPrecheck(
  projectDir: string,
  options: { readonly release: boolean; readonly log: (line: string) => void },
): Promise<PrecheckDecision> {
  const decision = precheckDecision(await doctor({ projectDir }), options.release);
  for (const line of decision.lines) options.log(line);
  if (decision.stop)
    throw new Error(
      "toolchain_skew: deploy stopped (see cloudhal doctor; --no-doctor skips the check)",
    );
  return decision;
}

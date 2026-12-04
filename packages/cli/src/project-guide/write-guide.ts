/**
 * Writes RFC-0049 phase B's guide files into a site project (`planProjectGuide`): the manifest,
 * the two coding-agent skills in both roots, the AGENTS.md block and the CLAUDE.md line. The
 * manifest is checked with the precompiled validator before anything is written; broken AGENTS.md
 * markers stop the run before anything is written too. Only files that differ are written.
 */
import { lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { assertValid } from "@cloudhal/core-contracts";
import { cliVersion, monorepoRoot } from "../assets.ts";
import {
  type GuideOptions,
  generatedFiles,
  ownershipManifest,
  planProjectGuide,
} from "./guide-files.ts";
import { MERGED_FILE_MAX_CHARS, ProjectGuideError } from "./merged-files.ts";

/** A file this large is no guide file (UTF-8 takes at most 4 bytes a character). */
const MAX_READ_BYTES = 4 * MERGED_FILE_MAX_CHARS;

/**
 * This CLI's options: its version, and `source` when it runs from a source checkout (the same
 * test `init` uses to link `@cloudhal/*` to the checkout), where the version may be unreleased.
 */
export async function cliGuideOptions(starter = "blog"): Promise<GuideOptions> {
  const source = (await monorepoRoot()) !== undefined;
  return { version: await cliVersion(), starter, ...(source ? { source } : {}) };
}

/** The current text of each file the plan may touch; refuses anything but a regular file. */
export async function currentTexts(
  projectDir: string,
  rels: readonly string[],
): Promise<Map<string, string>> {
  const texts = new Map<string, string>();
  for (const rel of rels) {
    const abs = path.join(projectDir, rel);
    const info = await lstat(abs).catch(() => undefined);
    if (!info) continue;
    if (!info.isFile()) throw new ProjectGuideError(`${rel} is not a regular file: left as it is`);
    if (info.size > MAX_READ_BYTES)
      throw new ProjectGuideError(`${rel} is over ${MAX_READ_BYTES} bytes: left as it is`);
    texts.set(rel, await readFile(abs, "utf8"));
  }
  return texts;
}

/** Brings the project's guide files up to `options` (default: this CLI's); the paths written. */
export async function writeProjectGuide(
  projectDir: string,
  options?: GuideOptions,
): Promise<string[]> {
  const o = options ?? (await cliGuideOptions());
  assertValid("ownership-manifest", ownershipManifest(o));
  const rels = [...generatedFiles(o).map((f) => f.path), "AGENTS.md", "CLAUDE.md"];
  const texts = await currentTexts(projectDir, rels);
  const plan = planProjectGuide((rel) => texts.get(rel), o);
  for (const file of plan) {
    const abs = path.join(projectDir, file.path);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, file.content);
  }
  return plan.map((f) => f.path);
}

/**
 * What `cloudhal doctor`'s checks and `--fix` read from a site project (RFC-0049 §6), once: its
 * manifest, the release it comes from (the manifest's, else the best-matching one), whether that
 * release is newer than this CLI, and every platform file present with the releases whose copy it
 * is. Offline; it never enters `.cloudhal/` or build output (`scanProject`).
 */

import type { PasswordlessAnswer } from "../selfhost/passwordless.ts";
import { indexedContents, type ManifestRead, readManifest, scanProject } from "./project-scan.ts";
import { compareVersionText } from "./semver-range.ts";
import { platformReleases } from "./site-css.ts";
import {
  bestMatchingRelease,
  contentHash,
  DEFAULT_STARTER,
  hookFor,
  type ReleaseMatch,
} from "./starter-index.ts";

export interface PlatformFile {
  readonly path: string;
  readonly hook: string;
  /** The released versions whose copy this is, oldest first; empty: edited. */
  readonly releases: readonly string[];
}

export interface DoctorContext {
  readonly projectDir: string;
  readonly cliVersion: string;
  readonly manifest: ManifestRead;
  readonly starter: string;
  /** The manifest's release, else the best-matching one (inferred), else none (unknown). */
  readonly release: {
    readonly version: string | null;
    readonly from: "manifest" | "inferred" | "unknown";
  };
  /** The release the project's files match most, with or without a manifest. */
  readonly best: ReleaseMatch | undefined;
  /** The manifest's release is newer than this CLI (`cli_behind`). */
  readonly behind: boolean;
  /** Every platform file present, sorted by path. */
  readonly platform: readonly PlatformFile[];
  /** RFC-0060 P7: the passkey switch here and, with `--remote`, what the deployment answered. */
  readonly accounts?: {
    readonly passkeysOff: boolean;
    readonly deployment: PasswordlessAnswer | undefined;
  };
}

export async function doctorContext(
  projectDir: string,
  cliVersion: string,
): Promise<DoctorContext> {
  const manifest = await readManifest(projectDir);
  const present = manifest.state === "present" ? manifest.manifest : undefined;
  const starter = present?.starter.name ?? DEFAULT_STARTER;
  const scan = await scanProject(projectDir, starter);
  const contents = await indexedContents(projectDir, scan, starter);
  const platform: PlatformFile[] = [];
  for (const file of scan.files) {
    if (file.zone !== "platform") continue;
    const bytes = contents.get(file.path);
    platform.push({
      path: file.path,
      hook: hookFor(file.path, starter) ?? "",
      releases: bytes ? platformReleases(file.path, bytes, starter) : [],
    });
  }
  const hashes = new Map([...contents].map(([p, bytes]) => [p, contentHash(bytes)]));
  const best = bestMatchingRelease(hashes, starter);
  const release: DoctorContext["release"] = present
    ? { version: present.starter.version, from: "manifest" }
    : best
      ? { version: best.version, from: "inferred" }
      : { version: null, from: "unknown" };
  const behind = present
    ? (compareVersionText(present.starter.version, cliVersion) ?? 0) > 0
    : false;
  return { projectDir, cliVersion, manifest, starter, release, best, behind, platform };
}

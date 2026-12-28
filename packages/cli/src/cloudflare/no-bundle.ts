/**
 * A Wrangler config that uploads modules somebody already bundled, unchanged: a signed release's
 * (`deploy/release/configs.ts`, RFC-0046 §11b) or an `@astrojs/cloudflare` 15 build's
 * (`hand-over.ts`, RFC-0062 §2). It is the generated config with
 *
 * - `main` the main module and `no_bundle: true`;
 * - one `rules` entry per module type whose globs are exactly that type's module paths, with
 *   `fallthrough: false`, and `preserve_file_names`, so wrangler uploads exactly the listed
 *   modules under the names the code imports;
 * - `assets.directory` the static files, when there are any.
 */
import path from "node:path";

/** Module types (a release manifest's, and the Build Output Specification's) → wrangler rule types. */
export const RULE_TYPES: Readonly<Record<string, string>> = {
  esm: "ESModule",
  cjs: "CommonJS",
  wasm: "CompiledWasm",
  text: "Text",
  data: "Data",
};

export type ModulesByType = Readonly<Record<string, readonly string[]>>;

export interface BundledWorker {
  readonly modulesDir: string;
  /** In `modulesDir`, like every path of `modulesByType`. */
  readonly mainModule: string;
  readonly modulesByType: ModulesByType;
  readonly assetsDir: string | undefined;
}

const posix = (p: string) => p.split(path.sep).join("/");

/** `config` changed to upload `worker` as it is; every path is relative to `configDir`. */
export function noBundleConfig(
  config: object,
  worker: BundledWorker,
  configDir: string,
): Record<string, unknown> {
  const { $schema: _schema, assets, ...rest } = config as Record<string, unknown>;
  const rel = (p: string) => posix(path.relative(configDir, p)) || ".";
  const rules = Object.entries(worker.modulesByType).map(([type, paths]) => {
    const rule = Object.hasOwn(RULE_TYPES, type) ? RULE_TYPES[type] : undefined;
    if (!rule) throw new Error(`the bundle lists a module of unknown type ${type}`);
    return { type: rule, globs: [...paths].sort(), fallthrough: false };
  });
  return {
    ...rest,
    main: rel(path.join(worker.modulesDir, worker.mainModule)),
    base_dir: rel(worker.modulesDir),
    no_bundle: true,
    find_additional_modules: true,
    preserve_file_names: true,
    rules,
    ...(worker.assetsDir === undefined
      ? {}
      : {
          assets: {
            ...(typeof assets === "object" ? assets : {}),
            binding: "ASSETS",
            directory: rel(worker.assetsDir),
          },
        }),
  };
}

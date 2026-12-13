import { configDefaults, defineConfig } from "vitest/config";
import { PARALLEL_TEST_FILES } from "./vitest.parallel.ts";

const parallel = PARALLEL_TEST_FILES.map((name) => `test/${name}.test.ts`);

export default defineConfig({
  test: {
    // One temp directory per run, removed at the end (scripts/vitest-tmpdir.ts); the root's
    // globalSetup runs once for both projects.
    globalSetup: ["../../scripts/vitest-tmpdir.ts"],
    testTimeout: 180_000,
    hookTimeout: 180_000,
    // Vitest runs the two projects one after the other: "parallel" first, then "serial" (#814).
    projects: [
      {
        extends: true,
        test: {
          name: "parallel",
          // Files that share nothing with another file (vitest.parallel.ts says what that means).
          include: parallel,
          maxWorkers: 2,
        },
      },
      {
        extends: true,
        test: {
          name: "serial",
          // Everything else, a new file included. These share the starter's node_modules
          // (Vite/Astro caches), servers, env and harnesses: one file at a time.
          include: ["test/**/*.test.ts"],
          exclude: [...configDefaults.exclude, ...parallel],
          fileParallelism: false,
        },
      },
    ],
  },
});

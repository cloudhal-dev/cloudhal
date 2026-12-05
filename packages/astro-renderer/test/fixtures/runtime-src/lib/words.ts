/**
 * A helper the fixture `hello.ts` imports, so the build bundles more than one file. It sits in a
 * subdirectory: only the top-level files of a sources directory are modules.
 */
export const greeting = (name: string): string => `hello, ${name}`;

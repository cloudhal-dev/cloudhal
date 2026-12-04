/* eslint-disable */
/* biome-ignore-all lint: generated */
/**
 * GENERATED FILE — DO NOT EDIT.
 * Source: packages/core-contracts/schemas/*.schema.json  (run `pnpm gen`)
 */

/**
 * Which released starter a site project was copied from (RFC-0049). Zones come from the CLI's starter index for that release.
 */
export interface OwnershipManifest {
  schemaVersion: 1;
  starter: {
    name: string;
    /**
     * The @cloudhal/cli version that copied it. Same pattern as release-manifest's CloudhalVersion (a cross-file $ref there is not allowed).
     */
    version: string;
    /**
     * True when copied from a source checkout: the version may not be released.
     */
    source?: boolean;
  };
}

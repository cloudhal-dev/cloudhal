import type { Migration } from "../src/migrate.ts";

/**
 * Studio passkeys (RFC-0060 §1, ADR-0061, #794). The `passkey` table is
 * `@better-auth/passkey` 1.7.30's, generated with
 * `getMigrations(auth.options).compileMigrations()` as `0002_auth` was. Three things differ from
 * the generated SQL:
 * - `credentialID` has a **unique** index, not the plugin's plain one, so the relying party never
 *   holds a credential ID twice (WebAuthn §7.1 step 22).
 * - `lastUsedAt` and `rpId` are Cloudhal's own columns, nullable, written with the `SqlDriver`
 *   and never through Better Auth's adapter: the last sign-in, and the RP ID the passkey was
 *   made for (§6).
 * - Deleting a user cascades to their passkeys; removing a member deletes them in the removal's
 *   batch (invariant 7).
 */
export const migration0051Passkeys: Migration = {
  name: "0051_passkeys",
  sql: `
create table "passkey" ("id" text not null primary key, "name" text, "publicKey" text not null, "userId" text not null references "user" ("id") on delete cascade, "credentialID" text not null, "counter" integer not null, "deviceType" text not null, "backedUp" integer not null, "transports" text, "createdAt" date, "aaguid" text, "lastUsedAt" text, "rpId" text);
create index "passkey_userId_idx" on "passkey" ("userId");
create unique index "passkey_credentialID_idx" on "passkey" ("credentialID");
`,
};

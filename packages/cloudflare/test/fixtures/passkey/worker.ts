/**
 * Test-only Worker for RFC-0060 phase 0 (#793): Better Auth with the passkey plugin over the D1
 * binding, built per request as the admin Worker builds its auth, with the prelude first as every
 * generated entry has it (ADR-0012). The RP ID and origin come from configuration, the pinned
 * `STUDIO_ORIGIN` (RFC-0060 §6): here, as behind any proxy, the request URL says `http:` while the
 * browser's origin is `https:`, so the request's own origin would refuse every ceremony.
 * `POST /setup` writes the auth tables: Cloudhal's migrations, then the plugin's table as
 * `getMigrations` compiles it (F14).
 */
import "../../../src/workerd-prelude.ts";
import { passkey } from "@better-auth/passkey";
import { migrate, migrations } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { betterAuth } from "better-auth";
import { getMigrations } from "better-auth/db/migration";

interface Env {
  DB: D1Database;
  STUDIO_ORIGIN: string;
}

const SECRET = "passkey-gate-secret-0123456789abcdef0123456789";

function auth(env: Env, origin: string) {
  return betterAuth({
    database: env.DB,
    baseURL: origin,
    // The harness's local server rewrites the request, its \`Origin\` header included, to \`http:\`.
    // Better Auth's CSRF check reads that header; the passkey ceremony checks the origin the
    // browser signed into \`clientDataJSON\`, which stays \`https:\`.
    trustedOrigins: [origin.replace(/^https:/, "http:")],
    secret: SECRET,
    emailAndPassword: { enabled: true },
    plugins: [
      passkey({
        rpID: new URL(origin).hostname,
        origin,
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
      }),
    ],
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const a = auth(env, env.STUDIO_ORIGIN);
    if (url.pathname === "/setup" && request.method === "POST") {
      const sql = new D1Driver(env.DB);
      await migrate(sql, migrations);
      const ddl = await (await getMigrations(a.options)).compileMigrations();
      for (const statement of ddl.split(";").map((s) => s.trim()))
        if (statement) await sql.exec(statement);
      return Response.json({ passkeyTable: ddl.includes('create table "passkey"') });
    }
    if (url.pathname.startsWith("/api/auth/")) return a.handler(request);
    return new Response("not found", { status: 404 });
  },
};

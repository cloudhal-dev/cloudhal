/**
 * RFC-0060 P7 (#947): before `cloudhal deploy` ships, warns when members who have no password could
 * not sign in afterwards, because passkeys belong to one Studio host and this deploy changes it (a
 * custom domain added, changed or removed), or because it takes the mail sender the Owner's way
 * back rests on. It never stops the deploy, and asks the deployment that is still running.
 */
import {
  askPasswordless,
  type OperatorTarget,
  passwordlessWarnings,
} from "../../selfhost/passwordless.ts";
import type { DeployContext } from "./context.ts";

/**
 * The host passkeys belong to after this deploy, when the deploy decides it: the custom Studio
 * domain (`CLOUDHAL_STUDIO_ORIGIN`), or the `workers.dev` host when that domain was taken out of
 * `cloudhal.json`. Otherwise `undefined`: the host stays the one the deployment has, which may be
 * a `CLOUDHAL_BASE_URL` the operator set.
 */
export function nextStudioHost(
  domain: string | undefined,
  previous: { readonly adminUrl: string; readonly studioDomain?: string | undefined },
): string | undefined {
  if (domain) return domain.toLowerCase();
  return previous.studioDomain ? new URL(previous.adminUrl).hostname : undefined;
}

export async function passwordlessGuard(
  ctx: Pick<DeployContext, "cfg" | "log" | "options" | "previous">,
  target: Omit<OperatorTarget, "fetch">,
): Promise<void> {
  const { cfg, log } = ctx;
  const rpId = nextStudioHost(cfg.domains?.studio, {
    adminUrl: target.adminUrl,
    studioDomain: ctx.previous?.studioDomain,
  });
  try {
    const answer = await askPasswordless(
      { ...target, fetch: ctx.options.fetch ?? fetch },
      { mail: Boolean(cfg.mail), ...(rpId ? { rpId } : {}) },
    );
    if (!answer || answer.accounts === 0) return;
    // Off here is off after the deploy too: `CLOUDHAL_PASSKEYS` is the operator's own setting.
    const off = answer.rpId === null;
    const why = off
      ? "while passkeys are off (CLOUDHAL_PASSKEYS)"
      : `after this deploy: their passkeys belong to another host than ${rpId ?? answer.rpId}`;
    const found = off ? { ...answer, lockedOut: answer.accounts } : answer;
    for (const line of passwordlessWarnings(found, why)) log(line);
  } catch (e) {
    log(
      `could not ask the deployment about members without a password (${e instanceof Error ? e.message : String(e)}); if this deploy changes Studio's host, send them reset links first`,
    );
  }
}

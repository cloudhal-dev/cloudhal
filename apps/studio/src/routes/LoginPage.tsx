import { AuthLayout, Banner, Button, Input, Link, Tabs, Text } from "@cloudhal/ui";
import { Key, SquaresFour } from "@phosphor-icons/react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { type FormEvent, useEffect, useState } from "react";
import { ErrorBanner } from "../components/ErrorBanner.tsx";
import { LanguageSwitch } from "../components/LanguageSwitch.tsx";
import { LastUsedBadge, PasskeySignInButton } from "../components/PasskeySignInButton.tsx";
import { PasswordField } from "../components/PasswordField.tsx";
import {
  RememberAccountCheckbox,
  RememberedAccountChooser,
} from "../components/RememberedAccounts.tsx";
import { usePasskeySignIn } from "../components/usePasskeySignIn.ts";
import { useRememberedLogin } from "../components/useRememberedLogin.ts";
import { type TFunction, useT } from "../i18n/index.tsx";
import { authClient } from "../lib/auth.ts";
import { safeRedirect } from "../lib/login-redirect.ts";

const SETUP_KEY = "cloudhal.setupToken";
/** Better Auth's answer to a wrong password, an unknown address and an account without a password. */
const WRONG_PASSWORD = "INVALID_EMAIL_OR_PASSWORD";

/**
 * One `name=value` of a fragment, percent-decoded but not form-decoded: an operator's own token
 * (`CLOUDHAL_SETUP_TOKEN`) may hold a `+`, which `URLSearchParams` would read as a space (#165).
 */
function fragmentValue(hash: string, name: string): string | undefined {
  for (const part of hash.replace(/^#/, "").split("&")) {
    const eq = part.indexOf("=");
    if (eq === -1 || part.slice(0, eq) !== name) continue;
    try {
      return decodeURIComponent(part.slice(eq + 1));
    } catch {
      return part.slice(eq + 1);
    }
  }
  return undefined;
}

/**
 * A fresh deployment's owner arrives with `/login#setup=<token>` (printed by `cloudhal deploy` and
 * `cloudhal studio`): in the fragment, the token never reaches a server, its logs or a referrer. `?setup=` (links
 * printed by earlier versions) works too. The token is moved out of the URL at once (screenshots,
 * history) and kept for this tab only; the server requires it for the first account.
 */
export function takeSetupToken(): string | undefined {
  try {
    const url = new URL(window.location.href);
    const fromHash = fragmentValue(url.hash, "setup");
    const fromQuery = url.searchParams.get("setup");
    const fromUrl = fromHash || fromQuery;
    if (fromUrl) {
      sessionStorage.setItem(SETUP_KEY, fromUrl);
      url.searchParams.delete("setup");
      window.history.replaceState(
        null,
        "",
        `${url.pathname}${url.search}${fromHash ? "" : url.hash}`,
      );
      return fromUrl;
    }
    return sessionStorage.getItem(SETUP_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * RFC-0044 §4: an MCP client's authorization request sends a signed-out member here with the
 * provider's signed request as the query string (`client_id`, …, `sig`). Signing in posts it
 * along (`oauth_query`), and the provider answers where to go next: the consent screen.
 */
export function oauthRequest(): string | undefined {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.has("sig") && params.has("client_id")
      ? window.location.search.slice(1)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * After a sign-in, by password or passkey: on to the OAuth consent screen (`next`, the provider's
 * answer), where the member was going when `requireSession` sent them here (#388; same-origin
 * paths only), or the sites.
 */
function useProceed(authorization: string | undefined) {
  const navigate = useNavigate();
  const back = safeRedirect((useSearch({ strict: false }) as { redirect?: unknown }).redirect);
  return async (next: unknown) => {
    try {
      sessionStorage.removeItem(SETUP_KEY);
    } catch {
      // storage unavailable
    }
    if (authorization && typeof next === "string") {
      window.location.assign(next);
      return;
    }
    if (back) await navigate({ href: back });
    else await navigate({ to: "/sites" });
  };
}

export function LoginPage() {
  const t = useT("passkeys");
  const [setupToken] = useState(takeSetupToken);
  const [authorization] = useState(oauthRequest);
  const proceed = useProceed(authorization);
  const [mode, setMode] = useState<"signin" | "signup">(setupToken ? "signup" : "signin");
  useEffect(() => {
    if (setupToken) setMode("signup");
  }, [setupToken]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  // #388 step 3: accounts remembered on this device are listed first, in sign-in mode only.
  const saved = useRememberedLogin({
    signingIn: mode === "signin",
    email,
    onChosen: (chosen) => {
      setEmail(chosen);
      setPassword("");
      setError(undefined);
    },
  });

  // RFC-0060 §5 and §7: autofill while the sign-in fields are shown, the button, "Last used".
  const passkey = usePasskeySignIn({
    autofill: mode === "signin" && !saved.showChooser,
    oauthQuery: authorization,
    onSignedIn: (signedIn) => proceed(signedIn.url),
  });

  async function submit(e: FormEvent) {
    e.preventDefault();
    passkey.pause();
    setBusy(true);
    setError(undefined);
    const result =
      mode === "signup"
        ? await authClient.signUp.email(
            { name, email, password },
            setupToken ? { headers: { "x-cloudhal-setup-token": setupToken } } : undefined,
          )
        : await authClient.signIn.email({
            email,
            password,
            ...(authorization ? { oauth_query: authorization } : {}),
          } as { email: string; password: string });
    setBusy(false);
    if (result.error) {
      setError(failureText(t, result.error, passkey.offered));
      passkey.resume();
      return;
    }
    if (mode === "signin") saved.keep(result.data, email);
    await proceed((result.data as { url?: unknown } | null)?.url);
  }

  return (
    <AuthLayout
      brand={<SquaresFour size={20} weight="fill" />}
      product={t("app.name")}
      title={mode === "signup" ? t("auth.signUpTitle") : t("auth.signInTitle")}
      description={
        mode === "signup"
          ? t("auth.signUpDescription")
          : saved.showChooser
            ? t("auth.chooseAccount")
            : t("app.tagline")
      }
      footer={<LoginFooter />}
    >
      <form onSubmit={submit} className="grid gap-4" data-testid="login-form">
        {setupToken && mode === "signup" && <SetupBanner />}
        <Tabs
          tabs={[
            { value: "signin", label: t("auth.signIn") },
            { value: "signup", label: t("auth.createAccount") },
          ]}
          value={mode}
          onValueChange={(v) => {
            setMode(v as "signin" | "signup");
            setError(undefined);
          }}
          variant="segmented"
          className="w-full"
        />
        {saved.showChooser ? (
          <RememberedAccountChooser
            accounts={saved.accounts}
            onChoose={saved.choose}
            onForget={saved.forget}
            onOther={saved.useAnother}
          />
        ) : (
          <>
            {mode === "signup" && (
              <Input
                label={t("auth.name")}
                name="name"
                value={name}
                onValueChange={setName}
                required
                autoComplete="name"
                className="w-full"
              />
            )}
            <Input
              label={t("auth.email")}
              name="email"
              type="email"
              value={email}
              onValueChange={setEmail}
              required
              // Password managers pair the account with the password by `username` (#388);
              // `webauthn` lists passkeys in the same suggestions (RFC-0060 §5).
              autoComplete={
                mode === "signup" ? "email" : passkey.offered ? "username webauthn" : "username"
              }
              className="w-full"
            />
            <PasswordField
              inputRef={saved.passwordRef}
              label={t("auth.password")}
              value={password}
              onValueChange={setPassword}
              description={mode === "signup" ? t("auth.passwordHint") : undefined}
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
            />
            {mode === "signin" && (
              <SignInExtras
                remembered={saved.remembered}
                remember={saved.remember}
                onRememberChange={saved.setRemember}
              />
            )}
            <ErrorBanner error={error && new Error(error)} />
            <Button type="submit" variant="primary" loading={busy} className="w-full">
              {mode === "signup" ? t("auth.createAccount") : t("auth.signIn")}
              {mode === "signin" && passkey.lastUsed === "email" && <LastUsedBadge />}
            </Button>
          </>
        )}
        {mode === "signin" && passkey.offered && <PasskeySignInButton passkey={passkey} />}
      </form>
    </AuthLayout>
  );
}

/** RFC-0060 P4: one sentence for every address, whether it has a password, or an account at all. */
function failureText(
  t: TFunction<"passkeys">,
  error: { code?: string | undefined; message?: string | undefined },
  passkeysOffered: boolean,
): string {
  if (error.code !== WRONG_PASSWORD) return error.message || t("auth.failed");
  return passkeysOffered
    ? t("passkeys.signIn.wrongPassword")
    : t("passkeys.signIn.wrongPasswordOnly");
}

/** A fresh deployment's owner, arrived with the setup link. */
function SetupBanner() {
  const t = useT();
  return (
    <Banner
      variant="default"
      icon={<Key weight="fill" />}
      title={t("auth.setupTitle")}
      description={t("auth.setupDescription")}
    />
  );
}

function LoginFooter() {
  const t = useT();
  return (
    <>
      <Text variant="secondary" size="sm" as="span">
        {t("auth.footer")}
      </Text>
      <LanguageSwitch size="sm" />
    </>
  );
}

/** Under the sign-in fields: "Forgot password?" and the opt-in, unless the email is remembered already. */
function SignInExtras({
  remembered,
  remember,
  onRememberChange,
}: {
  remembered: boolean;
  remember: boolean;
  onRememberChange: (remember: boolean) => void;
}) {
  const t = useT();
  return (
    <>
      <Text size="sm" as="span">
        <Link href="/forgot-password">{t("forgotPassword.link")}</Link>
      </Text>
      {!remembered && (
        <RememberAccountCheckbox checked={remember} onCheckedChange={onRememberChange} />
      )}
    </>
  );
}

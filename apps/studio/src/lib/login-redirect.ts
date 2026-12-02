/**
 * Where sign-in goes next (#388): `requireSession` sends a signed-out member to
 * `/login?redirect=<the path they opened>`, and the login page goes back there afterwards. The
 * value comes from the URL, so anyone can craft it: only a path on Studio's own origin is kept,
 * never another site (an open redirect) or a script URL.
 */
export const MAX_REDIRECT_LENGTH = 2048;

/** Any C0 control character, DEL, or a C1 control: browsers strip or reinterpret them in URLs. */
function isControl(code: number): boolean {
  return code < 0x20 || (code >= 0x7f && code <= 0x9f);
}

/**
 * `value` when it is a same-origin path (`/sites/a?x=1#y`), else `undefined`. Rejected: anything
 * not starting with `/`, a protocol-relative start (`//`, `/\`), a scheme, a backslash or control
 * character anywhere (the URL parser drops tabs and turns `\` into `/`, so `/\t/evil` would
 * become `//evil`), and anything longer than 2 kB. One pass over the string, no patterns
 * (AGENTS.md rule 13).
 */
export function safeRedirect(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  if (value.length === 0 || value.length > MAX_REDIRECT_LENGTH) return undefined;
  if (value[0] !== "/" || value[1] === "/" || value[1] === "\\") return undefined;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code === 0x5c || isControl(code)) return undefined;
  }
  // Belt and braces: whatever the browser makes of it must stay on this origin.
  try {
    const base = "https://studio.invalid";
    if (new URL(value, base).origin !== base) return undefined;
  } catch {
    return undefined;
  }
  return value;
}

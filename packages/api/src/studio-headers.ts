/**
 * RFC-0060 §8 and RFC-0056 §5: Studio registers no WebMCP tools, so its pages send
 * `Permissions-Policy: tools=()` and an in-browser agent can call none on Studio's origin. The
 * admin Worker (`withStudioHeaders`) and `cloudhal studio` (`serveSpa`) both add it to the shell.
 */

/** Studio's `tools` directive: no origin may register WebMCP tools in Studio. */
export const STUDIO_TOOLS_POLICY = "tools=()";

/**
 * A `Permissions-Policy` value with Studio's `tools=()` added to the one already there (a host's
 * `_headers`, a proxy's): other directives stay, and a `tools` directive already present is
 * replaced, so one header is sent with Studio's answer.
 */
export function withStudioToolsPolicy(existing: string | null | undefined): string {
  const others = (existing ?? "")
    .split(",")
    .map((d) => d.trim())
    .filter((d) => d !== "" && !d.toLowerCase().startsWith("tools="));
  return [...others, STUDIO_TOOLS_POLICY].join(", ");
}

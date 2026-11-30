/** Auth-related routes and redirect rules, shared by the proxy and server actions. */

export const LOGIN_PATH = "/login";
export const DEFAULT_AUTHENTICATED_PATH = "/dashboard";

/** Routes reachable without a session. Everything else requires sign-in. */
export function isPublicPath(pathname: string): boolean {
  return pathname === LOGIN_PATH || pathname.startsWith(`${LOGIN_PATH}/`);
}

/**
 * Returns a safe in-app path to send the user to after signing in.
 * Only same-origin absolute paths are accepted, which blocks open
 * redirects such as `//evil.example` or `https://evil.example`.
 */
export function getSafeRedirectPath(value: unknown): string {
  if (typeof value !== "string") return DEFAULT_AUTHENTICATED_PATH;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    return DEFAULT_AUTHENTICATED_PATH;
  }

  const { origin } = new URL("http://localhost");
  const url = new URL(value, origin);
  if (url.origin !== origin || isPublicPath(url.pathname)) {
    return DEFAULT_AUTHENTICATED_PATH;
  }
  return `${url.pathname}${url.search}`;
}

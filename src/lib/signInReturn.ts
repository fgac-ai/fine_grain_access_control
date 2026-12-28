/**
 * Where a sign-in sends the browser afterwards. `redirect_url` comes from the
 * address bar, so only this site is accepted; anything else is the dashboard.
 * Always an absolute URL: a path alone could start with `//` and leave the site.
 */
export function signInReturnUrl(redirectUrl: string | null | undefined, origin: string): string {
  const home = `${origin}/dashboard`;
  if (!redirectUrl) return home;
  try {
    const url = new URL(redirectUrl, origin);
    if (url.origin !== origin || url.username || url.password) return home;
    if (url.pathname.startsWith('//')) return home;
    // Back to the sign-in page itself would be a loop.
    if (/^\/+sign-in(\/|$)/.test(url.pathname)) return home;
    return url.toString();
  } catch {
    return home;
  }
}

/** A page of the sign-in flow that keeps the destination. */
export function signInStep(path: '/sign-in' | '/sign-in/sso-callback', returnUrl: string, origin: string): string {
  return `${origin}${path}?redirect_url=${encodeURIComponent(returnUrl)}`;
}

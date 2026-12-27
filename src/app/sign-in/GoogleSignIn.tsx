'use client';

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ClerkFailed, useAuth, useClerk } from '@clerk/nextjs';
import { usePostHog } from 'posthog-js/react';
import { Card, buttonPrimary } from '@/components/ui';
import { withGrantedScopes } from '../dashboard/googleReconnect';
import { signInReturnUrl, signInStep } from '@/lib/signInReturn';

/** Two arrivals this close together while signed in mean the server and browser disagree. */
const BOUNCE_MS = 20_000;
const BOUNCE_KEY = 'fgac_sign_in_forwarded_at';

/**
 * FGAC's own "Continue with Google", where every signed-out visit to the
 * dashboard or an approval link lands (src/middleware.ts).
 *
 * Why not Clerk's hosted page: it asks Google for the basic scopes only, and
 * Google's answer replaces the account's token AND refresh token. A user who
 * had granted full Drive access lost it at every sign-in (production,
 * 2026-12-19, -26 and -27, each seconds after a signed-out approval link). Clerk
 * has no option for Google's `include_granted_scopes`, but in this flow the
 * Google URL passes through our hands. The prompt is the hosted page's own:
 * its consent step is what makes Google issue a refresh token, which with the
 * parameter covers everything granted before. Nothing new is ever requested.
 */
export function GoogleSignIn() {
  const clerk = useClerk();
  const { isLoaded, isSignedIn } = useAuth();
  const params = useSearchParams();
  const posthog = usePostHog();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [stuck, setStuck] = useState(false);
  const forwarded = useRef(false);
  const redirectUrl = params.get('redirect_url');
  const forApproval = /\/dashboard\/approve\b/.test(redirectUrl ?? '');

  // Already signed in: go on. If the server just sent us back here, stop
  // instead of bouncing between the two forever.
  useEffect(() => {
    if (!isLoaded || !isSignedIn || busy || forwarded.current) return;
    forwarded.current = true;
    let last = 0;
    try {
      last = Number(window.sessionStorage.getItem(BOUNCE_KEY) ?? 0);
      window.sessionStorage.setItem(BOUNCE_KEY, String(Date.now()));
    } catch { /* storage blocked: no loop guard */ }
    (async () => {
      if (Date.now() - last < BOUNCE_MS) { setStuck(true); return; }
      // Refresh the session cookie the server reads before returning.
      await clerk.session?.getToken({ skipCache: true }).catch(() => null);
      window.location.replace(signInReturnUrl(redirectUrl, window.location.origin));
    })();
  }, [isLoaded, isSignedIn, busy, clerk, redirectUrl]);

  const start = async () => {
    if (busy || !clerk.client) return;
    setBusy(true);
    setFailed(false);
    posthog?.capture('google_sign_in_started', { for_approval: forApproval });
    const { origin } = window.location;
    const returnUrl = signInReturnUrl(redirectUrl, origin);
    try {
      const signIn = await clerk.client.signIn.create({
        strategy: 'oauth_google',
        redirectUrl: signInStep('/sign-in/sso-callback', returnUrl, origin),
        actionCompleteRedirectUrl: returnUrl,
        oidcPrompt: 'consent select_account',
      });
      const google = signIn.firstFactorVerification.externalVerificationRedirectURL;
      if (!google) throw new Error('Clerk returned no Google URL');
      window.location.href = withGrantedScopes(google.toString());
    } catch (err) {
      console.error('[sign-in] could not start:', err);
      posthog?.capture('google_sign_in_failed', { stage: 'start', message: err instanceof Error ? err.message.slice(0, 200) : 'unknown' });
      setFailed(true);
      setBusy(false);
    }
  };

  const signOutAndRetry = async () => {
    // A callback keeps Clerk from navigating; a full load then starts clean.
    await clerk.signOut(() => undefined).catch(() => undefined);
    try { window.sessionStorage.removeItem(BOUNCE_KEY); } catch { /* storage blocked */ }
    window.location.reload();
  };

  // Clerk's hosted page: always there if ours cannot start. It works for
  // everyone, at the cost of re-enabling Drive access afterwards.
  const openHostedPage = () => {
    window.location.href = clerk.buildSignInUrl({ redirectUrl: signInReturnUrl(redirectUrl, window.location.origin) });
  };

  return (
    <div className="mx-auto mt-16 max-w-md px-6 pb-16">
      <Card testId="google-sign-in">
        <div className="flex flex-col gap-4 px-6 py-7">
          <div>
            <h1 className="text-xl font-bold text-foreground">Sign in to FGAC</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {forApproval
                ? 'Your agent is waiting for an approval. Sign in and you will go straight back to it.'
                : 'Use the Google account your agents work with. New here? This creates your account.'}
            </p>
          </div>
          {stuck ? (
            <>
              <p className="text-sm text-foreground">You are signed in, but this browser&apos;s session needs a fresh start.</p>
              <button type="button" className={`${buttonPrimary} px-5 py-2.5 text-sm`} onClick={signOutAndRetry}>
                Sign out and try again
              </button>
            </>
          ) : (
            <button type="button" className={`${buttonPrimary} px-5 py-2.5 text-sm`} onClick={start} disabled={!isLoaded || busy || isSignedIn} data-testid="google-sign-in-button">
              {busy ? 'Opening Google…' : isSignedIn ? 'Signing you in…' : 'Continue with Google'}
            </button>
          )}
          {failed && (
            <p className="text-sm text-destructive" role="alert">
              Google sign-in could not start. Try again, or use the other sign-in page below.
            </p>
          )}
          <ClerkFailed>
            <p className="text-sm text-destructive" role="alert">Sign-in did not load. Check your connection or content blocker, then reload this page.</p>
          </ClerkFailed>
          {isLoaded && !isSignedIn && (
            <button type="button" onClick={openHostedPage} className="self-start text-xs text-subtle underline hover:text-foreground">
              Trouble signing in? Use the other sign-in page
            </button>
          )}
        </div>
      </Card>
    </div>
  );
}

'use client';

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ClerkFailed, useAuth, useClerk } from '@clerk/nextjs';
import { usePostHog } from 'posthog-js/react';
import { signInReturnUrl, signInStep } from '@/lib/signInReturn';

/**
 * Finishes the Google sign-in; a Google account FGAC has not seen becomes a new
 * sign-up here. Calls Clerk directly because <AuthenticateWithRedirectCallback>
 * drops errors, which would leave "Signing you in…" on screen for good.
 */
export function SsoCallback() {
  const clerk = useClerk();
  const { isLoaded } = useAuth();
  const redirectUrl = useSearchParams().get('redirect_url');
  const posthog = usePostHog();
  const started = useRef(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!isLoaded || started.current) return;
    started.current = true;
    const { origin } = window.location;
    const returnUrl = signInReturnUrl(redirectUrl, origin);
    const signIn = signInStep('/sign-in', returnUrl, origin);
    clerk.handleRedirectCallback({
      signInUrl: signIn,
      signUpUrl: signIn,
      signInForceRedirectUrl: returnUrl,
      signUpForceRedirectUrl: returnUrl,
    }).catch((err: unknown) => {
      console.error('[sign-in] callback failed:', err);
      posthog?.capture('google_sign_in_failed', { stage: 'callback', message: err instanceof Error ? err.message.slice(0, 200) : 'unknown' });
      setFailed(true);
    });
  }, [isLoaded, clerk, redirectUrl, posthog]);

  const retry = () => {
    const { origin } = window.location;
    window.location.href = signInStep('/sign-in', signInReturnUrl(redirectUrl, origin), origin);
  };
  const problem = (
    <>
      <p role="alert" className="text-destructive">Sign-in did not finish.</p>
      <button type="button" onClick={retry} className="mt-3 underline hover:text-foreground">Try again</button>
    </>
  );
  return (
    <div className="mx-auto mt-16 max-w-md px-6 pb-16 text-center text-sm text-muted-foreground">
      {failed ? problem : 'Signing you in…'}
      <ClerkFailed>{problem}</ClerkFailed>
      {/* Clerk's bot check for new accounts renders here when it needs to. */}
      <div id="clerk-captcha" className="mt-6 flex justify-center" />
    </div>
  );
}

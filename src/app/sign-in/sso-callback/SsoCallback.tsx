'use client';

import { useSyncExternalStore } from 'react';
import { useSearchParams } from 'next/navigation';
import { AuthenticateWithRedirectCallback } from '@clerk/nextjs';
import { signInReturnUrl, signInStep } from '@/lib/signInReturn';

const noChange = () => () => {};

/** Finishes the Google sign-in. A Google account FGAC has not seen becomes a new sign-up here. */
export function SsoCallback() {
  const redirectUrl = useSearchParams().get('redirect_url');
  const origin = useSyncExternalStore(noChange, () => window.location.origin, () => null);
  const returnUrl = origin ? signInReturnUrl(redirectUrl, origin) : null;
  return (
    <div className="mx-auto mt-16 max-w-md px-6 pb-16 text-center text-sm text-muted-foreground">
      Signing you in…
      {origin && returnUrl && (
        <AuthenticateWithRedirectCallback
          signInUrl={signInStep('/sign-in', returnUrl, origin)}
          signUpUrl={signInStep('/sign-in', returnUrl, origin)}
          signInForceRedirectUrl={returnUrl}
          signUpForceRedirectUrl={returnUrl}
        />
      )}
      {/* Clerk's bot check for new accounts renders here when it needs to. */}
      <div id="clerk-captcha" className="mt-6 flex justify-center" />
    </div>
  );
}

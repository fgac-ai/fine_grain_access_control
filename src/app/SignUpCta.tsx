'use client'

import Link from 'next/link'
import posthog from 'posthog-js'

/**
 * Sign-up link with funnel instrumentation: clicking any sign-up CTA captures
 * `sign_up_started`; the Clerk `user.created` webhook captures
 * `sign_up_completed`. It opens FGAC's own sign-in page, not Clerk's modal:
 * returning users click this too, and the modal's Google request drops the
 * full Drive permission they granted (src/app/sign-in/GoogleSignIn.tsx).
 */
export function SignUpCta({
  location,
  className,
  children,
}: {
  location: 'nav' | 'hero' | 'bottom_cta' | 'pricing_free' | 'pricing_pro'
  className: string
  children: React.ReactNode
}) {
  return (
    <Link
      href="/sign-in"
      prefetch={false}
      className={`inline-block text-center ${className}`}
      onClick={() => posthog.capture('sign_up_started', { cta_location: location })}
    >
      {children}
    </Link>
  )
}

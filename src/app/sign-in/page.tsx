import type { Metadata } from 'next';
import { Suspense } from 'react';
import { GoogleSignIn } from './GoogleSignIn';

export const metadata: Metadata = { title: 'Sign in | FGAC.ai', robots: { index: false } };

export default function SignInPage() {
  return <Suspense fallback={null}><GoogleSignIn /></Suspense>;
}

import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SsoCallback } from './SsoCallback';

export const metadata: Metadata = { title: 'Signing in | FGAC.ai', robots: { index: false } };

export default function SsoCallbackPage() {
  return <Suspense fallback={null}><SsoCallback /></Suspense>;
}

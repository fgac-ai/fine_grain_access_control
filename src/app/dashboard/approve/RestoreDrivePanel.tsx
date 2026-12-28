'use client';

import { useState } from 'react';
import { useUser } from '@clerk/nextjs';
import { usePostHog } from 'posthog-js/react';
import { buttonPrimary } from '@/components/ui';
import { startGoogleReconnect, DRIVE_FULL_SCOPE, GMAIL_MODIFY_SCOPE, type ClerkUserLike } from '../googleReconnect';

/**
 * Shown instead of the Picker when the user has folder-based Drive access but
 * Google's token lost it. One Google pass restores it and returns to this same
 * approval, which is then a plain Approve.
 */
export function RestoreDrivePanel({ short, returned, alreadyApproved = false, onPickInstead }: {
  short: string;
  /** Back from Google and the permission is still missing. */
  returned: boolean;
  alreadyApproved?: boolean;
  /** Omitted when picking the file would not help: the agent's profile needs full Drive access. */
  onPickInstead?: () => void;
}) {
  const { user, isLoaded } = useUser();
  const posthog = usePostHog();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const start = async () => {
    if (!user || busy) return;
    setBusy(true);
    setFailed(false);
    posthog?.capture('drive_scope_enable_started', { reenable: true, source: 'approve' });
    try {
      const back = new URL(window.location.href);
      back.searchParams.set('drive_scope', '1');
      back.searchParams.delete('notice');
      window.location.href = await startGoogleReconnect(
        user as unknown as ClerkUserLike, back.toString(), [GMAIL_MODIFY_SCOPE, DRIVE_FULL_SCOPE], 'consent',
      );
    } catch (err) {
      console.error('[approve] could not restore Drive access:', err);
      posthog?.capture('picker_flow_error', { stage: 'drive_scope_approve', message: err instanceof Error ? err.message : String(err) });
      setFailed(true);
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4" data-testid="approve-restore-drive">
      <div className="rounded-md border border-warning-foreground/30 bg-warning px-4 py-3 text-sm text-warning-foreground">
        {returned
          ? 'Google came back without the Drive permission. Try again, and tick the Google Drive box if Google shows one.'
          : alreadyApproved
          ? `Google dropped the Drive permission you gave FGAC, so the agent cannot open this ${short}. Restore it and the agent can try again. Your folder settings are kept.`
          : `Google dropped the Drive permission you gave FGAC. Restore it and you will come straight back here to approve this ${short}. Your folder settings are kept.`}
      </div>
      <button type="button" className={`${buttonPrimary} px-5 py-2.5 text-sm`} onClick={start} disabled={!isLoaded || busy}>
        {busy ? 'Opening Google…' : 'Restore Drive access'}
      </button>
      {failed && <p className="text-sm text-destructive" role="alert">Google could not be opened. Try again in a moment.</p>}
      {onPickInstead && (
        <button type="button" onClick={onPickInstead} className="self-start text-xs text-subtle underline hover:text-foreground">
          Pick only this {short} instead
        </button>
      )}
    </div>
  );
}

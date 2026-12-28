"use client";

import { useEffect, useState } from "react";
import { hasFullDriveAccess } from "../actions";
import { RestoreDrivePanel } from "./RestoreDrivePanel";

const ATTEMPTS = 5;
const RETRY_MS = 1_500;

/**
 * Stands in front of an approval while the agent's profile needs full Drive
 * access and Google's token lost it. The agent is refused on every file then,
 * including files Google still shares one by one, so neither Approve nor
 * "Approved" may show until the permission is back.
 */
export function DriveAccessGate({ short, returned, alreadyApproved = false, children }: {
  short: string;
  /** Back from the restore. Clerk can still serve the old token for a moment, so ask again before giving up. */
  returned: boolean;
  alreadyApproved?: boolean;
  children: React.ReactNode;
}) {
  const [state, setState] = useState<"checking" | "blocked" | "open">(returned ? "checking" : "blocked");

  useEffect(() => {
    if (!returned) return;
    let cancelled = false;
    (async () => {
      for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
        const ok = await hasFullDriveAccess().catch(() => false);
        if (cancelled) return;
        if (ok) return setState("open");
        if (attempt < ATTEMPTS) await new Promise(r => setTimeout(r, RETRY_MS));
        if (cancelled) return;
      }
      setState("blocked");
    })();
    return () => { cancelled = true; };
  }, [returned]);

  if (state === "open") return <>{children}</>;
  if (state === "checking") {
    return <p className="text-sm text-muted-foreground" role="status" data-testid="approve-drive-checking">Checking your Google Drive access…</p>;
  }
  return (
    <>
      {alreadyApproved && <h1 className="mb-4 text-xl font-bold text-foreground">Already approved, but Drive access is missing</h1>}
      <RestoreDrivePanel short={short} returned={returned} alreadyApproved={alreadyApproved} />
    </>
  );
}

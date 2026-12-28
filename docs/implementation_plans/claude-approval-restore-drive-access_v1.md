# Approval page: no "Approved" while Drive access is lost (v1)

## Problem

Known gap from the 2026-12-27 release. A profile that uses folder-based Drive settings is
refused on every Drive call while Google's token lacks the full `drive` permission. The
approve page offered **Restore Drive access** only when Google could not open the file, so a
file `drive.file` still covers got a plain Approve and "Approved", and the agent's retry was
refused. The "✓ Already approved" card had the same fault.

## Change

- `driveTreeConfigured` moves from the MCP route to `src/lib/driveTreeUse.ts`. The agent
  refusal and the approve page now ask the same per-profile question.
- `DriveAccessGate` stands in front of both the approval form and the "Already approved"
  card when that profile needs the permission and it is missing. After Google it asks again
  for a few seconds, because Clerk can serve the old token briefly.
- `approveMagicLink` checks again on submit and writes nothing when the permission is
  missing.
- "Pick only this file instead" is hidden there, because a pick would not help the agent.

Unchanged: a profile with no Drive settings still approves per file, and a user without the
Drive tree flag sees no difference. No schema change.

## Tests

`scripts/test-drive-scope-gating.ts`; QA capability 18 A19 (regression) and A20 (new).

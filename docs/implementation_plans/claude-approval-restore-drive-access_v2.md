# Approval page: no "Approved" while Drive access is lost (v2)

Design as in v1. This revision records the local QA of 2026-12-28: 0 fails.

- A20: Restore shows for a still-shared file and for an already-active grant; a submit
  after the permission dropped writes nothing; Restore returns to the same link (375x812)
  and the agent's retry works; a profile without Drive settings keeps the plain Approve.
- A19 regression: passes.
- Not run locally: the MCP retry on a profile without Drive settings (checked through the
  REST proxy instead), and a user without the Drive tree flag. Both go to the preview.

## Found, not part of this change

- A file the user blocked can show "Already approved" when it also has a per-file write
  rule: `approvalGrantState.ts` counts a Block as active. Already on main.
- Restore does nothing in a tab whose browser session was signed out from another tab,
  until the page is reloaded.

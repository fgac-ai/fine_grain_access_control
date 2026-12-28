# Keep the full Drive permission through sign-in (v1)

## Problem
Approving from a phone kept opening the Google Picker for files the user already
covers with folder-based Drive access.

## Cause
1. The phone is signed out, so an approval link goes to Clerk's hosted sign-in page.
2. That page asks Google for the basic scopes only. Google's answer replaces both the
   token and the refresh token, so FGAC no longer holds the full Drive permission.
   Measured on the dev instance on 2026-10-03/04 (`claude_wizardly-shamir-8304cf_v1.md`).
3. The approve page then asks Google for the file, is refused, and reads that as "never
   picked".

Production events show this order within about 30 seconds on 2026-12-26: signed-out
link, Picker, `drive_scope_lost`. On 12-27 a signed-out link was again followed by the
Picker. The tokens at those moments were not read, so the match with the measured cause
is by sequence.

## Change
- FGAC's own `/sign-in` page. It uses Clerk's documented custom flow and adds Google's
  `include_granted_scopes=true`, with the same prompt as the hosted page, so token and
  refresh token keep everything granted before. It requests nothing new.
- Signed-out dashboard and approval visits, the partner consent page and the sign-up
  buttons all use it. Clerk's hosted page stays as a fallback link.
- `redirect_url` is accepted only for this site.
- Approve page: a Drive tree user whose token lacks the permission gets **Restore Drive
  access**, which returns to the same approval, instead of the Picker.
- Approving write access raises the user's own Read setting on that same file in the
  Drive card, once Google confirms the file; otherwise that setting would outrank the
  approval and nothing would change. A Block is never lifted, and folder settings are
  never touched.

## Known limit
Connecting an agent (MCP OAuth) signs in on Clerk's own host, which this code cannot
change. If that drops the permission, the approve page and dashboard offer the restore.

## Validation
Capability 18 A18 and A19; `test-sign-in-return.ts`, `test-drive-scope-gating.ts`.

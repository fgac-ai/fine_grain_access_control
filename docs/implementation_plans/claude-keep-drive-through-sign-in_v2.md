# Keep the full Drive permission through sign-in (v2)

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

## Validation (local build, 2026-12-27)
- Signed-out approval link at phone size: FGAC sign-in, same approval, plain Approve, no
  Picker, agent's write read back. Full Drive kept from the home button and `/dashboard` too.
- After Google's token refreshed on the last `/sign-in` session: see the probe reading in
  the review; the token and the Clerk record both still listed `drive`.
- Clerk's hosted page dropped `drive` as expected; the approve page offered the restore,
  returned to the same approval, and the agent's write worked.
- Read raised to Write; Block refused and kept; a folder's setting unchanged; a user who
  never granted full Drive gained nothing; hostile return addresses ended on the dashboard.
- Combined with the other three pending branches: type check and `mcp:lint` pass. The only
  conflict is the test list in `package.json`.
- Not tested: a real phone, a brand-new user's sign-up, users without the Drive beta,
  Clerk's production instance, a preview deployment.

## Known and left alone
- The approval success page shows the file id instead of its name.
- A brief lookup failure makes the Drive card say the permission is missing.
- `scripts/qa-mcp-token.ts start` fails: Clerk now refuses its redirect address.

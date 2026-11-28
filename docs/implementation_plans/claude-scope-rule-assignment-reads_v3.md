# Scope `key_rule_assignments` reads to the owner — v3 (QA complete, 0 fails)

Branch: `claude/scope-rule-assignment-reads` · PR #211 · 2026-11-28
Supersedes v2. Problem, cause, change and after-deploy measurement are unchanged (v1);
the nine call sites are listed in v2.

## Up to date with main

`origin/main` is still `653091e` (the #210 merge); the branch is 0 behind. No merge needed.

## Preview

| round | preview | commit | scope |
| --- | --- | --- | --- |
| 1 | fine-grain-access-control-6xlp7oq5g-… | dcfd3ba | caps 01, 02, 07, 09, 19, 21, 23 + X1–X4, USER_A (Drive-tree engine) |
| 2 | fine-grain-access-control-oggstb6zv-kenyesh-gmailcoms-projects.vercel.app | 42f9ec2 (empty `[preview]`) | legacy-engine sites L1/L2/L3/R1 on USER_B; 01/19/21 A6 |
| 2b (retest 1 of 3) | same | same | audit gaps: L2 reachability, 01/A6 delivered copy, 19/21 A6 event fields |

Why a redeploy: the round-1 preview's `preview/` Neon branch had been pruned (idle >6h,
age >24h), so the dashboard returned 500 ("password authentication failed for user
'neondb_owner'"). Neon listed only `main`. The empty `[preview]` commit gave a fresh
branch, which is a fresh copy of production, so fixtures were rebuilt through the UI.

USER_B re-auth: Ken completed the U-M Okta sign-in in the built-in browser. After that,
Google sign-in on the preview needed no password. USER_B's revoked Google grant was
repaired through the consent flow (pre-approved). All flows used the built-in browser;
Path B was not needed.

## Round 2 / 2b — legacy engine (USER_B), 0 fails

The legacy engine is confirmed by the dashboard payload `driveTree.flagOn=false`. Only the
per-file "Expose" controls exist, and the denial wording is the legacy form.

Keys: the default profile, plus a throwaway second profile (P2 in round 2, P3 in 2b).
Fixtures: one USER_B sheet, doc and presentation.

| site | S1 rule on other profile only | S2 global | S3 rule on default | S4 back to other only | blocks |
| --- | --- | --- | --- | --- | --- |
| L1 MCP `checkFilePermission` legacy (read + write tools) | default denied | allowed | allowed | denied | on P2 only → "not exposed"; on default or global → "explicitly blocked" |
| L2 REST `driveFileDenial` (`drive/v3/files/{id}` metadata + `/comments`) | default 403, other 200 | 200 / 200 | default 200, other 403 | default 403, other 200 | — |
| L3 REST typed gate (sheets / docs / slides) | default 403 | 200 | 200 | 403 | same as L1 |
| R1 rules listing GET | `assignedKeyIds`=[P2] | [] | [default] | [P2] | — |

All three file kinds behaved identically on every row. L2 ran 48 calls, all as
expected. Every L2 denial body was exactly
`Access Denied: File '<id>' is not exposed in FGAC rules for this API key.`, which is the
L2 form; L3's form names the Spreadsheet, Document or Presentation instead. The metadata
denials came from the `mime_gated` branch and the comments denials from the non-`file`
callKind branch.

Assertions:
- **01/A6:** pass. USER_A sent to USER_B, and the copy read was the one delivered to
  USER_B's INBOX (format=raw). It was multipart/alternative, with the ~490-character
  paragraph in one `<p>`; the plain part was folded by Gmail, which the assertion allows.
- **19/A6:** pass. The PostHog rows show `docs_not_exposed`, and the approval URL is the
  same on every repeat.
- **21/A6:** pass. The rows show `slides_not_exposed` and `file_service=slides`, and the
  raw calls carry `raw_api_family=presentations`.

Coverage check (scoped, caps 01, 02, 07, 09, 19, 21, 23): 79 assertions, 45 pass,
0 fail, 34 skip, 0 blocked.

## Audit

The first audit of round 2 found three gaps:
- L2 reachability was not demonstrated;
- 01/A6 read a self-send instead of the delivered copy;
- the 19/21 A6 event fields had not been checked.

All three were closed in 2b.

Two accepted limits remain:
- There is no second-profile MCP bearer, so on L1 only the default key is denied when the
  rule sits on the other profile. That is the case that catches the only regression this
  change can cause: rows under-fetched, so a scoped rule reads as global.
- There is one rule per file.

## Still open (not this PR)

- A legacy `sheet_block` loses to a Drive-tree "Read, set here" on the same file. This is
  pre-existing behaviour, decided in `driveTreeAccess.ts` (see v2).
- After deploy, measure Neon egress against the before-figure of 51.3 GB/week for the week
  of 2026-11-08 (v1).

## QA side effects

- Fixture files "QA PR211 Scope Sheet/Doc/Slides" remain in USER_B's Drive, with small
  write marks.
- Two test emails: one USER_B self-send, and one from USER_A to USER_B.
- Pending approval-request cards are left on USER_B's dashboard.
- Throwaway profiles P2 and P3 are revoked. All rules created for the tests were deleted.
- USER_B's Google grant on the dev Clerk instance was repaired.
- The built-in browser is signed in to the preview as USER_B.

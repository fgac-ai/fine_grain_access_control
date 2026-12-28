# Integration train 2026-12-27: phone approvals, Drive filter, sign-in email rule, sending rules (v1)

Branch: `integration/2026-12-27` (from `origin/main` at `3282c99`, the #211 merge).
Architecture: `docs/adr/002_integration_trains.md`.
Sidebar group: `Train 2026-12-27`.

Ken approved all four in one release on 2026-12-27. The sending-rule fix is public from
the moment it is pushed, so push, preview QA and the merge belong in one sitting. Ken gave
permission to merge to production on 2026-12-27, once local and preview QA are clean.

## What landed (each a `--no-ff` merge)

| source | branch | what | conflicts |
| --- | --- | --- | --- |
| #213 | `claude/sign-in-rule-body-overblock` (`c3d2e49`) | Sign In Alerts rule blocks alerts and login links, not every mention | none |
| no PR | `claude/send-whitelist-anchoring` (`74189f0`) | Approved-address rules match whole recipient addresses; only checked addresses are sent to | none |
| no PR | `claude/drive-filter-ruled-files` (`2fe2e42`) | Drive filter shows every item with a setting; folders load past 100 | `package.json` test list: union |
| no PR | `claude/keep-drive-through-sign-in` (`9882815`) | FGAC's own `/sign-in` keeps full Drive access; approve page can restore it | `package.json` test list: union |

Per-branch detail is in each branch's own plan in this folder.

## Registries after landing

- Migrations: `0024_sign_in_template_rule_alerts_only.sql` only.
- Assertions: Google reconnect A18, A19; draft Drive tree access A26, A27.
- `mcp:lint`: adds `test-send-whitelist`, `test-drive-setting-tree`, `test-sign-in-return`.

## Validation before the push

- `mcp:lint`, `tsc --noEmit`, `next build`: exit 0 on the train head.
- ESLint on the changed files: no findings.
- 0024 with its final text, on a fresh Neon copy of main: all 27 stored
  `Block Sign In Alerts` rows moved from `sign-in` to the new pattern. PR 213 had only
  shown this with an earlier wording.

## Preview QA scope

| # | check | who |
| --- | --- | --- |
| 1 | Approve a file from a real phone while signed out | waived by Ken 2026-12-28, not tested |
| 2 | Sign up with a brand-new account through `/sign-in` | waived by Ken 2026-12-28, not tested |
| 3 | Send whitelist A1-A6, a look-alike, a two-person list (one approved, one not) | runner |
| 4 | Read blacklist: a real sign-in alert blocked, a newsletter readable | runner |
| 5 | Drive tree access A26, A27 on a folder past 100 items | runner |
| 6 | Google reconnect A18, A19 at phone size; setup sign-in; pricing A28 sign-up button | runner |

## After the deploy

- Drive permission lost right after sign-in: two in the 21 days before this release.
- `docs/monitoring.md` §7.36 for Sign In Alerts blocks.
- Reply to the person who reported the sending-rule flaw.

## Local QA of the combined build (2026-12-28): 0 fails

Send whitelist A1-A6, read blacklist A3 and A4, Drive tree A26 and A27, Google reconnect
A18 and A19 at 375x812, and the sign-up links all pass. The token-refresh wait in A18 is
carried from 2026-12-27.

**Known, left for a follow-up (Ken, 2026-12-28):** with full Drive access lost, a file that
`drive.file` still covers gets a plain Approve and "Approved", then the agent's retry is
refused with the re-enable message. Restore is offered only when Google cannot open the
file. By code reading, main behaves the same; not reproduced there.

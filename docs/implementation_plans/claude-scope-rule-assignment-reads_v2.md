# Scope `key_rule_assignments` reads to the owner — v2 (preview QA)

Branch: `claude/scope-rule-assignment-reads` · PR #211 · 2026-11-25
Supersedes v1 (problem, cause, change and measurement plan unchanged — see v1).

## Correction to v1

The diff touches **nine** call sites, not eight: `loadApplicableRules`
(`src/lib/gmailRules.ts`), three in the REST proxy, three in the MCP route
(`checkFilePermission` legacy branch, `loadDriveTreeSettings`,
`get_my_permissions`), the rules listing GET and the dashboard loader.

## Preview

| round | preview | commit | runner scope |
| --- | --- | --- | --- |
| 1 | fine-grain-access-control-6xlp7oq5g-kenyesh-gmailcoms-projects.vercel.app | dcfd3ba (9885fe2 + empty `[preview]`) | caps 01, 02, 07, 09, 19, 21, 23 + X1–X4, USER_A |
| 2 | same | same | legacy-engine sites on USER_B — **blocked** |

Main had not moved since the PR was opened (no merge needed).

## Round 1 — USER_A (0 fails)

Coverage check: scoped run, 79 assertions in scope, 42 pass / 0 fail / 36 skip /
1 blocked (01/A6, USER_B re-auth). Built-in browser for all flows.

| check | result |
| --- | --- |
| X1 Gmail send whitelist: rule assigned only to another profile → default denied (MCP + REST); global → allowed; reassigned → REST 403 again | pass |
| X2 Docs/Sheets/Slides write rules over MCP and REST (temp key): other-profile-only 403 (6/6), default 200 (6/6), global 200 (6/6); `doc_block` other-profile-only → default read 200, assigned to default → 403 | pass |
| X3 `get_my_permissions` never lists other-profile-only rules; lists this-key and global correctly | pass |
| X4 dashboard: assigned-only rule shows only on its profile; unassigned rule shows "Global" | pass |

X1–X4 are recorded in runner prose only (the coverage checker rejects non-numeric ids).

## Audit — coverage gap

USER_A is in the PostHog `drive_tree` cohort, so every Sheets/Docs/Slides file
decision in round 1 went through the Drive-tree engine. Covered by round 1:
`loadApplicableRules`, `get_my_permissions`, the dashboard loader, and (indirectly)
the two Drive-tree settings loaders. **Not exercised:**

- MCP `checkFilePermission` legacy branch (`src/app/api/mcp/route.ts` ~1438)
- REST `driveFileDenial` legacy branch (`src/app/api/proxy/[...path]/route.ts` ~776)
- REST typed-service gate, legacy `else` (`route.ts` ~1319)
- rules listing GET (`src/app/api/rules/fileAccessHandlers.ts`)

The legacy sites are where a "wrongly global" result would be a security
regression. Their post-load logic is unchanged and they call the same helper that
round 1 exercised through `loadApplicableRules`, so the residual risk is low —
but it is inferred, not observed.

## Round 2 — blocked

USER_B (not in the `drive_tree` cohort) takes the legacy branches. Selecting USER_B
at Google's account chooser hands off to the university's Okta SSO, which asks for a
password/2FA — a hard stop. USER_B's stored MCP bearer still works, but its Google
grant reads `grant_revoked`, and repairing it plus creating the scoped profile and
rules all need a USER_B dashboard session. Path B was unavailable (no CDP Chrome on
:9222). Nothing ran; nothing to clean up. The built-in pane is left signed out of Clerk.

**USER ACTION REQUIRED: re-auth USER_B** (Okta sign-in in the QA browser), then
re-dispatch round 2. Alternative that avoids USER_B: temporarily remove the USER_A
address from the `drive_tree` flag in PostHog, run round 2 on USER_A, restore it.

## Pre-existing behaviour, not this PR

On one fixture a legacy `sheet_block` rule did not block because a Drive-tree
"Read, set here" on the same file took precedence. The diff does not touch
`src/lib/driveTreeAccess.ts`, where that precedence is decided, and dropping a rule's
assignment rows could only widen a block, never remove it. Worth a separate look.

## Side effects of the QA run

- USER_A's Google grant was repaired (reconnect + full Drive access re-enabled).
- Six short test messages USER_A → USER_B; one QA sheet fixture's contents overwritten.
- "QA Scope Profile" revoked (profiles cannot be deleted); all throwaway rules and
  temporary keys removed.

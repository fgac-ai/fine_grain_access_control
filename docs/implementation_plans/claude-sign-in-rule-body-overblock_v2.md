# Sign In Alerts rule: v2 after the first preview QA round

v1 holds, except for the pattern.

## What the audit of round 1 found

Capability 02 passed on the preview at `f6d0786`, but the v1 pattern let through
two things the bare `sign-in` had blocked:

- an alert phrase wrapped across a line in a plain-text body (`new\r\nsign-in`);
- a login URL whose token is not labelled (`/sign-in/<opaque id>`).

## Change

- Words are separated by `\s+` instead of a space.
- The login-link branch also matches `ticket`, a run of 20+ word characters, and
  a UUID. Hyphenated help-page slugs stay readable.
- Added "device sign-in", "one-time sign-in" and "sign-in verification".
- Seed and migration 0024 carry the same string (unit-tested).

## Known limits

- Phrases such as "turn on sign-in on your phone" and "use the sign-in link
  below" are still refused, as they were before this branch.
- Short unlabelled tokens (under 20 characters) in a login URL pass.
- Databases that already ran the v1 text of 0024 (this branch's own) keep the v1
  string on stored rows. Production never ran it.

## Validation

- `npm run mcp:lint`, type-check, lint; 0024 applied on an isolated Neon branch.
- Round 2 preview QA: recorded in the PR.

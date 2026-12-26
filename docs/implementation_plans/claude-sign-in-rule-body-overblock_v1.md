# Sign In Alerts rule: stop blocking mail that only mentions "sign-in" (v1)

## Finding

The daily review flagged a burst of template read-rule blocks as a regression of
migration 0023. It is not one: a read-only production check (2026-12-25) shows
all 27 stored rows of each template rule (26 users) hold the current pattern.

- **The burst looks mostly legitimate (inferred, mail not read).** One bulk
  sweep per day on a temporary key, with response sizes that fit metadata-only
  reads. About 10% of messages refused on the first pass, not 23%: the rest are
  retries of refused calls.
- **Over-blocking is real on full-body reads (observed).** In a mailbox we own,
  the bare `sign-in` matches a product newsletter and a card issuer's fraud
  tips. In subjects and snippets every hyphenated hit was a real alert.

## Change

- Template seed for *Block Sign In Alerts* requires alert wording, or a sign-in
  link, code or one-time login URL.
- Migration 0024 moves stored `sign-in` template rows to the same pattern.
- The other three template rules stay as they are: they guard live credentials,
  so a miss costs more than an extra refusal.

## Limits

- The burst's customer will probably see little change, because metadata-only
  matches are mostly real alerts.
- Alert wording outside the list ("Did you just sign in?") passes, as it did.

## Validation

- `scripts/test-rule-patterns.ts`: alerts, login links, five ordinary mentions,
  and the 0023 -> 0024 -> seed chain.
- Migration on an isolated Neon branch: see the PR.

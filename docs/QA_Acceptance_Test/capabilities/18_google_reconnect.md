# Capability: Google Reconnect (Grant Repair)

> A user's Google grant can break — expired verification (e.g. an abandoned
> consent attempt), revoked scopes, or a grant that never included
> `drive.file`. Every error that says "reconnect Google from the Accounts
> page" must point at a control that actually exists and works, and the repair
> must not depend on the thing it repairs (2026-08-19 incident: the picker
> died at token fetch BEFORE reaching the reconnect leg — the user's only
> symptom was a button that did nothing). Shared leg: `googleReconnect.ts`
> (reauthorize when verified; destroy-and-recreate otherwise — Clerk's
> designed recovery, safe only when completed in one pass).

## Assertions

### A1: The Accounts page has a working "Reconnect Google" button
- As a signed-in user, open `/dashboard/accounts` and click "Reconnect Google"
  on the Connected Google Account card
- **Expected**: The browser navigates to Google's OAuth consent (account
  chooser or consent screen) — never a silent no-op. After completing consent,
  the user returns to `/dashboard/accounts?reconnected=1`, sees a brief
  "Confirming Google permissions…" state, then "✓ Google reconnected —
  gmail.modify and drive.file confirmed." (success is verified against the
  token bridge, never assumed), and the scope badges show `gmail.modify` +
  `drive.file`. A `google_reconnect_started` event fires with
  `source: accounts_page`

### A2: A broken grant routes the picker into reconnect instead of dying
- With a broken/expired Google grant (token bridge `/api/auth/
  google-picker-token` returns an error), open a sheets approval link and
  click "Step 1 — Pick the sheet in Google Picker"
- **Expected**: The click navigates to Google's consent flow (the reconnect
  leg) — NOT a dead button, NOT an unexplained failure. The signed approval
  token survives the round-trip in the return URL (`autoOpenPicker=true`
  plus the original `token` param)

### A3: Every picker/reconnect failure is visible and actionable
- Force any failure in the flow (e.g. Clerk returns no verification URL, or
  the Google Picker script is blocked)
- **Expected**: An inline error renders next to the triggering button —
  "Google flow failed: …" with concrete advice and a link to the Accounts
  page — and a `picker_flow_error` analytics event fires carrying `stage`
  (one of: token_after_oauth, oauth_return_scope_missing, google_reauthorize,
  gapi_not_loaded, open_picker, trigger, accounts_reconnect) and `message`.
  No failure path may end at console.error or a bare alert() alone

### A4: Reconnect repairs agent access end-to-end
- After completing A1 or A2's consent as the QA user, retry (a) the token
  bridge, (b) a Gmail MCP tool call, (c) the sheets picker
- **Expected**: The token bridge returns `hasDriveFileScope: true`; the
  Clerk external account's verification status is `verified`; `gmail_list`
  succeeds again (no "🚫 Not available yet: FGAC's auth provider …" refusal
  and no "❌ FGAC's auth provider … instead of a Google token" failure — the
  token-failure texts from `src/lib/googleTokenFailure.ts`); the picker opens
  directly with no further OAuth detour

### A5: The OAuth return leg never loops
- Return from consent with the scope still missing (deny the drive.file
  checkbox on Google's consent screen, or close the consent tab early and
  reload the return URL)
- **Expected**: The page shows the "Google did not grant Sheets access on
  that pass" (or token failure) advice with a retry path — it must NOT
  redirect back to Google automatically (no consent loop), and nothing is
  granted

### A6: A reconnect link for a different account warns instead of auto-firing
- As USER_A (signed in to FGAC), open
  `/dashboard/accounts?reconnect=1&for=<USER_B_EMAIL>` — a reconnect link
  minted for USER_B's account
- **Expected**: The reconnect flow does NOT auto-fire (no navigation to
  Google's consent), and a warning card renders naming both accounts: the
  link is for USER_B, the session is USER_A, reconnecting here would repair
  the wrong account — sign out and sign back in as USER_B. The manual
  "Reconnect Google" button remains available. A
  `google_reconnect_wrong_account` event fires (once) carrying
  `intended_for: <USER_B_EMAIL>`, and no `google_reconnect_started` fires.
  With `for=<USER_A_EMAIL>` (or any address on USER_A's Clerk account) the
  auto-fire behaves exactly as before — no warning, no wrong-account event

### A7: Post-reconnect success is verified, not assumed
- Land on `/dashboard/accounts?reconnected=1` while the Google grant is still
  missing a scope (e.g. deny the drive.file checkbox on the consent screen
  before returning, or craft the URL directly with a scope-less grant)
- **Expected**: NO unconditional "✓ Google reconnected." — the button polls
  the token bridge (tolerating Clerk scope-propagation lag, ~4×1.5 s) and
  then renders a failure state naming the still-missing scope(s) with advice
  to reconnect and approve every checkbox. A `google_reconnect_incomplete`
  event fires with `missing_scopes`

### A8: Scope badges are independent per scope
- With an account holding gmail.modify but NOT drive.file (or vice versa),
  open `/dashboard/accounts`
- **Expected**: The granted scope shows its normal badge and the missing one
  shows its own "missing" error badge — never one combined state rendering
  both green from a single boolean. The Connected Google Account card's
  reconnect guidance still appears when either scope is missing

### A9: A Google sign-in that strips drive.file is repaired right after sign-in
- **Fixture note (2026-09-04, later the same day):** `drive.file` was added to
  the Google connection's scope list on the dev Clerk dashboard, so a plain
  sign-in no longer narrows the grant there (measured: chooser only, record
  stays wide, auto-repair does not fire — that non-firing is itself the
  expected result on a correctly configured instance). To exercise this
  assertion, arrange a Clerk record that lacks `drive.file` while Google still
  holds the grant by another route (e.g. temporarily remove the scope from the
  dev dashboard list, sign in, restore it), and record which route was used.
- As a QA user who holds `drive.file` AND has at least one Sheets or Docs rule,
  sign out of FGAC and sign back in with Google (on an instance whose sign-in
  scope set lacks `drive.file`, the sign-in rewrites Clerk's grant without it —
  confirm with the Clerk external account's `approved_scopes` or the Accounts
  page badges)
- **Expected**: Landing on the dashboard after the sign-in, the access card
  starts the reconnect on its own (no click): the browser goes to Google,
  which shows only a one-account chooser (NO consent screen — Google still
  holds the drive.file grant; the sign-in only narrowed Clerk's copy), bounces
  back to `/dashboard/accounts?reconnected=1`, and the page verifies "✓ Google
  reconnected — gmail.modify and drive.file confirmed." About an hour later
  the token still refreshes with drive.file (the no-consent pass must not
  leave a refresh-less grant — probe Clerk's token after expiry). A `google_reconnect_started` event fires with
  `source: sign_in_auto`, and a `sign_in_completed` event fired first with
  `drive_file_narrowed: true`. Gates: it fires at most ONCE per sign-in (reload
  the dashboard after abandoning the consent screen — no second redirect;
  the card with its manual button renders instead), never when Gmail is also
  missing, never when the user has no Sheets/Docs rules, and never on an
  OAuth return leg (`?reconnected=1`, `?autoOpenPicker=…`)

### A10: The access card names the scope that is missing
- With an account holding gmail.modify but NOT drive.file, open the dashboard;
  then the reverse (drive.file but not gmail.modify) if a grant can be arranged
- **Expected**: The card title/body name the missing scope — "Grant Google
  Drive file access" / "Sheets and Docs" for a drive.file gap (for a user with
  Sheets/Docs rules it also says a sign-in resets the permission), "Grant Gmail
  access" / "checkbox" for a Gmail gap — and never tells a user whose Gmail
  works that they "have not granted access to your Gmail". Only a grant
  missing both scopes gets the generic "Connect Google Account" copy

### A11: The MCP pre-flight trusts the token, not Clerk's stale scope record
- With a Clerk external account whose `approved_scopes` lack `drive.file`
  while the access token Clerk serves still carries it (tokeninfo shows
  `drive.file` — arises when Clerk refreshes with an older, wider refresh
  token), call `sheets_read_range` on an exposed sheet
- **Expected**: The call succeeds (no "connected WITHOUT the Google Drive file
  permission" denial), and the `$mcp_tool_call` event carries
  `clerk_scope_cache_stale: true`. When tokeninfo agrees the scope is missing,
  the denial fires as before, and its message names a repeat Google sign-in as
  a likely cause alongside the unchecked-checkbox case. If the token state
  cannot be arranged, record this assertion as blocked with the reason — never
  as a pass

### A12: A revoked Google grant is a 🚫 refusal with a reconnect link, and list_accounts says so first
- **Fixture (real user flow, 2026-09-09):** as a QA user, revoke FGAC's access
  from the Google side — Google Account → Security → "Third-party apps with
  account access" → FGAC → Remove access (a Google surface: `computer` clicks,
  never JS clicks; Path B if the pane cannot drive it). Do NOT touch Clerk or
  the database. Wait for the current access token to expire (≤ 1 h; Clerk
  refreshes on the next fetch and Google answers `invalid_grant` — confirm with
  the token bridge returning an error), then as the agent call `list_accounts`,
  `gmail_list`, and `sheets_get_spreadsheet` on that account
- **Expected**: `list_accounts` reports the account as `google_token:
  'unavailable'`, `google_token_failure: 'grant_revoked'`, WITH a
  `reconnect_url` bound to that account (`?reconnect=1&for=<email>`) and a
  `reconnect_by`, and `next_steps.reconnect` names the account, says every call
  on it fails until reconnected, says "do not retry", and carries the same link.
  Each tool call answers "🚫 Not available yet: Google has expired or revoked
  FGAC's access to '<email>' …" quoting Google's "Token has been expired or
  revoked", says STOP / retrying will NOT help, and ends with the one-click
  link — never the ❌ "usually temporary … Retry ONCE" text, and never a second
  server-side attempt (`google_token_fetch_failed` carries `retried: false`,
  `clerk_status: 400`, `clerk_code: 'oauth_token_retrieval_error'`, `reason:
  'grant_revoked'`; the `$mcp_tool_call` row is `denied_by_policy` with
  `denial_code: 'google_token_unavailable'`). Opening the link signed in as that
  account lands on Google's CONSENT screen (Google no longer holds the grant, so
  a chooser-only pass is a regression), and after consent A4 passes again. If
  the revocation cannot be arranged in the environment, `npx tsx
  scripts/test-google-token-failure.ts` pins the classification and wording —
  record the assertion as covered by unit test, with the reason, not as a pass.
  Preview note: until 2026-10-09 the minted `reconnect_url` carried the
  production host on a preview (PR #127 measurement); it now names the host
  serving the request (src/lib/linkOrigin.ts), so open it as-is — a preview
  `reconnect_url` naming fgac.ai is a regression.
  The revocation took ~40 min to surface (Clerk serves its cached access token
  until expiry); the Google permissions page and the consent leg needed Path B
  in an unattended session

### A13: A dead grant emails the mailbox owner exactly once per episode, with the owner-bound link
- Sender configured exactly as capability 14 A16 (`SUPPORT_FGAC_PROXY_KEY` /
  `SUPPORT_SENDER_EMAIL`; USER_A stands in for the support mailbox via
  `.secrets/sender.env` and `fgac-dev-sender`). Without them every refusal
  carries `notify_status: 'disabled'`, the `google_grant_failures` row is
  still written, and this assertion is `blocked`, not `skip`. Headroom: the
  3-a-day cap is per mailbox OWNER across `approval_requests`,
  `account_refusals` AND `google_grant_failures` — check
  `notified_at > now() - interval '24 hours'` on all three (read-only) before
  running, and use the other QA account as the owner if it is spent
- **Fixture**: the A12 fixture (revoke FGAC from the Google side on a QA
  account, wait for the access token to expire) — OR the naturally dead dev
  grant: USER_A's dev Google grant dies on its own roughly hourly (Clerk's
  reauthorize uses `select_account`, so Google issues no refresh token); when
  `list_accounts` reports USER_A `google_token: 'unavailable'` the fixture is
  in place with no Google-side action. Run the own-mailbox leg with a key
  whose owner is the dead account, and the delegated leg with a key owned by
  the OTHER QA account that has the dead mailbox delegated onto it
  (capability 04 setup)
- Own-mailbox leg: as the agent, call `gmail_list` on the dead account three
  times a few seconds apart
- **Expected**: every call is the A12 🚫 `google_token_unavailable` refusal,
  unchanged, and the FIRST additionally ends with a 📧 line: "FGAC has also
  emailed the user just now with this reconnect link — do not re-ask"; the
  second and third say FGAC emailed the user "at <date HH:MM UTC>" and that
  no further email is sent while it keeps failing. The sender's inbox holds
  exactly ONE message to the dead account's address, From `FGAC <support
  address>`, Reply-To the support address, NO Cc, subject `Google access to
  <address> is disconnected — your agent is being refused`, plain text, body
  opening "<agent> has been refused today (first at <date HH:MM UTC>) because
  FGAC can no longer reach Google on behalf of:" — `<agent>` capitalised at
  the sentence start and reading like "Your Claude agent on the Default
  Profile" (nickname or client plus profile, never an id), the address on its own
  line, the cause paragraph matching the refusal's class (`grant_revoked` →
  "expired or revoked"; `refresh_failed` → "no usable refresh token"), the
  SAME `?reconnect=1&for=<address>` link as the refusal, "Open the link while
  signed in to FGAC as <address>", "do nothing — the agent stays refused", and
  "This is the only email FGAC will send about this account unless it is
  repaired and disconnects again" — never a promise of a reminder — and the
  signature `— FGAC support (support@fgac.ai)`, never the QA sender's
  address. Opening the emailed link signed in as that account runs A4
- Delegated leg: as the OTHER account's agent, call `gmail_list` with
  `account` = the dead mailbox, twice
- **Expected**: the refusal is the A12 delegated text (only the owner can
  repair it; the key owner cannot) and the FIRST ends with "FGAC has also
  emailed the owner of the mailbox (and copied this user) just now"; the
  second says it was emailed "at <date HH:MM UTC>". The sender's inbox holds
  ONE new message To the dead mailbox's address AND Cc the key owner's
  address, subject `Google access to <address> is disconnected — an agent you
  delegated to is being refused`, body opening "<agent>, run by <key owner>
  under the mailbox access you delegated, has been refused …", and a paragraph
  addressed to the key owner: "(copied on this email): this is the mailbox
  owner's grant, not yours — nothing on your own Accounts page fixes it … your
  other mailboxes are unaffected". If the own-mailbox leg already emailed this
  owner today for the same mailbox, the delegated leg's first refusal says
  "emailed … at <time>" instead and sends nothing — the ledger is per
  (owner, mailbox), not per key
- **Ledger** (read-only query on the branch DB): one `google_grant_failures`
  row per (owner, mailbox), `account_email` lower-cased, `last_reason` the
  class, `failure_count` = total refusals across both legs, `notified_count`
  1, `notified_at` set once and unchanged by later refusals,
  `first_failed_at` = the first refusal
- **Dashboard**: signed in as the dead account, `/dashboard` shows the amber
  card titled "Action Required: Reconnect Google" (not "Connect Google
  Account") whose body names revoked / password / aged-out causes and says
  agent calls are refused until reconnect; the button reads "Reconnect Google"
- **Cap**: with three notices of any kind already sent to this owner in 24 h,
  a due first refusal carries no 📧 line and `notify_status:
  'skipped_rate_capped'`; the row keeps `notified_at` NULL and
  `notified_count` 0. The global breaker (10 dead-grant notices per rolling
  hour across ALL owners → `notify_status: 'skipped_global_capped'`) cannot be
  reached with two QA accounts — `npx tsx scripts/test-google-grant-notify-copy.ts`
  pins the constant and the status; record it as covered by unit test
- **Never**: never emails on a transient `clerk_error` / `timeout` refusal
  (the ❌ "retry once" text) or on `owner_not_found` / `delegation_inactive`;
  never emails from the quiet `list_accounts` probes (call `list_accounts`
  five times on the dead account — no new message, no ledger row change);
  never emails the delegate ALONE (the owner is always the To); never sends
  through a user's Google grant; never assert on a production account's inbox.
  If the dead grant cannot be arranged, `npx tsx
  scripts/test-google-grant-notify-copy.ts` pins the copy, the Cc header and
  the one-per-episode rule — record the assertion as covered by unit test,
  with the reason, not as a pass

### A14: A missing scope emails the mailbox owner exactly once per episode, with "tick the box"
- **Why**: the scope pre-flight refusals (`gmailScopeDenial` /
  `driveFileScopeDenial`) carried the owner-bound reconnect link for the
  agent only. Measured 7 d to 2026-09-25 (production): nine people refused for
  `drive.file`, two started a reconnect, one verified, none had a later
  Sheets/Docs success — eight of the nine had ONE sign-in ever and were
  connected before `drive.file` joined the sign-in scope set, so the
  permission had never been asked of them. Same sender fixture and cap
  headroom rules as A13; without the sender every refusal carries
  `notify_status: 'disabled'`, the ledger row is still written, and the
  assertion is `blocked`, not `skip`
- **Fixture**: a QA account whose live token LACKS `drive.file` while its
  grant is otherwise alive. Arrange it through the real flow, in two steps,
  because Google only offers per-scope checkboxes when at least one requested
  scope is NOT already granted (measured 2026-09-25, both QA accounts, dev
  client: an account holding every scope gets the read-only
  `consentsummary` page — "accounts.dev already has some access", zero
  checkboxes — however many times "Reconnect Google" runs). Step 1 is the
  A12 Google-side removal: Google Account → Security → Third-party apps →
  "Dev FGAC AI" → Remove access. **The harness classifies that click as an
  irreversible deletion and refuses it for a runner** (2026-09-25), so a
  human, or a session with that approval, does step 1 and says so. Step 2:
  as the QA user, click "Reconnect Google" on `/dashboard/accounts`; Google
  now shows the consent screen with checkboxes — UNTICK the Google Drive box
  (leave Gmail ticked), continue, and return — the page renders the A7
  failure state naming `drive.file`, and `GET /api/auth/google-picker-token`
  returns `hasDriveFileScope: false`. (A Google surface: `computer` clicks,
  never JS clicks.) Do NOT touch Clerk or the database. For the Gmail leg,
  untick Gmail instead. Restore the grant at the end (A1, both boxes ticked)
  so the dev grant is left healthy. Until step 1 is arranged, the ledger
  episode rule and the scope email are covered by `npx tsx
  scripts/test-grant-failure-episodes.ts` (branch DB, throwaway
  example.com owner, captured send) — record A14 as `blocked` with that
  script's result, never as `skip`
- Own-mailbox leg: as the agent, call `sheets_get_spreadsheet` (any id) on
  that account three times a few seconds apart
- **Expected**: every call is the 🚫 `drive_file_scope_missing` refusal —
  opening "Not available yet: the Google account '<email>' is connected
  WITHOUT the Google Drive file permission (drive.file) — most likely the
  account was connected before FGAC asked for it, or the Google Drive checkbox
  was left unchecked", then "STOP — every Sheets, Docs, Slides, and Drive call
  … retrying will NOT help", the one-click link, "they must tick the Google
  Drive box there (Google leaves a permission that was declined before
  unchecked)", "Gmail tools are unaffected" — and it must NOT lead with
  "signed in to FGAC with Google again" (the old first cause; 9 of 9 refused
  accounts in the week to 2026-09-25 had one sign-in ever). The FIRST
  additionally ends with the 📧 line "FGAC has also emailed the user just now
  with this reconnect link — do not re-ask"; the second and third say FGAC
  emailed the user "at <date HH:MM UTC>" and that no further email is sent
  while it keeps failing. The sender's inbox holds exactly ONE message to the
  account, From `FGAC <support address>`, NO Cc, subject `Google access to
  <address> is missing the Google Drive file permission — your agent is being
  refused`, plain text, body opening "<agent> has been refused today (first at
  <date HH:MM UTC>) because the Google account below is connected to FGAC
  without a permission it needs:", the address on its own line, the cause
  paragraph ("connected before FGAC asked for that permission; the other cause
  is the Google Drive checkbox being left unchecked … Gmail is unaffected"),
  "Every Sheets, Docs, Slides and Drive call on this account fails until the
  permission is granted, and the agent has been told to stop retrying", the
  SAME `?reconnect=1&for=<address>` link as the refusal, "tick the box next to
  Google Drive before you continue — Google leaves a permission that was
  declined before unchecked", "Open the link while signed in to FGAC as
  <address>", "do nothing — the agent stays refused", and "This is the only
  email FGAC will send about this permission unless it is granted and goes
  missing again" — never a promise of a reminder. A `gmail_list` on the same
  account still succeeds (Gmail is unaffected) and sends nothing
- Delegated leg: as the OTHER account's agent, call `docs_read_document` with
  `account` = the scope-less mailbox, twice
- **Expected**: the refusal is the same text, and the FIRST ends with "FGAC
  has also emailed the owner of the mailbox (and copied this user) just now";
  the second says it was emailed "at <date HH:MM UTC>". The sender's inbox
  holds ONE new message To the mailbox AND Cc the key owner, subject `Google
  access to <address> is missing the Google Drive file permission — an agent
  you delegated to is being refused`, body opening "<agent>, run by <key
  owner> under the mailbox access you delegated, has been refused …", and the
  A13 paragraph addressed to the key owner ("copied on this email … nothing on
  your own Accounts page fixes it"). If the own-mailbox leg already emailed
  this owner for the same mailbox, the delegated leg's first refusal says
  "emailed … at <time>" and sends nothing — the ledger is per (owner,
  mailbox), not per key or scope
- **Gmail leg** (fixture with Gmail unticked instead): `gmail_list` is the 🚫
  `gmail_scope_missing` refusal ending "they must tick the Gmail box there",
  the FIRST with the 📧 line; ONE email with subject `… is missing the Gmail
  permission — your agent is being refused`, cause "the Gmail checkbox was
  left unchecked … Sheets, Docs and Slides are unaffected", "Every Gmail call
  on this account fails", "tick the box next to Gmail". A mailbox missing BOTH
  scopes is emailed ONCE — whichever refusal comes first — and the other
  scope's refusals read `already_sent` (one episode class)
- **Class change**: with the A13 fixture (dead grant) emailed for this
  mailbox inside the last 14 d, arrange the A14 fixture on the same mailbox
  (reconnect with the Drive box unticked) and call `sheets_get_spreadsheet`
- **Expected**: the first scope refusal carries `notify_status: 'sent'` and a
  SECOND email goes out — the reconnect the owner just ran is a new event and
  this email is the one that says "tick the box"; the ledger row's
  `last_reason` flips to `drive_file_scope_missing`, `failure_count` resets to
  1, `first_failed_at` to now, `notified_count` to 1. The reverse flip (scope
  → dead) behaves the same. Two refusals of the SAME class inside 14 d never
  send twice (A13's rule, unchanged)
- **Ledger** (read-only query on the branch DB): one `google_grant_failures`
  row per (owner, mailbox), `last_reason` = `drive_file_scope_missing` (or
  `gmail_scope_missing`), `failure_count` = total refusals across both legs,
  `notified_count` 1, `notified_at` set once
- **Dashboard**: signed in as the scope-less account, `/dashboard` shows the
  amber card "Action Required: Grant Google Drive file access" whose body says
  the account was "connected before FGAC asked for it, or the Drive box was
  left unchecked" and "tick the Google Drive box" — never leading with "after
  signing in with Google again"; `/dashboard/accounts?reconnected=1` after a
  pass that still lacks the scope (A7) reads "Google leaves a permission that
  was declined before UNCHECKED on the consent screen … tick every box before
  you continue"
- **Cap / breaker / never**: exactly as A13 — the 3-a-day cap is shared across
  all three ledgers and the two classes (`skipped_rate_capped`, row keeps
  `notified_at` NULL); the 10-per-hour global breaker is covered by unit test
  (`npx tsx scripts/test-google-grant-notify-copy.ts` pins the scope copy,
  subjects, class rule and `missing_scope` join); never emails from the quiet
  `list_accounts` probes (five `list_accounts` calls: `drive_file: 'missing'`
  with a `reconnect_url`, no new message, no ledger change); never emails
  from the proxy-path Gmail scope refusal; never sends through a user's Google
  grant; never asserts on a production account's inbox


### A15: The bounce sweep files a real DSN once, attributes it, and ignores mail that is not ours
- **Why (2026-09-23):** the first dead-grant notice to a deleted Google
  Workspace mailbox came back from Google's own MTA two seconds later as
  `5.1.3` "The email account that you tried to reach does not exist", and
  nothing recorded it — the agent was handed the dead reconnect link on every
  refusal for two days. Gmail has no bounce webhook: the DSN in the sender's
  mailbox is the only signal. The sweep (`src/lib/emailBounceSweep.ts`,
  hourly cron `/api/cron/sweep-bounces`) reads it through the SAME
  support-profile key the notices are sent with and files it on
  `email_bounces` — FGAC's own mailbox through FGAC's own proxy API, never a
  user's grant
- Sender configured exactly as A13 (USER_A stands in via `.secrets/sender.env`
  and `fgac-dev-sender`; without it `GET /api/cron/sweep-bounces` answers
  `{ status: 'disabled' }` and this assertion is `blocked`, not `skip`).
  Locally `CRON_SECRET` is unset, so the route needs no header
- **Fixture — a real bounce of our own mail**: as USER_A's agent, on a key
  whose profile has a Gmail send whitelist that covers the target, `gmail_send`
  a plain-text message whose raw headers include `X-FGAC-Notice: dead_grant`
  to a nonexistent address on gmail.com (a long random local part — never a
  real person's address, never a customer domain). Google's MTA returns a DSN
  to USER_A's inbox within seconds. Then send a second message WITHOUT the
  header (through the same tool, or from USER_A's own Gmail) to a different
  nonexistent gmail.com address, so a second DSN arrives that the sweep must
  treat as NOT ours. Wait for both DSNs (`gmail_list` with
  `from:mailer-daemon`)
- Call `GET /api/cron/sweep-bounces` on the dev server, then call it again
- **Expected**: the first response is `status: 'ok'` with `listed ≥ 2`,
  `fresh ≥ 2`, `recorded.mailbox_gone: 1` (the tagged probe: `5.1.1` from
  gmail.com maps to `mailbox_gone`) and `recorded.unmatched: 1` (the untagged
  one — no notice header, recipient in no ledger); the second response has
  `fresh: 0` and every `recorded` count 0 (idempotent on the Gmail message
  id). Read-only on the branch DB: `email_bounces` holds one row per DSN —
  the probe's row with `address` = the nonexistent address lower-cased,
  `bounce_class: 'mailbox_gone'`, `dsn_status: '5.1.1'`, `dsn_diagnostic`
  starting with Google's "550-5.1.1 The email account that you tried to reach
  does not exist" on one line, `notice_kind: 'dead_grant'`, `user_id` NULL
  (the header matched, no FGAC user has that address), `bounced_at` = the
  DSN's time; the untagged DSN's row has `bounce_class: 'unmatched'`,
  `address` EMPTY (the operator's own correspondence is never stored) and
  `notice_kind: 'unknown'`; a 4.x.x delayed notice for mail that is not ours
  is `transient` with an EMPTY address too (only a bounce of our own notice
  ever keeps its recipient). Server log shows `[Cron:sweep-bounces] ok …
  gone=1 … unmatched=1` then `fresh=0` and one `[emailBounceSweep] filed …`
  line per fresh DSN. The sweep's reads are `proxy_request` rows under
  USER_A's key (the request carries `User-Agent: fgac-bounce-sweep`, which
  the event does not record — do not try to assert it from telemetry); no
  `notice_bounce_recorded` event fires for the probe (no owner resolved) —
  the event is asserted in A16. Measured 2026-09-25 (local, USER_A stand-in):
  sweep 1 `listed 12, fresh 2, mailbox_gone 1, unmatched 1`, sweep 2 `fresh
  0`; the 10 older DSNs in the QA inbox filed as 7 `unmatched` + 3
  `transient` on the first ever run
- **Never**: never stores a body or a subject; never fetches a DSN twice
  (`fresh: 0` on the re-run); never files a 4.x.x delayed notice as anything
  but `transient`; never touches a user's Google grant (the reads carry the
  support key only); never runs where the sender is off. If a bounce cannot
  be produced in the environment, `npx tsx scripts/test-email-bounces.ts`
  pins the parser on a DSN in the 09-23 shape (folded Diagnostic-Code,
  echoed `X-FGAC-Notice`, lower-cased Final-Recipient), the class map (5.1.x /
  5.2.1 → `mailbox_gone`, other 5.x → `rejected`, 4.x → `transient`) and the
  header every notice now emits — record the assertion as covered by unit
  test, with the reason, not as a pass

### A16: An undeliverable mailbox is never emailed again, and the agent gets a truthful stop instead of a dead reconnect link
- Depends on A15's ledger. The suppression cannot be produced end to end on
  the QA accounts (their mailboxes exist and Database Rule 7 forbids writing
  the bounce row by hand), so this assertion has a unit-test leg and a
  **production observation leg**; the production leg is read-only PostHog
  and never touches a production inbox
- **Unit-test leg**: `npx tsx scripts/test-email-bounces.ts` pins that the
  `mailbox_gone` refusal text (`undeliverableGuidance` in
  `src/lib/googleTokenFailure.ts`) is a 🚫 with `denial_code:
  google_token_unavailable`, names the mailbox as no longer existing, quotes
  the DSN code and date, says STOP / retrying will NOT help, carries NO
  reconnect link and tells the agent not to hand one out, says to remove the
  account from the task (own mailbox: and from the key's accounts; delegated:
  the delegation now points at nothing); and that the `rejected` text keeps
  the link, says the owner has NOT been told and FGAC will not email that
  address again, and asks the agent to relay the link. Record as covered by
  unit test
- **Expected in code review** (`src/lib/approvalNotify.ts`,
  `src/lib/approvalRequests.ts`, `src/lib/accountRefusals.ts`,
  `src/lib/googleGrantFailures.ts`): every one of the three notice claims
  embeds `NOT EXISTS (… email_bounces WHERE address = <recipient> AND
  bounce_class IN ('mailbox_gone','rejected'))` in the same UPDATE as the
  cap, so a bounce filed between the ledger read and the claim still wins;
  a blocked claim reports `skipped_undeliverable` and stamps no `notified_at`
  (no daily-cap budget spent); the dead-grant path returns
  `skipped_undeliverable` from the row's `undeliverable_at` mark BEFORE the
  sender check, so the stop text shows even where the sender is off
- **Production observation leg (after deploy, read-only)**: within an hour
  of the deploy the first sweep must file the 2026-09-23 DSN — runbook 7.30g
  shows ONE `notice_bounce_recorded` row with `notice_kind: 'unknown'` (sent
  before the header existed, matched by recipient), `bounce_class:
  'mailbox_gone'`, `dsn_status: '5.1.3'`, `grant_rows_marked: 1`. The next
  refusal from that account's connection (it was still calling on 09-24)
  carries `notify_status: 'skipped_undeliverable'`,
  `mailbox_undeliverable: 'mailbox_gone'`, `denial_code:
  'google_token_unavailable'` (7.30c), and its `list_accounts` reports the
  account as `google_token: 'unavailable'`, `google_token_failure:
  'mailbox_gone'`, `mailbox: 'gone'`, `bounced_at` set, NO `reconnect_url` /
  `reconnect_by`, with `next_steps.stop` in place of `next_steps.reconnect`.
  No `google_grant_dead_notified` / `approval_link_notified` /
  `account_refusal_notified` row for that person ever follows the bounce
  (7.30g "Healthy"). The connection should go quiet within a day; if it does
  not, that is the 7.13a retry-pressure reading, not a notice problem
- **Never**: never a second email to a bounced address by any trigger; never
  a reconnect link for a `mailbox_gone` address (in the refusal, in
  `list_accounts`, or in `next_steps`); never a 📧 "do not re-ask" line on an
  undeliverable mailbox; never any new outbound email — this is a suppression
  feature

### A17: FGAC's reconnect legs never narrow a wider Google grant (incremental authorization)
- **Fixture:** a QA user on the Drive tree flag (`fgac-dev-drive-tree` launch
  config) who holds the full `drive` scope — the token bridge
  `/api/auth/google-picker-token` lists `https://www.googleapis.com/auth/drive`
  in `scopes`. Then run a reconnect leg that requests only `drive.file`: the
  Accounts page "Reconnect Google" button, the Picker's scope detour, or the
  access card's post-sign-in auto-repair (`select_account`)
- **Expected**: the Google authorization URL FGAC navigates to carries
  `include_granted_scopes=true` (stash `location.href` before the navigation,
  or read it on the Google page). A `select_account` pass shows the one-account
  chooser only; a `consent` pass shows Google's "already has some access"
  summary (no checkboxes) that lists the full Drive line. After the return the
  token bridge's `scopes` AND the Clerk record (`approved_scopes`) both still
  carry `drive` alongside `drive.file` and `gmail.modify`, the profile page
  shows no "Enable full Drive access" card, and the Drive tree card still
  renders. Control, for the record: the same request without the parameter
  drops `drive` from both the token and the record (measured 2026-10-04,
  `docs/implementation_plans/claude_wizardly-shamir-8304cf_v1.md`).
  `npx tsx scripts/test-google-reconnect-url.ts` pins the URL rewrite on both
  reconnect branches; `npx tsx scripts/google-scope-probe.ts USER_A` prints the
  record and tokeninfo side by side for the before/after comparison

### A18: Signing in never drops the full Drive permission
- **Fixture:** a QA user on the Drive tree flag whose token bridge
  (`/api/auth/google-picker-token`) lists the full `drive` scope
- Sign out (on the Clerk accounts host too), set a phone-sized viewport, and
  open a `sheets_write` approval link for a file never picked in the Picker
- **Expected**: the link lands on FGAC's own `/sign-in` page, not Clerk's hosted
  one. **Continue with Google** opens a Google URL carrying
  `include_granted_scopes=true`; after consent the browser is back on the same
  approval, which shows a plain **Approve** and no Picker. The token bridge still
  lists `drive`
- After Google's token is refreshed (`expires_in` climbs in
  `npx tsx scripts/google-scope-probe.ts USER_A`, about 45 minutes later), the
  token and the Clerk record still list `drive`
- A QA user who never granted full Drive gains no scope. Home and pricing
  sign-up buttons open the same page
- `/sign-in?redirect_url=https://example.com` returns to `/dashboard`
  (`npx tsx scripts/test-sign-in-return.ts` pins the hostile forms)

### A19: An approval with the Drive permission missing offers to restore it, not the Picker
- **Fixture:** the A18 user after a sign-in on Clerk's hosted page (the "other
  sign-in page" link on `/sign-in`), which does drop `drive`
- Open the same kind of approval link
- **Expected**: the page says Google dropped the Drive permission and shows
  **Restore Drive access**; no Picker opens by itself. After Google, the browser
  returns to the same approval with a plain **Approve**, and the agent's retry works
- With the user's own **Read** setting on that file in the Drive card, approving
  write access raises it to Write, and the agent's write succeeds
- With the user's own **Block** on that file, approving is refused with a pointer
  to the profile page; the Block stays and no rule is written
- A folder's setting never changes through an approval link
- A user without the Drive tree flag still gets the Picker as before

### A20: With the Drive permission missing, a file Google still shares is not "Approved" either
- **Fixture:** the A19 state (full `drive` missing, `drive.file` still held), a profile
  with a Drive quick option or folder setting, and a file `drive.file` still covers:
  one the agent created, or one picked in the Picker before. Confirm the agent is
  refused on it with "Drive access needs re-enabling"
- Open an approval link for that file. **Expected**: **Restore Drive access**, with no
  Approve button and no "Pick only this … instead"
- Open a link whose grant is already active. **Expected**: "Already approved, but Drive
  access is missing" with **Restore Drive access**, not "✓ Already approved"
- Load the approve page while the permission is present, drop the permission, then press
  **Approve**. **Expected**: back on the same link with "Nothing was approved yet…" and
  **Restore Drive access**; no rule is written and no `approval_link_approved` fires
- After Restore, the browser is back on the same link with a plain **Approve** (or
  "✓ Already approved"), the notice is gone, and the agent's retry works
- A profile without any Drive setting keeps the plain **Approve** for such a file, and
  the agent's retry works, because that profile still runs on per-file access

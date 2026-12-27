# Capability: Analytics Events (PostHog)

> Asserts that product analytics actually arrive in PostHog with the canonical
> schema (`docs/analytics.md`). Exists to catch regressions like the 2026-08
> incident where MCP tool calls were captured under the legacy `mcp_tool_call`
> name, so PostHog's MCP views showed "MCP tool call (legacy)" with no tool name.

## How to query

Preferred: the session's **PostHog MCP connector** (decision 2026-08-23 —
option 2 of the key-provisioning discussion on PR #78). Runners inherit the
session's MCP connections: load the tool via ToolSearch (keyword `posthog
exec`; the server prefix is a connector UUID, so never hardcode the full tool
name) and run read-only HogQL via `call execute-sql {"query": …}`. The
`qa-env-runner` agent definition allowlists this tool. Cite "via PostHog MCP"
in evidence.

Fallback: `npx tsx scripts/qa-posthog-events.ts` (read-only HogQL probe; see
its header for flags). It requires `POSTHOG_PERSONAL_API_KEY` (Query:Read
scope) and `POSTHOG_PROJECT_ID` in the environment or `.env.local` — **these
are deliberately unprovisioned as of 2026-08-23**; the script becomes the
primary path for cloud/CI sessions only if Ken provisions the keys later.

Prerequisites and caveats:

- If NEITHER path is available (ToolSearch finds no PostHog tool — possible in
  cloud/CI sessions where the interactively-authenticated connector is absent,
  and the keys are unprovisioned), every assertion below is a `skip` with
  reason "no PostHog query path in this session" — never a pass.
- All three Vercel environments share one PostHog project. **Always filter on
  the `environment` property** matching the deployment under test:
  `development` (localhost), `preview` (`*.vercel.app`), `production`.
- Ingestion lags ~30–60s. Re-query at least twice over ~2 minutes before
  calling an expected event missing.
- Evidence masking: the script truncates distinct ids; never paste a full Clerk
  user id, email, or key into qa-results.json or anything public.

## Assertions

Run these AFTER the environment's other capabilities (they generate the tool
calls under inspection). Use `--since` spanning the run so counts are
attributable to it.

### A8: Response-size monitoring props on every tool call
- Inspect `$mcp_tool_call` events across services (gmail, sheets, docs tools)
  from this run.
- **Expected**: Every event carries `response_chars` and `response_kb`
  (monitoring-only — plan google-docs-support v5, D7: no size caps are
  enforced; the props exist so PostHog can measure how often responses exceed
  MCP clients' tool-result budgets). `gmail_get_attachment` additionally
  carries `attachment_chars`/`attachment_kb` on every outcome that reaches
  the attachment fetch, including the over-cap ⚠️ refusal — which since
  2026-08-24 classifies as `outcome=size_capped`, not `failed` (first shipped
  with the raw-api-classification change — earlier docs described these props
  ahead of the code). Events whose attachment fetch itself failed carry
  `attachment_declared_kb` (size from the parent's MIME metadata) instead —
  but only when the intended attachment is identifiable from the fresh
  parent read: filename-selected fetches, current-id fetches, and the
  single-attachment self-heal (`attachment_selfheal` `recovered`/
  `retry_failed`, which resolves the caller's stale id to the message's
  only attachment and stamps its declared size). The `ambiguous` and
  `no_attachments` branches cannot name a target attachment, so a null
  declared size there is correct, not a regression (2026-09-02 finding:
  before this the heal branch stamped nothing either, making the fallback
  black-box unreachable).
  Windowed reads (`gmail_get_attachment`, `docs_read_document`) add
  `window_offset` / `window_chars` / `window_total_chars` — asserted in
  capability 20 (A6), not re-checked here.

### A9: Raw Google API calls carry product/action classification
- Inspect `$mcp_tool_call` events where `$mcp_tool_name` is `google_api_get`
  or `google_api_modify` from this run (capability 10 generates them: a raw
  Gmail read, a raw Sheets call, and an unknown-family passthrough).
- **Expected**: every such event carries `raw_api_kind` (one of `sheets`,
  `sheets_create`, `docs`, `docs_create`, `gmail_read`, `gmail_send`,
  `gmail_draft_send`, `gmail_write`, `file_comments`, `drive_copy`,
  `drive_create`, `passthrough`, `denied`),
  `raw_api_mutating`, and `raw_api_endpoint` whose
  value is the HTTP method plus an **id-stripped** path template — it must
  contain `{id}`/`{range}` placeholders where the call used real identifiers
  and must NOT contain any actual spreadsheet/message/document id.
  `raw_api_family` is present on every non-denied event (`gmail`,
  `spreadsheets`, `documents`, or the passthrough family); denied events
  carry `denial_code` instead.

### A10: Google failure reason and account-resolution reason are recorded
- Inspect `$mcp_tool_call` events from this run whose `outcome` is `error` or
  `failed`.
- **Expected**:
  - Every `outcome=error` event carries `error_status`. Events whose Google
    response body included an error reason additionally carry `error_reason`
    (Google's `error.errors[0].reason`, e.g. `rateLimitExceeded`,
    `insufficientPermissions`, `domainPolicy`) and, when present,
    `error_domain` (e.g. `usageLimits`). Absent reasons are legitimate — some
    Google errors carry no `errors[]` — so assert "present when the body had
    one", not "always present".
  - No `error_reason` / `error_domain` value contains an email, message id,
    spreadsheet id, or any other identifier: these must only ever be Google's
    enum strings.
  - Every `outcome=failed` event produced by account/token resolution carries
    `failure_reason`, one of `no_proxy_key`, `no_accessible_accounts`,
    `account_not_permitted`, `google_token_unavailable`. Capability 03
    (multi-email scoping) and 07 (key lifecycle) generate the
    `account_not_permitted` and `no_proxy_key` cases respectively. Since
    2026-09-08 `account_not_permitted` with an EXPLICIT `account` argument
    (capability 03's MCP case) is a 🚫 refusal instead: `outcome =
    denied_by_policy`, `denial_code = failure_reason = 'account_not_permitted'`,
    text listing the usable accounts and saying to omit the parameter; the
    implicit case (no `account`, owner's own address not on the key) stays
    `failed`.
  - Since the directory-error demotion (PR #72 salvage, 2026-09-02), a second
    class of `outcome=failed` events exists: user/caller-fixable Google
    results demoted from `error` — the stale Gmail message-id/attachment-id
    404 guidance (`gmailNotFoundResult`) and the stale-comment 404 guidance
    (`commentsErrorResult`). These carry `error_status` (NOT
    `failure_reason`); a run where they classify as `outcome=error` is a
    regression. Genuine unhealth (5xx, `timeout`, `network`, throttling 403,
    exceptions) must still classify `error`.
  - Since the refusal graduation (2026-09-03), deterministic grant refusals
    classify `outcome=denied_by_policy` (🚫), NOT `failed` or `error`: the
    scope pre-flights (`denial_code` = `failure_reason` =
    `gmail_scope_missing` / `drive_file_scope_missing`, plus
    `google_scope_missing: true`) and the not-picked sheet/doc 403/404
    setup-link guidance (`fileGrantErrorResult` and id-addressed passthrough
    404s, `denial_code: file_grant_missing_at_google`, still carrying
    `error_status` when Google was reached). A run where any of these
    classify `failed` or `error` is a regression.
  - `outcome=failed` and `outcome=denied_by_policy` events must still have
    `$mcp_is_error = false`. These are deliberately `textResult`, not
    `errorResult`. A run where `$mcp_is_error` is true for either outcome is
    a regression, not a pass.
  - A `gmail_get_attachment` or `gmail_read` event with `error_status = 404`
    carries `gmail_404_site` (`message` or `attachment`). `attachment` means
    the parent message read succeeded and only the attachment id was stale.
    (Since the demotion these rows classify `outcome=failed`, not `error`.)

> **Runnable via the PostHog MCP connector** (load with `ToolSearch "posthog
> exec"`), which is how the 2026-08-26 baseline below was measured. The
> `scripts/qa-posthog-events.ts` path still needs `POSTHOG_PERSONAL_API_KEY`
> (`phx_…`, Query:Read) in `.env.local`, and the `.mcp.json` server still
> needs it in the shell env — `npm run env:check` reports both gaps. Use the
> connector when the script path is unprovisioned; record `blocked` only if
> neither is available.
>
> A10 does NOT require a production deploy. `captureServerEvent` tags
> `environment: process.env.VERCEL_ENV ?? 'development'`, so a local
> `npm run dev:qa` run emits these events under `environment='development'`
> and a preview deploy under `'preview'`. Run it per tier.
>
> **Executed locally 2026-08-27** against a real Clerk OAuth MCP session
> (`scripts/qa-dcr-setup.ts` → consent as USER_A → bearer token → `tools/call`).
> Confirmed present on `environment='development'` events:
>
> | property | observed value | on |
> | --- | --- | --- |
> | `error_reason` / `error_domain` | `notFound` / `global` | 404s |
> | `error_reason` / `error_domain` | `invalidArgument` / `global` | 400s |
> | `gmail_404_site` | `message` | `gmail_read` and `gmail_get_attachment` |
> | `failure_reason` | `account_not_permitted` | `gmail_list` |
> | `failure_reason` | `google_token_unavailable` | `gmail_list` |
>
> Both `failed` rows carried `$mcp_is_error = false`, confirming the
> textResult/errorResult decision holds at runtime. No property value
> contained an identifier.
>
> **NOT covered by that run, and still open:**
> - `gmail_404_site = 'attachment'` could not be produced synthetically (see
>   the Gmail 400-vs-404 note below).
> - `error_reason` on a 403 — no 403 could be induced on demand.
> - `failure_reason` of `no_proxy_key` / `no_accessible_accounts` — these need
>   capability 07 / 03 setup states.
>
> **Gmail returns 400, not 404, for a malformed id** (verified 2026-08-27):
> a non-hex `messageId` gives `400 Invalid id value`, and a tampered
> `attachmentId` gives `400 Invalid attachment token` — attachment ids are
> signed tokens, so corruption fails validation rather than lookup. A valid
> attachment token also still resolved when passed with a *different*
> `messageId`. Consequence for triage: the production
> `gmail_get_attachment` 404s cannot be fabricated or corrupted ids — they
> must be well-formed, previously-valid ids that no longer resolve, which is
> exactly the stale-id case the `attachment` remediation targets.
>
> Pre-deploy production baseline to compare against (2026-08-26): Gmail
> failures are 68 404s (38 `gmail_get_attachment`, 30 `gmail_read`), 19 403s,
> and 39 statusless `failed` calls. After deploy those 404s must carry
> `gmail_404_site` and those statusless calls must carry `failure_reason`; if
> they do not, the instrumentation regressed.

### A1: Canonical tool-call events arrive with tool names
- Run: `npx tsx scripts/qa-posthog-events.ts --event '$mcp_tool_call' --since <run window> --environment <tier>`
- **Expected**: `row_count` ≥ the number of MCP tool calls this run made;
  `missing_tool_name` is 0; `by_tool` lists the tools actually called
  (e.g. `gmail_send`, `get_my_permissions`) with plausible counts

### A2: No legacy-named events are emitted
- Run the same query with `--event mcp_tool_call` (legacy name, no `$`)
- **Expected**: `row_count` is 0 for the run window in this environment —
  nothing in the deployed code still captures the legacy event

### A3: Outcome taxonomy is recorded
- Inspect `by_outcome` from A1 (ensure the run included at least one allowed
  call and one policy-denied call, e.g. capability 01 A1 + A2)
- **Expected**: at least one `success` and at least one `denied_by_policy`;
  every outcome value is within {success, denied_by_policy, pending_approval,
  size_capped, failed, error, exception}

### A4: Events attribute to the Clerk user, not anonymous
- Inspect `rows[].distinct_id` from A1
- **Expected**: rows from this run's authenticated calls have a Clerk-style
  distinct id (masked, `user_…` prefix) — the same person the dashboard
  identifies — and none attribute to `anonymous-mcp`

### A5: Environment tagging matches the deployment tier
- Compare A1 run with and without the `--environment` filter over the run window
- **Expected**: every row from this run carries the correct `environment` value
  for the base URL under test (localhost → `development`, `*.vercel.app` →
  `preview`, `fgac.ai` → `production`); the filtered and unfiltered counts of
  this run's events match

### A6: Sign-up CTA event fires (browser environments)
- Signed out, load the landing page and click a sign-up CTA (do NOT complete
  sign-up — never create accounts); then
  `npx tsx scripts/qa-posthog-events.ts --event sign_up_started --since 10 --environment <tier>`
- **Expected**: ≥ 1 row with `cta_location` ∈ {nav, hero, bottom_cta}.
  Headless environments (no browser) `skip` with that reason.
  (`sign_up_completed` is deliberately untested — it requires creating a real
  account, which QA never does; it is validated implicitly by the Clerk
  webhook's own tests.)

### A7: Demo video play event fires (browser environments)
- Load the landing page and start playback on one of the Descript demo
  embeds — click its play control; if the embed ignores automated clicks,
  trigger playback from the page console instead
  (`document.querySelector('iframe[src*="share.descript.com"]').contentWindow.postMessage(JSON.stringify({context:'player.js',version:'0.0.11',method:'play'}),'*')`
  — this still exercises FGAC's listener + capture path end-to-end); then
  `npx tsx scripts/qa-posthog-events.ts --event video_played --since 10 --environment <tier>`
- **Expected**: ≥ 1 row whose `video_id` matches the embed and whose `page`
  is `/` (or the use-case page); exactly one event per video per page load
  regardless of subsequent pause/resume. Headless environments `skip`.

### A14: The approval funnel joins on a deterministic request_id
- Trigger the same denial three times (capability 14 A12), then approve the
  link once. Query the three approval events for the affected user:
  `SELECT event, properties.request_id, properties.action, count() FROM events
   WHERE event LIKE 'approval_link_%' AND timestamp >= now() - INTERVAL 1 HOUR
   GROUP BY 1,2,3`
- **Expected**: All three mint attempts carry the **same** `request_id`, and
  the `approval_link_opened` / `approval_link_approved` rows carry that same
  id — a single request joins across all three stages. `uniq(request_id)` = 1
  while `count()` on minted = 3
- **Regression**: before 2026-08-25 `link_id` was a per-mint JWT `jti`, so
  retries were indistinguishable from fresh demand. That is what made a funnel
  converting near 58% report as 31%

### A11: Mint events count attempts, not requests
- From the same three denials, inspect `mint_count` on the minted events and
  the `approval_requests` row
- **Expected**: `approval_link_minted` fires **once per attempt** (3 events),
  and the `approval_requests` row for that `request_id` has `mint_count` = 3
  with one `first_minted_at`. Demand (rows) stays separable from retry
  pressure (`mint_count`) — a funnel that collapses retries into one event
  would lose the retry signal entirely

### A12: Approval events carry no raw customer identifiers
- Inspect the properties of every `approval_link_*` event from the run
- **Expected**: `target_hash` is present for targeted actions and is a hash —
  it must NOT equal, contain, or reveal the spreadsheet id, document id, or
  recipient address. No raw file id, recipient address, or FGAC user id
  appears in any approval-event property, and none appears in the approval URL

### A13: Approve-page opens distinguish agents from people
- Open an approval link in the browser, then fetch the same URL with a
  non-browser user agent (an authenticated agent-style client)
- **Expected**: Both produce `approval_link_opened`; the browser open has
  `agent_driven: false` and the agent-style fetch has `agent_driven: true`
- **Why**: the event is captured server-side and carries no browser UA of its
  own, so every open previously looked identical. ~23% of production
  approve-page loads were an AI agent rather than a person, which meant
  "opened" systematically overstated human reach. Report approvals, not opens

### A15: rule_saved carries via and file_id for rule creation
- Create a Gmail rule via the dashboard's manual rule form (the modal is
  Gmail-only today), AND create a sheets (or docs) rule for a hand-typed
  never-picked fixture id through the app's own grant seam — as the
  signed-in user, `POST /api/rules/grant-sheets-access` with
  `{targetResourceId, resourceName, actionType}` (the same call the Picker
  manager makes; the same action capability 17 A10 exercises — one creation
  serves both). Then query `rule_saved` events for the run window
  (`npx tsx scripts/qa-posthog-events.ts --event rule_saved --since <run
  window> --environment <tier>`, or the PostHog MCP connector).
- **Expected**: the Gmail creation yields a row with
  `via = 'dashboard_manual'`, `mode = 'create'`, correct
  `service`/`action_type`; the grant-seam creation yields a row with
  `via = 'grant_api'`, `mode = 'create'`, and `file_id` equal to the typed
  id (re-POSTing the same id yields `mode = 'update'`). No row carries a
  `regexPattern`/pattern text property — only `pattern_kind`/
  `pattern_length` shape props ever leave the server. (The
  `dashboard_picker` and `magic_link` `via` values are generated by
  capabilities 09/19 and 14/17 respectively; when this run executed those,
  spot-check one row each — `dashboard_picker` rows carry `profile_scoped`,
  `magic_link` rows carry `request_id`.)

### A16: Per-file tool calls carry file_id and file_service
- Inspect the `$mcp_tool_call` events from this run's sheets/docs tool calls
  (capabilities 09/17/19 generate them — e.g. `sheets_read_range`,
  `docs_read_document`, `comments_read`, and a raw per-file `google_api_get`).
- **Expected**: every such event — denied and failed outcomes included —
  carries `file_id` (the spreadsheet/document id the call targeted) and
  `file_service` (`sheets`/`docs`), stamped in `checkFilePermission`. The
  `file_id` on a successful call matches the `file_id` on the `rule_saved`
  row that exposed the file (A15) — the join the per-file
  time-to-first-success funnel depends on. Gmail tool events carry neither
  prop.

### A17: Not-picked-file calls classify as a policy denial, not error, and keep error_status
- With a rule-covered-but-never-picked file (the capability 17 A7 state),
  call `sheets_get_spreadsheet` (or a docs read) via MCP; inspect that
  `$mcp_tool_call` event.
- **Expected**: `outcome = 'denied_by_policy'` with
  `denial_code = 'file_grant_missing_at_google'` and `$mcp_is_error = false` —
  the 🚫 setup-link guidance is a deterministic grant refusal, kept out of the
  field Anthropic's Connector Directory reads (graduated from ❌ `failed` to 🚫
  on 2026-09-03, `78f6227`; capabilities 10 and 21 A12 assert the same) — while
  the event still carries `error_status` (403 or 404 from Google) for internal
  observability, and no `failure_reason` (that prop is account-resolution's).
  A row classifying `outcome = 'error'` for this call is the regression. Genuine
  unhealth must be unaffected: any 5xx/`timeout`/`network` row from this run
  still classifies `error` with `$mcp_is_error = true`.

### A18: Reconnect funnel closes with a terminal event
- As a signed-in user whose Google grant is healthy, load
  `/dashboard/accounts?reconnected=1` directly (no real consent round-trip
  needed — the return leg runs on the param alone).
- **Expected**: `google_reconnect_returned` fires when the page processes the
  param, then `google_reconnect_verified` once the tokeninfo poll confirms
  both scopes (with a broken grant it fires `google_reconnect_incomplete
  {missing_scopes}` instead — either terminal event closes the funnel). A
  `google_reconnect_started` with NO subsequent `returned` is the alertable
  signature for abandoned consent or a session dropped during the OAuth
  round-trip (monitoring.md §7.8); a run where the return leg fires neither
  terminal event is a regression.

### A19: Google token failures classify by cause and name who must reconnect
- Inspect `$mcp_tool_call` events from this run with
  `failure_reason = 'google_token_unavailable'` or `'delegation_inactive'`,
  and any `google_token_retry` rows. (Inducing a Clerk-side token failure on
  demand is not possible with the QA accounts — see the A10 evidence note —
  so this assertion is satisfied by the absence of regressions on the rows
  that do occur, plus `npx tsx scripts/test-google-token-failure.ts`, which
  pins the per-class wording.)
- **Expected** (since 2026-09-04):
  - `google_token_unavailable` rows carry `google_token_error` (`no_token` /
    `refresh_failed` / `grant_revoked` / `owner_not_found` / `clerk_error` /
    `timeout`) and the
    outcome follows the cause: `no_token` / `refresh_failed` / `grant_revoked` /
    `owner_not_found` classify `denied_by_policy` with
    `denial_code: 'google_token_unavailable'` (🚫 text that says STOP and
    names who must act — for a delegated mailbox, the OWNER signed in as that
    account; `owner_not_found` carries NO reconnect link and says the owner
    must sign in to FGAC again). On a Vercel preview every delegated mailbox
    is expected to land in `owner_not_found`: the preview database is a copy
    of production, so the delegator's row carries a production Clerk id the
    dev Clerk instance 404s on — an environment artifact, not a regression; `clerk_error` / `timeout` classify `failed` (❌ text that
    says retry ONCE before offering the reconnect link). A `no_token` or
    `refresh_failed` row classifying `failed`, or a `clerk_error` row
    classifying `denied_by_policy`, is a regression.
  - `delegation_inactive` rows (access row present, delegation no longer
    active) classify `failed` with re-delegate guidance and NO reconnect link.
  - A call whose first Clerk fetch failed and whose single server-side retry
    succeeded carries `google_token_retry: 'recovered'` on a `success` row and
    fires NO `google_token_fetch_failed`; `retry_failed` accompanies a final
    failure, whose standalone event carries `retried: true` and, when Clerk
    threw an API error, `clerk_status` / `clerk_code`. `google_token_fetch_failed`
    also fires for `reason = 'no_token'` (it did not before this date).
  - (since 2026-09-09) A Clerk 400 `oauth_token_retrieval_error` classifies
    `grant_revoked` on every path (`via` = `mcp` / `proxy` / `grant_check`):
    `retried: false` (never retried), outcome `denied_by_policy`, and the
    tool-call row carries `google_token_clerk_code:
    'oauth_token_retrieval_error'`. A `grant_revoked` row classifying `failed`,
    an `oauth_token_retrieval_error` row with `reason = 'clerk_error'`, or a
    `retried: true` on that code, is a regression.
  - `error_reason` stays absent on every token-layer row — it is the
    Google-response property and the token layer never reached Google.

### A20: approval_link_approved counts written grants; replays are a separate event
- Run capability 14 A15's server half (two submits of one file-grant approval
  landing together) and its generic twin (two `requestSubmit()` on a
  send-whitelist approval), then query the affected user's events for the last
  hour: `SELECT event, properties.action, properties.path, count() FROM events
  WHERE event IN ('approval_link_approved','approval_link_replayed','rule_saved')
  AND timestamp >= now() - INTERVAL 1 HOUR GROUP BY 1,2,3`
- **Expected**: per link exactly ONE `approval_link_approved` and ONE
  `rule_saved{via=magic_link}`; every extra submit is an
  `approval_link_replayed` carrying the same `request_id` and `action`, with
  `path='picked'` for the file grant and `path='grant_active'` for the send
  grant. `count(approval_link_approved) = uniq(request_id)` over the run.
  A replayed file approval makes NO `sheets_grant_verification` /
  `docs_grant_verification` event (no Google call)
- **Regression**: between 2026-08-25 and 2026-09-05 the picked-file path
  re-fired `approval_link_approved` per replay, so raw counts overstated
  conversion (71% raw vs 37% per link in the last pre-fix week). Funnel
  queries must divide `uniq(request_id)` by `uniq(request_id)` —
  `docs/monitoring.md` 7.14

### A21: Picker cancels and post-pick verification failures are measurable
- Run capability 17 A12 (cancel the Picker on the approve page, then Try
  again and pick), then query the user's events for the last hour:
  `SELECT event, properties.kind, properties.attempt, properties.elapsed_ms,
  properties.from_oauth_return, properties.via, properties.result,
  properties.picked_count FROM events WHERE event IN
  ('picker_opened','picker_cancelled','picker_picked','sheets_grant_verification')
  AND timestamp >= now() - INTERVAL 1 HOUR ORDER BY timestamp`
- **Expected**: `picker_opened {attempt: 1}` → `picker_cancelled {attempt: 1,
  elapsed_ms > 0, from_oauth_return: false}` → `picker_opened {attempt: 2}` →
  `picker_picked`. If the post-pick approval is submitted while Google has not
  yet propagated the grant (the "Google hasn't finished sharing… pick again"
  notice), `sheets_grant_verification {via: 'magic_link', result: 'missing',
  picked_count: 1, request_id}` fires for that submit; the eventual success
  fires the existing `{via: 'magic_link', result: 'ok'}`. `docs_*` twins carry
  the same props. The `request_access` mint from capability 15 A8 carries
  `has_resource_name: true`; a denial mint carries none. Since 2026-09-09 each
  pick-button click also lands a SERVER row `picker_token_requested {result:
  'ok', has_drive_file_scope: true, scope_source, app_id_resolved: true,
  page: '/dashboard/approve'}` (capability 17 A14) — so for the run above,
  `count(picker_token_requested) = count(picker_opened) = 2`. The
  `approval_link_opened` row for the run carries `client: 'browser'`
  (`claude_desktop` when the link is opened inside the Claude desktop app;
  `agent` only for non-browser fetchers), with `agent_driven: false` for
  both human classes. **The built-in browser pane IS Claude desktop** — its
  UA carries `Claude/<build> Chrome/…`, so opens driven from the pane land
  as `client: 'claude_desktop'` by design; assert `browser` only from a real
  Chrome (Path B). Also expect more `approval_link_opened` rows than clicks:
  the event fires per server render of the page (RSC refreshes and
  navigations re-render it), which is why the funnel is read per
  `request_id`, never per row
- **Regression**: until 2026-09-08 `picker_cancelled` carried only `kind`, so
  cancel-then-retry was indistinguishable from cancel-and-leave, and the
  failed post-pick verification emitted nothing — the 8-second retry loop one
  launch-cohort user ran 12 times (PostHog, 2026-08-31) was only visible as
  server-side `approval_link_opened` events with no pageview

### A22: The approval sign-in wall is measurable
- Sign out of FGAC, open an approval link that CANNOT route — one with an
  invalid signature (`/dashboard/approve?a=sheets_expose&k=<any uuid>&r=x&s=bad`)
  — so Clerk redirects to sign-in, then sign in from the plain `/dashboard`
  URL (not from the redirect) so you land on a profile page. A real,
  owner-linked link would be intercepted by A23's router and land on the
  approve page instead (where `sign_in_completed` never fires); the
  unroutable link isolates the lost-context measurement. Query:
  `SELECT event, properties.client, properties.navigation, properties.action,
  properties.target_hash, properties.after_approval_wall,
  properties.approval_wall_action, properties.landing_path FROM events WHERE
  event IN ('approval_sign_in_wall','sign_in_completed') AND timestamp >= now()
  - INTERVAL 20 MINUTE ORDER BY timestamp`
- **Expected**: an `approval_sign_in_wall` row (distinct id
  `anonymous-approve-wall`) with `navigation: true`, the link's `action`, a
  16-char `target_hash` (none for `send_all`), and `client: 'claude_desktop'`
  from the built-in pane (`browser` from a real Chrome via Path B); then a
  `sign_in_completed` row with `after_approval_wall: true`,
  `approval_wall_action` equal to the link's action, `landing_path` under
  `/dashboard/agents/`, and `client` set. The `fgac_approval_wall` cookie is
  gone after the sign-in event fires. A signed-in visit to the approve page
  with the cookie present clears it without firing `sign_in_completed`. A
  non-browser fetch of the link (agent UA, `Accept: */*`) records
  `navigation: false, client: 'agent'` and still gets Clerk's 404. On a dev
  Clerk instance the first cookie-less visit is answered by Clerk's
  dev-browser handshake before middleware sees it — retry the link once
- **Why**: the redirect happens before any page code runs, so this hop had no
  row at all and the whole class (Claude desktop's in-app browser holds no
  FGAC session, so every link click from it lands here) read as "minted,
  never opened". 15 of 110 never-opened requests since 2026-09-09 were
  owners who signed in within the hour and landed on the profile page

### A23: A signed-in owner is routed back to the approval that hit the wall
- Mint a REAL approval link for the signed-in QA user (capability 15 A8,
  `request_access` for a sheet, via the MCP endpoint — the ledger row must
  exist). Sign out, open the link so it bounces to Clerk sign-in (do not sign
  in there), then sign in from the plain `/dashboard` URL — or, for the
  cross-browser case, fetch the link signed-out with curl and a browser UA
  (`Accept: text/html`, `Sec-Fetch-Dest: document`) and then visit
  `/dashboard` in a pane that is already signed in as that user. Then visit
  `/dashboard` a second time
- **Expected**: the first `/dashboard` visit lands on `/dashboard/approve?a=…`
  — the link itself, rendering the approval — and PostHog carries
  `approval_wall_recorded {recorded: true, request_id}` followed by
  `approval_wall_routed {request_id, seconds_since_wall}` for the same
  request. The second `/dashboard` visit lands on the profile page (routed
  once). A link with a bad signature records nothing (`recorded` never
  fires) and routes nowhere. A hit older than 30 minutes does not route
- **Why**: the lost-context sign-in ends on `/dashboard` (Clerk's Home URL)
  in whatever browser the person actually uses; only a server-side record
  keyed on the owner can send them back from there — the wall cookie is
  same-browser only

### A24: Link delivery is measurable per request (emailed vs agent-furnished)
- Run capability 14 A16, then query the user's events for the last hour:
  `SELECT event, properties.request_id, properties.action,
  properties.notify_status, properties.link_source, properties.link_count,
  properties.mint_count FROM events WHERE event IN ('approval_link_minted',
  'approval_link_notified','approval_link_opened') AND timestamp >= now() -
  INTERVAL 1 HOUR ORDER BY timestamp`
- **Expected**: the first two send-denial mints carry `notify_status:
  'not_due'`; the third carries `'sent'` on BOTH its rows (`send_whitelist`
  and `send_all`) with ONE `approval_link_notified {channel: 'email',
  trigger: 'repeat_mint', link_count: 2, mint_count: 3}` row on the
  `send_whitelist` request id; the fourth carries `'already_sent'` and no
  second notified row exists. The open from the emailed link carries
  `link_source: 'email'`; an open from the chat's URL carries `'agent'`. A
  capped repeat carries `'skipped_rate_capped'` and no notified row; a due
  repeat for a SECOND request within 5 minutes of the owner's last reminder
  carries `'skipped_burst'` and no notified row (one email per turn); with
  no sender key every mint carries `'disabled'`. Each sent reminder is also
  one `proxy_request {service: 'gmail', outcome: 'success'}` row under the
  sender's proxy key
- **Regression guard**: `notify_status` must be present on EVERY mint path —
  policy denials, send denials, and `request_access` — or the delivery split
  in `monitoring.md` 7.26 silently drops that path into the unlabelled bucket


### A25: The refusal that mints no link is measurable, with the refused value
- Run capability 14 A17, then query the user's events for the last hour:
  `SELECT event, properties.$mcp_tool_name, properties.denial_code,
  properties.account_requested, properties.account_refusal_count,
  properties.notify_status, properties.refusal_count, properties.tool FROM
  events WHERE event IN ('$mcp_tool_call','account_refusal_notified',
  'approval_link_minted') AND timestamp >= now() - INTERVAL 1 HOUR ORDER BY
  timestamp`
- **Expected**: the four `$mcp_tool_call` rows for the first value carry
  `outcome: 'denied_by_policy'`, `denial_code: 'account_not_permitted'`,
  `account_requested` = the value lower-cased, `account_refusal_count` 1, 2,
  3, 4 in order, and `notify_status` `not_due`, `not_due`, `sent`,
  `already_sent`; exactly ONE `account_refusal_notified {channel: 'email',
  trigger: 'account_not_permitted', tool: 'sheets_read_range',
  refusal_count: 3, usable_account_count: 1}` row, and ONE
  `proxy_request {service: 'gmail', outcome: 'success'}` row under the
  sender's key. The different value's row carries `account_refusal_count:
  1` and `notify_status: 'not_due'`. NO `approval_link_minted` row exists
  for any of them. With the sender unset every refusal carries
  `notify_status: 'disabled'` and `account_requested` is still present
- **Regression guard**: `account_requested` must be present on every
  caller-chosen `account_not_permitted` refusal — it is the only record of
  what the task passes (`monitoring.md` 7.26d); before 2026-09-16 that value
  had to be inferred from `response_chars`

### A26: SDK input-validation failures name the rejected argument
- Through the environment's MCP client, call `gmail_read` with `{"id": "x"}`
  (the key `id` in place of `messageId`), then `sheets_update_range` with
  `values` passed as the STRING `"[[1]]"` (any spreadsheetId/range — the
  SDK rejects the shape before FGAC's rule check runs), then a tool that
  does not exist (`gmail_search` with `{"query": "is:unread"}`). Each call
  returns an `isError` result whose text starts `MCP error -32602:` (since
  2026-09-23 the first two are the guided paragraph — see A29 — and the
  `message` prop below is that paragraph, not the SDK's JSON; the
  `first_issue_*` expectations are unchanged).
- Query: `SELECT properties.tool, properties.kind, properties.first_issue_path,
  properties.first_issue_code, properties.first_issue_expected,
  properties.first_issue_received, properties.sent_keys, properties.issue_count,
  properties.issues_parsed, properties.message FROM events WHERE event =
  'mcp_input_validation_failed' AND properties.environment = '<tier>' AND
  timestamp >= now() - INTERVAL 1 HOUR ORDER BY timestamp`
- **Expected**: three rows. `gmail_read`: `kind: 'invalid_arguments'`,
  `first_issue_path: 'messageId'`, `first_issue_code: 'invalid_type'`,
  `first_issue_expected: 'string'`, `first_issue_received: 'undefined'`,
  `sent_keys: ['id']`, `issues_parsed: true`, `issue_count: 1`.
  `sheets_update_range`: `first_issue_path: 'values'`,
  `first_issue_expected: 'array'`, `first_issue_received: 'string'`,
  `sent_keys` containing `values`. `gmail_search`: `kind: 'unknown_tool'`,
  `sent_keys: ['query']`, no `first_issue_*` props. Every `message` is a
  single line, at most 300 characters, and names the rejected argument (the
  word `messageId` appears in the gmail_read row's message) — never the
  argument VALUES (`x` and `[[1]]` appear nowhere in the properties).
- **Regression guard**: a `message` ending in `Invalid arguments for tool
  gmail_read: [` is the pre-2026-09-17 truncation returning — the capture
  regex has replaced `parseValidationFailure` (`monitoring.md` 7.10a).

### A29: Argument aliases and guided refusals are measurable (2026-09-23)
- Run capability 09 A13 (aliased calls) and capability 15 A10 (guided
  refusals), plus `gmail_read` with `{"query": "is:unread"}` (a wrong-tool
  shape: no alias applies, the guidance points at `gmail_list`).
- Query: `SELECT event, properties.$mcp_tool_name, properties.tool,
  properties.arg_aliases, properties.arg_alias_targets,
  properties.arg_alias_count, properties.guided, properties.first_issue_path,
  properties.first_issue_code, properties.sent_keys, properties.message
  FROM events WHERE event IN ('$mcp_tool_call', 'mcp_input_validation_failed')
  AND properties.environment = '<tier>' AND timestamp >= now() - INTERVAL 1
  HOUR ORDER BY timestamp`
- **Expected**: the aliased calls are `$mcp_tool_call` rows (outcome as the
  canonical call would have) with `arg_aliases` / `arg_alias_targets` /
  `arg_alias_count` set and NO `mcp_input_validation_failed` row for them.
  The guided refusals are `mcp_input_validation_failed` rows with `guided:
  true`, `first_issue_path: 'type'` / `first_issue_code: 'invalid_value'`
  for the `resource_type` shape (with `arg_aliases: ['resource_type',
  'resource_name']` — the aliases were applied, the enum value still
  failed) and `first_issue_path: 'messageId'` / `first_issue_code:
  'invalid_type'` / `sent_keys: ['query']` for the gmail_read shape; every
  guided `message` starts `MCP error -32602: Invalid arguments for tool`
  and contains no `"code"` (the JSON dump is gone) and no argument value.
  A26 still holds for the shapes it names (they are now guided rows: same
  `first_issue_*` props, `guided: true`).
- **Regression guard**: a `mcp_input_validation_failed` row for a
  `spreadsheet_id` call, or a guided `message` that contains
  `Input validation error`, means the pre-check stopped running before the
  SDK (`prepareToolCall`) — `scripts/test-argument-guidance.ts` first.

### A27: The pending-approvals banner is measurable end to end
- Run capability 14 A18, then query the user's events for the last hour:
  `SELECT event, properties.pending_count, properties.request_ids,
  properties.oldest_pending_s, properties.request_id, properties.action,
  properties.link_source FROM events WHERE event IN
  ('approval_banner_shown','approval_banner_clicked','approval_link_opened',
  'approval_link_approved','approval_banner_dismissed') AND timestamp >= now()
  - INTERVAL 1 HOUR ORDER BY timestamp`
- **Expected**: an `approval_banner_shown` row per dashboard render that had
  something pending, with `pending_count` matching the items shown,
  `request_ids` listing them, and `oldest_pending_s` a small number; one
  `approval_banner_clicked {request_id, action, pending_count}` for the
  "Review" click; the approve page's `approval_link_opened` on the same
  `request_id` carries `link_source: 'banner'` (an open from the agent's URL
  still says `'agent'`, from the reminder email `'email'`); the approval is
  the usual `approval_link_approved`; the "Dismiss" click is one
  `approval_banner_dismissed {request_id, action}` and the next dashboard
  render's `approval_banner_shown` (if any) no longer lists that id — until
  the re-mint in A18 brings it back. A dashboard render with nothing pending
  emits no banner row at all
- **Why**: `monitoring.md` 7.25 judges the banner on requests opened via it
  out of the never-opened pool, and on the approved share after a banner
  open; without `link_source: 'banner'` those opens would be counted as the
  agent's URL working

### A28: The pricing fake door is measurable per plan
- In the built-in browser, open `/pricing` on the environment under test
  signed out. Toggle the interval to Annual, click **Get Pro**, then click
  **Sign up free** in the dialog (FGAC's `/sign-in` page opens — go back, do not
  complete it), click **Contact sales**, fill the form with a QA address,
  pick a team size and one need, and press **Send** (type the address —
  the field capture is part of the assertion). Then sign in as
  `USER_A`, return to `/pricing`, click
  **Upgrade to Pro** and press **Count me in**. (Signed out, **Start for free**
  is also a real Clerk sign-up — its click is enough for the click event.)
- Query: `SELECT event, properties.plan, properties.interval,
  properties.signed_in, properties.pricing_variant,
  properties.cta_location FROM events WHERE (event LIKE 'pricing_%' OR
  event = 'sign_up_started') AND properties.environment = '<env>' AND
  timestamp >= now() - INTERVAL 1 HOUR ORDER BY timestamp`
- **Expected**: one `pricing_interval_toggled {interval: 'annual'}`; a
  `pricing_plan_clicked {plan: 'pro', interval: 'annual', signed_in:
  false}` followed by `sign_up_started {cta_location: 'pricing_pro'}` and
  NO `pricing_interest_submitted` (signed-out visitors are never asked for
  an email); one `pricing_plan_clicked {plan: 'enterprise', interval:
  'contract'}` followed by at least one `pricing_sales_form_field {field:
  'email', value: '<the typed address>'}`, one `{field: 'team_size'}` and
  one `{field: 'needs'}`, then `pricing_interest_submitted {plan:
  'enterprise', interval: 'contract', signed_in: false, team_size: '<the
  bucket>', needs: ['<the need>']}` and a server `sales_lead_emailed
  {status: 'disabled', source: 'pricing'}` on local/preview (the sender
  vars are Production-only; on production `status: 'sent'` and the QA
  address receives a confirmation with the sales inbox in Cc); then `pricing_plan_clicked {plan: 'pro', signed_in: true}`
  and `pricing_interest_submitted {plan: 'pro', signed_in: true}`. Every
  row carries `pricing_variant` (`v3-2026-09` today). The signed-out
  submitter's person carries `pricing_interest_plan = 'enterprise'` and the
  submitted `email`; `USER_A`'s person carries `pricing_interest_plan =
  'pro'`. Re-open Contact sales, type a company name, close with Escape:
  one `pricing_sales_form_abandoned {fields_filled: ['email','company']}`
  (the email is prefilled when signed in). No new rows appear
  in any application table — the door writes to PostHog only.
- **Regression guard**: `pricing_plan_clicked` must fire BEFORE the dialog
  opens (it is the click-through measure; the dialog can be dismissed), and
  a signed-out click on **Start for free** must still emit `sign_up_started
  {cta_location: 'pricing_free'}` so the sign-up funnel keeps counting
  pricing-page sign-ups

### A32: The dead-grant owner notice is measurable, captured for the owner
- Run capability 18 A13 (both legs), then query the last hour:
  `SELECT event, distinct_id, properties.$mcp_tool_name, properties.denial_code,
  properties.google_token_error, properties.account_delegated,
  properties.notify_status, properties.grant_failure_count,
  properties.grant_days_dead, properties.trigger, properties.reason,
  properties.cc_delegate, properties.failure_count,
  properties.days_dead FROM events WHERE event IN ('$mcp_tool_call',
  'google_grant_dead_notified','google_token_fetch_failed') AND timestamp >=
  now() - INTERVAL 1 HOUR ORDER BY timestamp`
- **Expected**: every refused `$mcp_tool_call` carries `outcome:
  'denied_by_policy'`, `denial_code: 'google_token_unavailable'`,
  `google_token_error` the class, `grant_failure_count` 1, 2, 3 … in order
  across BOTH legs (one ledger row per owner + mailbox), `grant_days_dead: 0`,
  and `notify_status` `sent` on the first refusal of the day then
  `already_sent` on every later one — including the delegated leg's first
  refusal when the own-mailbox leg ran first. Exactly ONE
  `google_grant_dead_notified` row for the owner + mailbox, whose
  `distinct_id` is the mailbox OWNER's Clerk id (the same person as the
  `google_token_fetch_failed` rows of the own-mailbox leg, and NOT the key
  owner of the delegated leg), with `channel: 'email'`, `trigger:
  'first_failure'`, `reason` the class, `failure_count: 1`, `days_dead: 0`,
  `via: 'mcp'`, and `account_delegated` / `cc_delegate`
  true exactly when the delegated leg produced it. ONE `proxy_request
  {service: 'gmail', outcome: 'success'}` row under the sender's key. Five
  `list_accounts` calls on the dead account add NO `google_token_fetch_failed`
  rows and NO `google_grant_dead_notified` rows (quiet probes). With the
  sender unset every refusal carries `notify_status: 'disabled'` and the
  `grant_failure_count` still climbs
- **Regression guard**: a `google_grant_dead_notified` row whose
  `distinct_id` is the key owner on a delegated leg means the notice went to
  the wrong person — the delegate cannot open the owner-bound link
  (`monitoring.md` 7.30)

### A30: The scope-missing owner notice is measurable, joins to the refusal's scope
- Run capability 18 A14 (own-mailbox and delegated legs, drive.file
  fixture), then query the last hour:
  `SELECT event, distinct_id, properties.$mcp_tool_name, properties.denial_code,
  properties.google_scope_missing, properties.account_delegated,
  properties.notify_status, properties.grant_failure_count,
  properties.grant_days_dead, properties.trigger, properties.reason,
  properties.missing_scope, properties.scope, properties.cc_delegate,
  properties.failure_count, properties.days_dead FROM events WHERE event IN
  ('$mcp_tool_call', 'google_grant_dead_notified', 'google_scope_missing') AND
  timestamp >= now() - INTERVAL 1 HOUR ORDER BY timestamp`
- **Expected**: every refused `$mcp_tool_call` carries `outcome:
  'denied_by_policy'`, `denial_code: 'drive_file_scope_missing'`,
  `google_scope_missing: true`, `grant_failure_count` 1, 2, 3 … in order
  across BOTH legs, `grant_days_dead: 0`, and `notify_status` `sent` on the
  first refusal then `already_sent` on every later one (the delegated leg's
  first included when the own-mailbox leg ran first). Each refusal has its
  `google_scope_missing {scope: 'drive_file', via: 'mcp'}` twin, unchanged.
  Exactly ONE `google_grant_dead_notified` row for the owner + mailbox, whose
  `distinct_id` is the mailbox OWNER's Clerk id (not the key owner of the
  delegated leg), with `channel: 'email'`, `trigger: 'scope_missing'`,
  `reason: 'drive_file_scope_missing'`, `missing_scope: 'drive_file'` (equal
  to the twin event's `scope`), `failure_count: 1`, `days_dead: 0`, `via:
  'mcp'`, and `account_delegated` / `cc_delegate` true exactly when the
  delegated leg produced it. ONE `proxy_request {service: 'gmail', outcome:
  'success'}` row under the sender's key. Five `list_accounts` calls add NO
  `google_scope_missing` rows and NO `google_grant_dead_notified` rows (quiet
  probes). A successful `gmail_list` on the same account carries no
  `notify_status`. With the sender unset every refusal carries
  `notify_status: 'disabled'` and `grant_failure_count` still climbs
- **Class change** (18 A14's class-change leg): a second
  `google_grant_dead_notified` row for the same owner + mailbox inside 14 d
  is expected exactly when its `trigger` differs from the first's
  (`first_failure` → `scope_missing` or the reverse); two rows with the same
  `trigger` inside 14 d are a regression (monitoring.md 7.30a FLAG)
- **Regression guard**: the volume watch (monitoring.md 7.30d, daily review
  0.8) counts `google_grant_dead_notified` by name — a scope notice captured
  under any OTHER event name escapes the spam watch and is a defect

### A31: Clerk sign-in and handshake redirects are measurable per hop
- Signed out of FGAC (a browser with no FGAC session, or sign out via the
  dashboard's user menu), document-navigate to `/dashboard` on the
  environment under test and let it land wherever Clerk sends it — do NOT
  sign in from that page. Then sign in from the plain `/dashboard` URL (the
  usual QA account switch) and, once the dashboard renders, navigate to
  `/dashboard` again. Query, with `<env>` the environment under test
  (`development` for localhost, `preview`, `production`):
  `SELECT timestamp, distinct_id, properties.kind, properties.path,
  properties.navigation, properties.reason, properties.auth_status,
  properties.bounce_count, properties.bounce_id, properties.client_hash,
  properties.browser_key, properties.has_session_cookie,
  properties.has_client_cookie, properties.client FROM events WHERE event =
  'clerk_auth_redirect' AND properties.environment = '<env>' AND timestamp >=
  now() - INTERVAL 20 MINUTE ORDER BY timestamp`
- **Expected**: exactly ONE row with `kind: 'sign_in'`, `path: '/dashboard'`,
  `navigation: true` for the signed-out navigation, distinct id
  `anonymous-clerk-redirect`, `bounce_count` 1 (or the next number if the
  browser took a handshake hop first, see below), `client_hash` either absent
  or a 16-character string — never a cookie value — and `browser_key` set; and
  NO new rows at all for the two signed-in navigations (the query's newest
  row predates the sign-in). Dev-instance note (localhost and previews): a
  browser that has never met this Clerk dev instance takes ONE `kind:
  'handshake'`, `reason: 'dev-browser-missing'` row before the `sign_in` row —
  count `sign_in` rows, not all rows; production has no such hop. A second
  signed-out `/dashboard` navigation within five minutes from the same browser
  adds a second `sign_in` row with the same `bounce_id` and `bounce_count` one
  higher (the loop counter), so run the signed-out leg once
- **Why**: on 2026-09-21 a browser bounced between `/dashboard` and Clerk's
  sign-in for minutes, the server printed Clerk's "infinite redirect loop"
  warning dozens of times, and PostHog had no row for any of it. This event is
  the only per-hop signal; `monitoring.md` 7.31 reads it (production only) and
  the alert on `bounce_count >= 5` depends on the count being one per hop

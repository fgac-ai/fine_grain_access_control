# Capability: Drive Tree Access on the Full `drive` Scope (feature-flagged)

> Plan: `docs/implementation_plans/claude_google-drive-permissions-ux-427163_v1.md`.
> Supersedes the draft `21_drive_folder_rules.md` from PR #152 (the UX approved on
> 2026-09-30 changed two of its rules: the nearest setting wins in both
> directions, and there is no depth cap). It lives in `capabilities/drafts/` so
> `scripts/qa-coverage-check.ts` does not demand these assertions from today's
> runs while the feature is flag-off in production; it moves up to
> `capabilities/22_drive_tree_access.md` when the flag goes to beta, and the
> four `agents/` runbooks gain a section then.

## Overview
With the full `drive` OAuth scope, Google stops gating access inside a user's
Drive and FGAC's engine becomes the only gate. Behind the feature flag, a
profile gets a **default** for every Drive file — Read everything (the
default), Read & write everything, or Only files I allow — and any folder,
file, shared drive, or one of the two pseudo-roots (Shared with me, Shared
drives) can carry a **setting**: Read, Write (Read & write) or Block. A file's
effective access is the **nearest setting on its lineage** (the file itself,
then its folder, its folder's folder, … up to the root); with none, the default
applies. Nearest wins in both directions. Blocked files are invisible (reads
denied, listings withhold them). Legacy per-file rules (Picker, approval links,
agent-created files) are honoured as file-level settings.

## Feature flag and per-user gate
Two conditions must BOTH hold for the engine to apply to a call:
* The PostHog feature flag `drive_tree` is on for the user (a release
  condition on the person property `email`, or on the Clerk id as distinct
  id). People are added and removed in PostHog, no deploy; the verdict is
  cached per user for 60 s and fails closed. Env overrides for local dev and
  CI only: `FGAC_DRIVE_TREE=1` (everyone) or `FGAC_DRIVE_TREE_USERS` (Clerk
  ids and/or emails) — the `fgac-dev-drive-tree` launch configuration sets
  the first, so local QA never depends on PostHog.
* The calling user's live Google token carries
  `https://www.googleapis.com/auth/drive` (tokeninfo decides, never Clerk's
  record).

The `drive` scope is requested only for flagged users: by the profile page's
"Enable full Drive access" card (in-place `reauthorize`, consent prompt) and
by the nav UserButton's connect-account scopes (via `/api/drive/flag`).

## Pre-requisites
* `/qa-setup` complete; dev server started with `fgac-dev-drive-tree`; USER_A
  signed in on the dashboard, Default Profile selected.
* Drive fixtures owned by USER_A, created in the Drive/Docs web UI (never
  through FGAC, never picked in the Picker); names below, ids in the runner's
  local notes only:

  ```
  Test Folder A/
    DinA                      (Google Doc)
    Test Folder B/
      CinBinA                 (Google Doc)
      Test Folder C/
        Test Folder D/
          DeepInD             (Google Doc — 4 levels below A)
  Test Folder K/
    K                         (Google Doc)
  S-unpicked                  (Google Sheet, My Drive root)
  ```
* The Default Profile's bearer / `sk_proxy_` key.
* Restore USER_A's narrow grant at the end (A20).

## Assertions

### A1: Flag off → legacy behaviour is unchanged (one deliberate, non-gated copy change)
- Known and intended difference from the pre-branch build, for EVERY account:
  the "Suggested wording to relay" line in linked denials now says what is being
  approved — "FGAC needs your approval for spreadsheet <id> before I can
  continue: <link> — …" (the file's title when the denial knows it) instead of
  "FGAC is blocking this until you approve it here: <link> — …". Everything
  else in the denial (header, link, signed-in-as line, IMPORTANT block) is
  identical. Verified on the preview as USER_B, 2026-10-03.
- Start the server with `fgac-dev` (flag unset). Load the Default Profile page;
  call `sheets_read_range` on `S-unpicked`.
- **Expected**: The three per-kind cards render, no "Google Drive access"
  card, no "Enable full Drive access" card; `/api/drive/children` answers 404;
  the call is denied `sheets_not_exposed` with the capability 09 approval link;
  `get_my_permissions.defaults` has the per-kind lines and no `drive` entry.

### A2: Flag on, token still `drive.file` → legacy cards plus the enable card; nothing else changes
- Start with `fgac-dev-drive-tree`; load the profile page before widening.
- **Expected**: "Google Drive access (Beta)" card with **Enable full Drive
  access** ABOVE the unchanged per-kind cards; the same `sheets_not_exposed`
  denial as A1; `/api/drive/children` answers 403 `drive_scope_missing`.

### A3: Enable full Drive access widens the grant in place; the tree card takes over
- Click **Enable full Drive access**, complete Google consent (the added line
  reads "See, edit, create, and delete all of your Google Drive files").
- **Expected**: Return to the profile URL (usually straight onto the
  **Google Drive access** card; "Confirming Google permissions…" only when
  the return render did not yet see the scope), the `?drive_scope=1` query
  stripped; the **Google Drive access** card (quick options, My Drive
  expanded, Shared with me, Shared drives) WITHOUT the per-kind cards;
  `GET /api/auth/google-picker-token` reports the token carrying
  `…/auth/drive`; the Clerk external account stays `verified`.
  Events: `drive_scope_enable_started`, `drive_scope_enable_returned`
  {`scope_seen_by_server`}, and EXACTLY ONE server-side
  `drive_scope_enabled` {`surface: 'dashboard'`, `return_leg: true`} — a
  reload or a second tab adds none. Re-enabling after a loss: one
  `drive_scope_lost`, then `drive_scope_enabled {reenable: true}`.

### A4: Default read-everything: reads work on never-picked files, writes deny with the write link
- Default Profile, no settings. `sheets_read_range` on `S-unpicked`,
  `docs_read_document` on `K`; then `sheets_update_range` on `S-unpicked` and
  `docs_edit` on `K`.
- **Expected**: Both reads succeed with `drive_tree: true`,
  `rule_match_level: 'default'`. Both writes denied `denial_code:
  'drive_read_only'`; the text names the file and "the profile's default (Read
  everything)" and carries ONE approval link whose page offers write access
  to that file. Nothing changed at Google.

### A5: A folder setting is inherited to any depth, and the tree shows the chain
- On the card, search "Test Folder A", set it to **Write**. Then `docs_edit`
  on `DinA`, `CinBinA` and `DeepInD`; revert each.
- **Expected**: All three succeed (`rule_match_level: 'folder'`,
  `lineage_hops` 1, 2, 4). On the card, opening Test Folder D shows the
  breadcrumb My Drive › Test Folder A › Test Folder B › Test Folder C › Test
  Folder D with a solid Read & write pill on Test Folder A only, and the strip
  "Everything in Test Folder D inherits Read & write from Test Folder A, 4
  levels up". Each row's effective pill is dashed with "from Test Folder A".

### A6: Nearest wins, both directions
- With A5's setting: set `CinBinA` to **Read** (file inside a Write folder);
  set Test Folder B to **Block** and `DeepInD` to **Write** (file inside a
  Blocked folder).
- **Expected**: `docs_edit` on `CinBinA` denied `drive_read_only` with
  `rule_match_level: 'file'`; `docs_read_document` on `DeepInD`'s sibling
  `CinBinA`… (read still allowed, Read setting). `docs_edit` on `DeepInD`
  succeeds (`rule_match_level: 'file'`) although Test Folder B is Blocked;
  `docs_read_document` on `CinBinA` with Block on B: allowed? No — `CinBinA`'s
  own Read setting is nearer than B's Block, so the read succeeds; a file in B
  with NO setting (create `NoSetInB` for this) is denied `drive_blocked`.
  Remove the three settings afterwards.

### A7: Blocked files are invisible: reads, listings, search
- Set Test Folder K to **Block**. `docs_read_document` on `K`; raw
  `google_api_get drive/v3/files?q='<K folder id>' in parents`; raw
  `drive/v3/files?q=name contains 'K'`.
- **Expected**: The read is denied `drive_blocked` ("blocked files are
  invisible to the agent, reads included"); the folder listing returns no
  files and `withheld: 1`; the search listing omits `K` and reports
  `withheld` ≥ 1; the REST proxy `GET /api/proxy/drive/v3/files?q=…` returns
  the same filtered body. `$mcp_tool_call` rows carry `drive_list_total` and
  `drive_list_withheld`. Remove the setting afterwards.

### A8: Only files I allow
- Quick option **Only files I allow**; no settings. `sheets_read_range` on
  `S-unpicked`; then set `S-unpicked` to **Read** on the card and repeat.
- **Expected**: First denied `sheets_not_exposed` (so the ordinary expose link
  applies), text names the default "Only files I allow"; after the setting the
  read succeeds with `rule_match_level: 'file'`. The card shows every other row
  greyed with a dashed Blocked pill "default: Only files I allow". Restore
  **Read everything**.

### A9: Read & write everything + the warning strip
- Quick option **Read & write everything**. `docs_edit` on `K`.
- **Expected**: Succeeds (`rule_match_level: 'default'`); the card shows the
  warning strip ("…including files other people shared with you…"). Restore
  **Read everything**.

### A10: Shared roots inherit the default and can be set
- With Read everything, set **Shared with me** to **Block**. Pick a file
  another account shared with USER_A (USER_B shares one doc for the run) and
  `docs_read_document` it; then set Shared with me back to Inherit.
- **Expected**: Denied `drive_blocked` with `rule_match_level:
  'shared_with_me'`; after Inherit the read succeeds (`'default'`).

### A11: Legacy per-file rules are file-level settings; a tree setting on the same node outranks them
- Expose `S-unpicked` through the Picker as Read Only (legacy `sheet_read`
  rule) on a flag-off server, then switch to the flag-on server with Read &
  write everything.
- **Expected**: `sheets_update_range` on `S-unpicked` denied `drive_read_only`
  with `rule_match_level: 'file'` (the legacy rule is nearer than the default);
  the card marks the row "per-file rule". Setting the row to **Write** on the
  card makes the write succeed; Inherit returns to the legacy rule's Read.

### A12: Search finds folders and files with their paths; Open folder and Show in tree
- Type "Test Folder" in the card's search.
- **Expected**: Folder results first; each result shows its path (My Drive ›
  Test Folder A › …), the effective pill and the Setting control; "Open folder"
  opens the folder view with the breadcrumb chain; "Show in tree" clears the
  search and expands the tree down to the node.

### A13: get_my_permissions describes the posture
- Call `get_my_permissions` with A5's setting in place.
- **Expected**: `defaults.drive` starts with "READ EVERYTHING — this profile's
  default for every file …", mentions nearest-wins and that blocked files are
  invisible, and counts 1 setting; the rules list carries the Test Folder A
  rule with `nodeId`, `nodeKind: 'folder'`, `resourceName` and `covers`.

### A14: Agent-created files are Read & write for the key; a file created inside a Blocked folder is still the agent's
- With Test Folder K Blocked, raw `POST drive/v3/files {name, mimeType: sheet,
  parents:[K folder]}`, then `sheets_update_range` on the new file.
- **Expected**: The create succeeds and the auto-grant file rule is written
  (PR #143 behaviour); the write succeeds with `rule_match_level: 'file'`
  (the file-level auto-grant is nearer than the folder Block). Trash the
  fixture via `PATCH` (allowed by its own file rule). Remove the setting.

### A15: REST proxy parity
- Repeat A4 (read ok, write denied) and A5's `DinA` write through the proxy
  with the Default Profile's `sk_proxy_` key
  (`/api/proxy/v1/documents/<id>:batchUpdate`).
- **Expected**: Identical outcomes; denial bodies carry the same text as the
  MCP path minus the leading emoji; the `proxy_request` event's
  `error_status` is `drive_read_only` on the denial.

### A16: Delegated mailboxes stay on the legacy path
- With USER_B delegated to USER_A, call `sheets_read_range` on a never-picked
  USER_B sheet with `account: <USER_B>`.
- **Expected**: `sheets_not_exposed` (legacy per-file path); no `drive_tree`
  property on the event.

### A17: Lineage failures fail closed
- `docs_read_document` on a well-formed id that does not exist.
- **Expected**: 🚫 "Google Drive reports no file … visible to this Google
  account", `denial_code: 'file_not_found'`, no approval link minted.

### A18: Settings persist per profile and survive reload; Clear overrides
- Make three settings on the Default Profile; reload; switch to a second
  profile; back; click **Clear overrides (3)**.
- **Expected**: The settings re-render from the server after reload; the
  second profile shows none of them (and its own default); Clear removes the
  three, the count reads 0, `drive_tree_settings_cleared{count: 3}` captured.

### A19: Analytics
- Query `$mcp_tool_call` for the run.
- **Expected**: Every engine-gated call has `drive_tree: true`,
  `rule_match_level` ∈ {file, folder, shared_drive, shared_with_me,
  shared_drives, default}, `lineage_hops`, `lineage_cache_hit`,
  `drive_default`, `file_mime_type`; denials use `drive_blocked` /
  `drive_read_only` / `<service>_not_exposed` / `file_not_found` /
  `lineage_unavailable`. Dashboard: `drive_tree_default_changed`,
  `drive_tree_setting_changed{node_kind, access}`, `drive_tree_settings_cleared`.

### A20: Removing the `drive` scope returns the user to the enable card with the flag still on
- Google account permissions → Remove access for the dev app → dashboard
  **Reconnect Google** (narrow consent). Reload the profile page.
- **Expected**: tokeninfo shows `drive.file` + Gmail only; the enable card and
  the per-kind cards are back; A1's call denies `sheets_not_exposed`. This is
  also the mandatory restore step for the QA baseline.

### A21: No unfiltered discovery path leaks a Blocked file
Added 2026-10-03 after an adversarial review found that only the exact path
`drive/v3/files` was filtered. Keep Test Folder K (and a file `K1` inside it)
**Blocked** for this run.
- Raw `google_api_get` on each of: `drive/v3/files/?q=name contains 'K1'`
  (trailing slash), `drive/v2/files?q=title contains 'K1'`,
  `drive/v3/changes?pageToken=<startPageToken>`, `drive/v2/changes`,
  `drive/v2/files/<K folder id>/children`, `drive/v3/teamdrives`, and
  `drive/v2/files/<K1 id>?alt=media`. Repeat the first four through the REST
  proxy (`/api/proxy/drive/...`) with the Default Profile's `sk_proxy_` key.
- **Expected**: the trailing-slash listing is the filtered listing (no `K1`,
  `withheld` ≥ 1); changes, v2 lists, v2 children and teamdrives are refused
  (🚫 on MCP, 403 on the proxy) with text pointing at `GET drive/v3/files`,
  `denial_code: drive_discovery_unfiltered`; the v2 `alt=media` read is
  denied `drive_blocked` exactly like the v3 read. `drive/v3/about` and
  `drive/v3/changes/startPageToken` still answer normally. No response body
  anywhere contains `K1`'s name.
- Set one shared drive to **Block** (if the QA account has one): `GET
  drive/v3/drives` omits it with `withheld: 1`, and `GET drive/v3/drives/<id>`
  is denied `drive_blocked` without returning its name.

### A22: A full-scope token outside the engine fails closed
- Precondition: USER_A (flagged) holds the full `drive` scope (tokeninfo
  shows `.../auth/drive`) and delegates their mailbox to USER_B. Using a
  USER_B key that reaches USER_A's mailbox:
  1. `google_api_get` `drive/v3/files` with `account: <USER_A>`;
  2. `google_api_get` `drive/v3/files/<id>?alt=media` on a USER_A PDF or
     image no rule names, with `account: <USER_A>`.
- **Expected**: both 🚫 with `denial_code: 'drive_full_scope_unconfined'` and
  `drive_scope_unconfined: true` (call 2 also `drive_file_gate: 'unconfined'`);
  no file names or bytes in the response. A USER_A Sheet exposed to the key
  by a per-file rule still reads normally. Before 2026-10-03 call 1 listed
  USER_A's whole Drive and call 2 returned the file (`mime_other`).
- Same refusal on USER_A's OWN mailbox if USER_A is removed from the flag
  while still holding the full scope; on the REST proxy that case answers
  `GET /api/proxy/drive/v3/files` 403 (`error_status`
  `drive_full_scope_unconfined`, `denial_code` the same). The proxy has no delegated-mailbox path; a no-rule non-Sheets/Docs/Slides file read through the proxy with that token is refused the same way (`denial_code: drive_full_scope_unconfined`).

### A23: Every file the agent creates stays writable for it — non-Google kinds and both surfaces
Regression for 2026-10-03: agent-created text/PDF/binary files fell to the
profile default (Read) and a later rename/update was refused as Read-only.
Run with the Default Profile's Drive default on **Read everything** and no
folder settings.
- **MCP**: `google_api_modify` `POST upload/drive/v3/files?uploadType=media`
  (body: a short string; `Content-Type` text/plain) and `POST drive/v3/files
  {name: "qa-a21-meta.txt", mimeType: "text/plain"}`; then `PATCH
  drive/v3/files/<id> {name: "<name>-renamed"}` on each.
- **REST proxy** (`sk_proxy_` key): `POST /api/proxy/drive/v3/files`
  (metadata), `POST /api/proxy/upload/drive/v3/files?uploadType=media`, and a
  resumable upload — `POST /api/proxy/upload/drive/v3/files?uploadType=resumable`
  with `{name: "qa-a21-resumable.txt"}`, then PUT the bytes to the returned
  `Location` session URI (direct to Google); then `PATCH
  /api/proxy/drive/v3/files/<id>` rename on all three. The resumable file's id
  is the one FGAC injected (read it from the PUT's response body).
- **Expected**: every create succeeds and every rename returns 200 (not 403
  "Read-only … by the profile's default"). A `service: 'drive'`,
  `drive_read_write`, `target_kind: 'file'` rule assigned to the key exists for
  each new id (read-only DB query or the profile's tree card, where the file
  shows **Read & write** set on the file itself). MCP renames carry
  `rule_match_level: 'file'`; the MCP creates carry
  `drive_tree_auto_granted: true`; each proxy create fires
  `drive_file_auto_granted{via: 'rest_proxy'}`. A control file the agent did
  NOT create (any never-picked file) still denies the rename as Read-only.
  Trash the fixtures via `PATCH {trashed: true}` (allowed by their own rules).

## Out of scope for this capability
* Google verification / CASA for the restricted scope (user action).
* Shared-drive fixtures (the QA accounts cannot create one; the
  `shared_drive` level is covered by `scripts/test-drive-tree-access.ts`).
* Sharing-requires-send parity and a typed `drive_list_files` tool (plan v7
  §3, later train).

### A24: A REST copy is a read of its source under the engine too
Regression for 2026-10-05: the REST proxy's tree branch counted
`POST drive/v3/files/{id}/copy` as a WRITE on the source, so under the
**Read everything** default every copy was refused as Read-only while the MCP
`drive_copy` (which needs only Read on the source) succeeded.
- With the default on **Read everything**: `POST /api/proxy/drive/v3/files/<any
  readable file>/copy` `{"name":"qa-a22-copy"}`; then `PATCH
  /api/proxy/drive/v3/files/<copy id>` rename. Then set the source to
  **Blocked** and copy it again.
- **Expected**: the first copy 200 and the rename 200 (the copy carries its
  own file-level Read & write setting, A21); `proxy_request` carries
  `drive_file_gate: 'tree'`. The Blocked source's copy is 403 and no file is
  created. Restore the source's setting to inherit; trash the copy.

### A25: The override count is what Clear overrides removes; the agent's own files are neither
Regression for 2026-10-05 (PR #185 preview): the card header read "Read
everything · 0 overrides" while two agent-created files (`qa-a22-copy
renamed`, `qa-a22-source`) showed **Write** set on themselves. Overrides now
mean the settings the user made on the card, which is exactly what **Clear
overrides** removes. Agent-created auto-grants (rule name `Agent-created: …`,
any kind) and legacy per-file rules (Picker, approval links) are counted
apart, and Clear keeps them. A user setting on an agent's file outranks the
auto-grant without deleting it.
- With the default on **Read everything** and no folder settings: have the
  agent create one Google Doc (`POST v1/documents`) and one text file (`POST
  drive/v3/files {name: "qa-a23-agent.txt", mimeType: "text/plain"}`). Reload
  the card.
- **Expected**: header `Read everything · 0 overrides`, **Clear overrides
  (0)** disabled, and the line under the title reads "Not counted as
  overrides, and kept by Clear overrides: 2 files the agent created …". Both
  rows carry a **created by agent** tag (not "per-file rule") and a **Read &
  write** "Set here" pill.
- Set Test Folder A to **Write**, one never-picked file to **Blocked**, and the
  agent's text file to **Read**. Reload; call `get_my_permissions`; then
  `PATCH drive/v3/files/<text id> {name: "qa-a23-agent-renamed.txt"}`.
- **Expected**: header `· 3 overrides`; the kept line says "1 file the agent
  created" (the text file is now the user's override); the text file's
  setting control shows **Read**. `defaults.drive` says "3 folder/file
  setting(s) made by the user". The rename is denied `drive_read_only` with
  `rule_match_level: 'file'` (the user's Read outranks the auto-grant).
- Click **Clear overrides (3)**; repeat the rename; `docs_edit` the Doc.
- **Expected**: header `· 0 overrides`, kept line back to "2 files the agent
  created"; Test Folder A and the Blocked file inherit again; the text file is
  **Read & write** again from its own grant, so the rename and the `docs_edit`
  both succeed with `rule_match_level: 'file'`.
  `drive_tree_settings_cleared{count: 3}` is captured. Reload: the same state
  renders from the server. Trash both fixtures.

### A26: "Show only items with a setting" shows every one, loaded or not
Regression for 2026-12-26: the filter only looked at folders the card had
loaded, and each folder stopped at its first 100 items, so files with a rule
were missing from it.
- Have settings on: a file several folders deep, a file directly in My Drive, an
  agent-created file, a folder, and a file that is then moved to the trash.
  Reload the card and tick the filter **without expanding anything**.
- **Expected**: each of the first four appears under its full folder path, with
  its own pill and tag; items without a setting appear only as folders on the
  way; the trashed file is named in the "Not shown" line. Collapsing a folder
  hides what is inside it. Setting a listed file to **Inherit** removes its row.
  Unticking restores the normal tree.

### A27: A folder loads past its first 100 items
- Open a folder holding more than 100 items, in the tree and in folder view.
- **Expected**: every item is listed once, in name order, without a click (a
  **Load more** row appears only past 1,000).

# Drive card: the filter shows every item with a setting

## Problem
"Show only items with a setting" walked only the folders the card had already
loaded, and a folder never loaded past Drive's first page of 100 items. Rules
kept working, but files with one could be missing from the card.

## Change
- `GET /api/drive/nodes?ids=` returns up to 25 nodes with their folder paths,
  read with the signed-in user's own Google token, behind the same flag and scope
  gate as the other Drive routes. Ids that are deleted, trashed or invisible to
  that account come back as unavailable; other failures as retryable.
- The filter looks up every id that has a setting and builds its own tree
  (`src/lib/driveSettingTree.ts`). It no longer depends on loaded folders.
- A folder loads page by page up to 1,000 items, then offers **Load more**.

No rule, access decision, schema or agent-facing path changes: display only.

## Limits
- Each profile lists only the rules that apply to it.
- A file in another account's Drive is named as "not shown", since the lookup
  uses the signed-in user's own Google access.
- Only users on the Drive beta see this card.

## Validation (local build, 2026-12-27)
- `scripts/test-drive-setting-tree.ts`, type check and lint pass; the full `mcp:lint`
  suite passed on the first commit.
- Draft capability 22, A26, A27, A12 and the first check of A25 pass live. A 108-file
  folder listed every file once; a filter over about 120 settings showed all of them.
- After the review follow-up: nested paths, a setting changed during the lookup, Show in
  tree on a collapsed folder, and rapid toggling of a 106-file folder pass live.
- The new route refused requests without a session, more than 25 ids, and odd ids safely.
- Not tested: shared drives, a preview deployment.

## Known and left alone
- About 120 settings take around 7 seconds to look up; rows appear as they arrive.
- Restored files need a page reload; files more than 25 folders deep read as a failed
  lookup; rules saved without a name show "Unnamed item".

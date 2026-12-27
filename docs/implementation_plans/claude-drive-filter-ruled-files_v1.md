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

## Validation
`scripts/test-drive-setting-tree.ts` (in `mcp:lint`), then draft capability 22,
A26 and A27, on a local build.

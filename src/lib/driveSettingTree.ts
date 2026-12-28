/**
 * The Drive card's "Show only items with a setting" view, as rows.
 *
 * It is built from the settings themselves: each node that has one was looked
 * up in Drive with its path, so nothing depends on which folders the card has
 * loaded or opened. Pure, so scripts/test-drive-setting-tree.ts can drive it.
 */
import type { DriveNodeKind, LineageNode } from './driveTreeAccess';

export interface PlacedNode {
  id: string;
  name: string;
  kind: DriveNodeKind;
  /** root … parent. */
  path?: LineageNode[];
}

export interface SettingTreeRow<N> {
  node: N;
  depth: number;
  /** Something with a setting sits inside it, so the row can be collapsed. */
  hasInside: boolean;
}

/**
 * Every node with a setting, under its folders, in tree order. `roots` come
 * first and in their own order; a node whose path reaches none of them sits at
 * the top level. Nothing inside a `collapsed` node is listed.
 */
export function settingTreeRows<N extends PlacedNode>(
  roots: N[],
  found: N[],
  hasSetting: (id: string) => boolean,
  collapsed: ReadonlySet<string>,
): SettingTreeRow<N>[] {
  const nodes = new Map<string, N>();
  const inside = new Map<string, Set<string>>();
  const topIds = new Set<string>(roots.map(r => r.id));
  const kept = found.filter(n => hasSetting(n.id));
  for (const n of kept) {
    // Each folder keeps its own path, which is what its access is worked out from.
    (n.path ?? []).forEach((a, i, path) => nodes.set(a.id, { id: a.id, name: a.name, kind: a.kind, path: path.slice(0, i) } as N));
  }
  // The looked-up and root nodes carry more detail than a path entry does.
  for (const n of [...kept, ...roots]) nodes.set(n.id, n);
  for (const n of kept) {
    const chain = [...(n.path ?? []).map(a => a.id), n.id];
    if (!topIds.has(chain[0])) topIds.add(chain[0]);
    for (let i = 1; i < chain.length; i++) {
      const siblings = inside.get(chain[i - 1]) ?? new Set<string>();
      inside.set(chain[i - 1], siblings.add(chain[i]));
    }
  }

  const rows: SettingTreeRow<N>[] = [];
  const seen = new Set<string>();
  const byFolderThenName = (a: N, b: N) =>
    Number(a.kind === 'file') - Number(b.kind === 'file') || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  const walk = (id: string, depth: number) => {
    const node = nodes.get(id);
    const hasInside = (inside.get(id)?.size ?? 0) > 0;
    if (!node || seen.has(id) || !(hasInside || hasSetting(id))) return;
    seen.add(id);
    rows.push({ node, depth, hasInside });
    if (collapsed.has(id)) return;
    [...(inside.get(id) ?? [])].map(c => nodes.get(c)).filter((c): c is N => !!c)
      .sort(byFolderThenName).forEach(c => walk(c.id, depth + 1));
  };
  for (const id of topIds) walk(id, 0);
  return rows;
}

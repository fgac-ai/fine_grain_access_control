/**
 * "Show only items with a setting" lists every node that has one, under its
 * folders, whatever the card has loaded. Run: npx tsx scripts/test-drive-setting-tree.ts
 */
import { settingTreeRows, type PlacedNode } from '../src/lib/driveSettingTree';
import { SHARED_WITH_ME_ID, SHARED_DRIVES_ID, type DriveNodeKind } from '../src/lib/driveTreeAccess';

let failures = 0;
function check(name: string, ok: boolean) {
  if (!ok) failures++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}`);
}

const n = (id: string, kind: DriveNodeKind = 'file', ...path: PlacedNode[]): PlacedNode => ({ id, name: id, kind, path });
const my = n('my', 'folder');
const swm = n(SHARED_WITH_ME_ID, 'shared_with_me');
const drives = n(SHARED_DRIVES_ID, 'shared_drives');
const roots = [my, swm, drives];
const work = n('work', 'folder', my);
const plans = n('plans', 'folder', my, work);

const show = (found: PlacedNode[], set: string[], collapsed: string[] = []) =>
  settingTreeRows(roots, found, id => set.includes(id), new Set(collapsed)).map(r => `${'>'.repeat(r.depth)}${r.node.id}${r.hasInside ? '+' : ''}`).join(' ');

console.log('settings tree:');
check('nothing set, nothing shown', show([], []) === '');
check('a root file shows under My Drive', show([n('todo', 'file', my)], ['todo']) === 'my+ >todo');
check('a deep file brings its folders', show([n('deck', 'file', my, work, plans)], ['deck']) === 'my+ >work+ >>plans+ >>>deck');
check('folders come first, then names in number order',
  show([n('b10', 'file', my), n('b9', 'file', my), n('z', 'folder', my)], ['b10', 'b9', 'z']) === 'my+ >z >b9 >b10');
check('a folder with a setting is one row, with its own details',
  show([work, n('deck', 'file', my, work)], ['work', 'deck']) === 'my+ >work+ >>deck');
check('shared files and shared drives land under their roots',
  show([n('s', 'file', swm), n('d', 'shared_drive', drives)], ['s', 'd']) === `${SHARED_WITH_ME_ID}+ >s ${SHARED_DRIVES_ID}+ >d`);
check('a root with its own setting shows', show([], [SHARED_DRIVES_ID]) === SHARED_DRIVES_ID);
check('a file with no known folder is still shown', show([n('orphan')], ['orphan']) === 'orphan');
check('a removed setting drops the row and its folders', show([n('deck', 'file', my, work)], []) === '');
check('a collapsed folder hides what is inside', show([n('deck', 'file', my, work)], ['deck'], ['work']) === 'my+ >work+');
check('a path that loops ends', show([n('a', 'folder', n('b', 'folder'), n('a', 'folder'))], ['a']) === 'b+ >a+');
const nested = settingTreeRows(roots, [n('deck', 'file', my, work, plans)], id => id === 'deck', new Set());
check('a folder on the way keeps its own path', nested.find(r => r.node.id === 'plans')?.node.path?.map(p => p.id).join() === 'my,work');
const many = Array.from({ length: 300 }, (_, i) => n(`f${i}`, 'file', my));
check('300 files in one folder all show', settingTreeRows(roots, many, () => true, new Set()).length === 303);

if (failures) { console.error(`${failures} failed`); process.exit(1); }
console.log('All drive-setting-tree tests passed.');

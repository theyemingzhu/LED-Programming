import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveCardTabs, editedCardId, fitCardTabs, linkedCardGroups } from './cardTabs.js';
import { numberCards, numberedCardName } from './cardNumbers.js';

const A = 'lw-40402bad4f7c'; const B = 'lw-283e4e8fee68'; const C = 'lw-aabbccddeeff';
const store = () => { const map = new Map(); return { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value) }; };
const cloudProjects = [
  { id: 'c1', title: 'Tree', embeddedProjectId: 'p-tree' }, { id: 'c2', title: 'Mandala', embeddedProjectId: 'p-mandala' },
];
const memory = { cloudProjects };
const answer = (projectId, projectName = '') => ({ reachable: true, piece: { projectId, projectName } });

test('cards are numbered in the order they were met, and keep their number', () => {
  const storage = store();
  numberCards([A, B], { storage });
  numberCards([C, B, A], { storage, taken: ['Card 3'] });
  assert.deepEqual([A, B, C].map(id => numberedCardName(id, storage)), ['Card 1', 'Card 2', 'Card 4']);
  assert.equal(numberedCardName('lw-000000000000', storage), '');
});

test('a tab says what its card plays, from the card first and memory second', () => {
  const tabs = deriveCardTabs({
    records: [{ id: B, projectTitle: 'Old name' }, { id: A, projectId: 'p-tree' }, { id: C, noProject: true }],
    numbers: { [A]: 1, [B]: 2, [C]: 3 }, memory,
    answers: { [B]: answer('p-mandala') },
    live: { id: A, dot: 'on', status: 'Connected', projectId: 'p-tree' },
  });
  assert.deepEqual(tabs.map(tab => [tab.id, tab.piece, tab.dot, tab.empty]), [[A, 'Tree', 'on', false], [B, 'Mandala', 'on', false], [C, '', 'off', true]]);
});

test('the edited card is the one that holds the open layout, never one that plays something else', () => {
  const tab = (id, projectId) => ({ id, projectId });
  const project = { id: 'p-tree', cardBinding: { cardId: B } };
  assert.equal(editedCardId({ project, tabs: [tab(A, 'p-tree'), tab(B, 'p-mandala')], liveId: B }), A);
  // Last saved on B, but B plays something else now: the layout is on no card.
  assert.equal(editedCardId({ project, tabs: [tab(A, 'p-other'), tab(B, 'p-mandala')] }), '');
  // B has not answered and nothing is remembered about it: the last save counts.
  assert.equal(editedCardId({ project, tabs: [tab(A, 'p-other'), tab(B, '')] }), B);
  // The same layout on two cards: the connected one.
  assert.equal(editedCardId({ project, tabs: [tab(A, 'p-tree'), tab(B, 'p-tree')], liveId: A }), A);
});

test('linked cards stand together in wall order', () => {
  const groups = linkedCardGroups({ p1: { linked: ['w2', 'w1'] }, p2: { linked: null } }, [{ id: 'w1', cardId: A }, { id: 'w2', cardId: C }]);
  assert.deepEqual(groups, [[C, A]]);
  const tabs = deriveCardTabs({ records: [A, B, C].map(id => ({ id })), numbers: { [A]: 1, [B]: 2, [C]: 3 }, groups });
  assert.deepEqual(tabs.map(tab => [tab.id, tab.group, tab.groupStart, tab.groupEnd]), [[C, 0, true, false], [A, 0, false, true], [B, null, undefined, undefined].map(value => value ?? (value === null ? null : false))]);
});

test('one row: what does not fit goes behind "more", never the edited card', () => {
  const tabs = Array.from({ length: 9 }, (_, index) => ({ id: `c${index}` }));
  assert.equal(fitCardTabs(tabs, { width: 9 * 150, tabWidth: 150 }).hidden.length, 0);
  const { shown, hidden } = fitCardTabs(tabs, { width: 520, tabWidth: 150, keep: ['c7'] });
  assert.deepEqual(shown.map(tab => tab.id), ['c0', 'c1', 'c7']);
  assert.equal(hidden.length, 6);
  assert.deepEqual(fitCardTabs(tabs, { width: 100, tabWidth: 150, keep: ['c7'] }).shown.map(tab => tab.id), ['c7']);
  // Short names take little room, so more of them stay in sight.
  assert.equal(fitCardTabs(tabs, { width: 520, tabWidth: tab => (tab.id === 'c0' ? 140 : 70) }).shown.length, 5);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { applyCardTabPoll, cardTabRecords, deriveCardTabs, editedCardId, fitCardTabs, linkedCardGroups } from './cardTabs.js';
import { describeFoundCard } from './cardMemory.js';
import { numberCards } from './cardNumbers.js';
import { cardWord, giveCardWords } from './cardWords.js';
import * as bar from './cardTabs.js';

const A = 'lw-40402bad4f7c'; const B = 'lw-283e4e8fee68'; const C = 'lw-aabbccddeeff';
test('a pending replacement does not put the pencil on another card holding the same layout', async () => {
  const { visibleEditedCardId } = await import('./cardTabs.js');
  const installing = '#screen=card&section=setup&task=install-project&next=patterns&replace=project';
  assert.equal(visibleEditedCardId(A, B, installing), '');
  assert.equal(visibleEditedCardId(B, B, installing), B);
  assert.equal(visibleEditedCardId(A, B, '#screen=layout'), A);
  assert.equal(visibleEditedCardId(A, B, '#screen=card&section=setup'), A);
});
const store = () => { const map = new Map(); return { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value) }; };
const cloudProjects = [
  { id: 'c1', title: 'Tree', embeddedProjectId: 'p-tree' }, { id: 'c2', title: 'Mandala', embeddedProjectId: 'p-mandala' },
];
const memory = { cloudProjects };
const answer = (projectId, projectName = '') => ({ reachable: true, piece: { projectId, projectName } });

test('a Guest reload never borrows another card’s project title or preview during the first check', () => {
  const project = { id: 'p-tree', name: 'Tree', layout: { strips: [{ pixelCount: 12 }] } };
  const local = { browserRecords: [{ id: 'saved-tree', name: project.name, project }] };
  const record = { id: B, cardName: 'Spirit', name: 'Mandala Test', address: '192.168.42.73', projectId: project.id };
  const live = { id: A, verified: true, dot: 'on', status: 'Connected', projectId: project.id, projectName: project.name };
  const tabs = reply => deriveCardTabs({ records: [record], checking: true, live, memory: local,
    answers: reply ? { [B]: reply } : {}, nameFor: row => row.cardName || 'Sky' });
  const checking = tabs();
  const spirit = checking.find(tab => tab.id === B);
  assert.equal(checking.find(tab => tab.id === A).piece, 'Tree');
  assert.equal(spirit.name, 'Spirit');
  assert.equal(spirit.status, 'Checking');
  assert.equal(spirit.piece, '');
  assert.equal(spirit.saved, null);
  assert.equal(spirit.empty, false);
  const source = { card: { id: A }, validatedBootId: 'start', readiness: { cardId: A, bootId: 'start', projectId: project.id } };
  const press = bar.waitForCardTab(spirit, source, 100);
  const ready = tabs({ reachable: true, piece: { cardId: B, bootId: 'second', exact: true,
    projectId: project.id, projectName: 'Mandala Test', host: record.address } });
  const verified = ready.find(tab => tab.id === B);
  assert.equal(verified.piece, 'Mandala Test');
  assert.equal(bar.checkedCardTab(press, verified, source, 250), 'switch');
  assert.equal(editedCardId({ project, tabs: ready, liveId: A }), A);
  assert.equal(tabs({ reachable: false }).find(tab => tab.id === B).saved.item.id, 'saved-tree');
});

test('one early press on a known card waits only for its first check and switches to the exact piece', () => {
  const record = { id: B, address: '192.168.42.73', projectId: 'p-mandala', exactWrites: true };
  const source = { card: { id: A }, validatedBootId: 'start', operationGeneration: 7, disconnectGeneration: 2,
    readiness: { cardId: A, bootId: 'start', projectId: 'p-tree' } };
  const tab = (result, changes = {}, checking = true) => deriveCardTabs({
    records: [{ ...record, ...changes }], memory, checking, answers: result ? { [B]: result } : {},
  })[0];
  const found = { reachable: true, piece: { cardId: B, bootId: 'second', exact: true, projectId: record.projectId, host: record.address } };
  assert.equal(tab().firstCheck, true, 'the saved address is awaiting its first poll');
  const press = bar.waitForCardTab(tab(), source, 100);
  const resolve = (next, link = source, time = 250) => bar.checkedCardTab(press, next, link, time);
  assert.equal(resolve(tab()), 'wait');
  assert.equal(resolve(tab(found)), 'switch');
  for (const result of [{ reachable: false }, { reachable: false, reason: 'wifi-pending' },
    ...[{ cardId: A }, { bootId: '' }, { projectId: '' }, { projectId: 'new' }, { exact: false }]
      .map(changes => ({ ...found, piece: { ...found.piece, ...changes } }))]) {
    assert.equal(resolve(tab(result)), 'menu', JSON.stringify(result));
    assert.equal(bar.waitForCardTab(tab(result), source), null);
  }
  for (const changes of [{ projectId: '' }, { address: '' }, { noProject: true }, { incompatible: true }]) {
    assert.equal(bar.waitForCardTab(tab(null, changes), source), null);
  }
  assert.equal(bar.waitForCardTab(tab(null, {}, false), source), null);
  for (const changes of [{ card: { id: B } }, { validatedBootId: 'new' }, { operationGeneration: 8 }, { disconnectGeneration: 3 }]) {
    assert.equal(resolve(tab(found), { ...source, ...changes }), 'cancel');
  }
  assert.equal(resolve(tab(found, { address: '192.168.42.74' })), 'cancel');
  assert.equal(resolve(tab(found, { projectId: 'new' })), 'cancel');
  assert.equal(resolve(undefined), 'cancel');
  assert.equal(resolve(tab(found), source, 6100), 'cancel');
});

test('the freshly empty tab uses only its verified address and keeps the former design for restoration', () => {
  const prior = { id: B, host: '192.168.18.201', address: '192.168.18.201', projectId: 'p-mandala', projectTitle: 'Mandala' };
  const joined = { id: B, host: '192.168.18.203', address: '192.168.18.203', noProject: true, projectId: '', projectTitle: '' };
  const records = [{ id: A }, prior];
  const live = { id: A, projectId: 'p-tree', dot: 'on', status: 'Connected' };
  const history = {
    cloudProjects: [cloudProjects[0], { ...cloudProjects[1], summary: { v: 1, leds: 400, art: true } }],
    accountCards: [{ cardId: B, projectId: 'p-mandala' }],
  };
  const entry = { ...answer(''), joined };
  const numbers = { [A]: 1, [B]: 2 };
  const [sky, spirit] = deriveCardTabs({ records, answers: { [B]: entry }, live, memory: history, numbers });
  assert.equal(spirit.record.host, joined.host);
  assert.equal(spirit.record.address, joined.address);
  assert.equal(spirit.record.projectId, '');
  assert.equal(spirit.piece, '');
  assert.equal(spirit.empty, true);
  assert.equal(spirit.dot, 'on');
  assert.equal(spirit.isLive, false);
  assert.equal(sky.isLive, true);
  assert.equal(sky.piece, 'Tree');
  assert.equal(prior.projectTitle, 'Mandala');
  const restore = describeFoundCard(joined, history, { cardId: B, projectId: 'p-mandala' }).piece;
  assert.equal(restore.item.title, 'Mandala');
  assert.equal(restore.matchesHistory, true);
  const offline = deriveCardTabs({ records, answers: { [B]: { reachable: false, joined } }, live, memory: history, numbers })[1];
  assert.equal(offline.dot, 'off');
  assert.equal(offline.piece, '');
});

test('a poll started before the USB answer cannot undo it, including a reinstall at the same IP', () => {
  const previous = { id: B, host: '192.168.18.203', projectId: 'p-mandala' };
  const joined = { id: B, host: previous.host, projectId: '', noProject: true };
  const sky = answer('p-tree');
  const answers = { [A]: sky, [B]: { ...answer(''), joined } };
  for (const stale of [answer('p-mandala'), { reachable: false }]) {
    assert.equal(applyCardTabPoll(answers, previous, stale), answers);
  }
  const later = applyCardTabPoll(answers, joined, answer('p-mandala'));
  assert.equal(later[B].piece.projectId, 'p-mandala');
  assert.equal(later[A], sky);
});

test('a linked card has one offline tab without inheriting the other card’s project or its address', () => {
  const original = { id: A, projectId: 'p-tree', address: '192.168.18.50' };
  const artworks = [
    { cardId: A, projectId: 'c1', cardAddress: '192.168.18.99' },
    { cardId: B, projectId: 'c1', name: 'Mandala', cardAddress: '8.8.8.8', cardHostname: 'example.org' },
    { cardId: B, projectId: 'c1' }, { cardId: '' }, { cardId: 'not-a-card' }, { cardId: C.toUpperCase() },
  ];
  const records = cardTabRecords([original], artworks);
  assert.deepEqual(records.map(row => row.id), [A, B]);
  assert.deepEqual(records[0], original);
  assert.ok(!records[1].address && !records[1].hostname);
  const tabs = deriveCardTabs({ records, memory: { ...memory, artworks } });
  const linked = tabs.find(tab => tab.id === B);
  assert.equal(linked.dot, 'off');
  assert.equal(linked.piece, 'Mandala');
  assert.equal(linked.linkedOnly, true);
  assert.equal(linked.projectId, '');
  assert.equal(linked.saved, null);
  assert.equal(editedCardId({ project: { id: 'p-tree' }, tabs, memory: { ...memory, artworks } }), A);
});

test('cards are numbered in the order they were met, and keep their number', () => {
  const storage = store();
  numberCards([A, B], { storage });
  assert.deepEqual(numberCards([C, B, A], { storage }), { [A]: 1, [B]: 2, [C]: 3 });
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

test('an installed rename changes only the reporting tab, even when two cards hold the same project', () => {
  const records = [A, B].map(id => ({ id, projectId: 'p-tree', projectTitle: 'Earlier' }));
  const live = { id: A, dot: 'on', projectId: 'p-tree', projectName: 'From Patterns', verified: true };
  const options = { records, memory, nameFor: row => row.id === A ? 'Bonsai' : 'Spirit' };
  const tab = (tabs, id) => tabs.find(item => item.id === id);
  const tabs = deriveCardTabs({ ...options, live });
  assert.equal(tab(tabs, A).piece, 'From Patterns');
  assert.equal(tab(tabs, A).displayName, 'Bonsai');
  assert.equal(tab(tabs, A).saved.name, 'Tree');
  assert.equal(tab(tabs, B).piece, 'Tree');
  const switched = deriveCardTabs({ ...options,
    live: { ...live, id: B, projectName: 'Second copy' },
    answers: { [A]: { reachable: true, piece: { cardId: A, bootId: 'a', projectId: 'p-tree', projectName: 'From Patterns' } } },
  });
  assert.equal(tab(switched, A).piece, 'From Patterns');
  assert.equal(tab(switched, B).piece, 'Second copy');
  assert.equal(cloudProjects[0].title, 'Tree');
});

test('a stale, pending, anonymous or wrong-card title cannot replace a saved project name', () => {
  const live = { id: A, projectId: 'p-tree', projectName: 'Other name', verified: true };
  for (const change of [{ verified: false }, { wifiPending: true }, { projectName: 'Untitled project' }]) {
    assert.equal(deriveCardTabs({ live: { ...live, ...change }, memory })[0].piece, 'Tree');
  }
  const record = { id: A, projectId: 'p-tree', projectTitle: 'Pinned title' };
  const other = { cardId: B, bootId: 'b', projectId: 'p-tree', projectName: 'Other name' };
  for (const reply of [{ reachable: true, piece: other }, { reachable: false, piece: { ...other, cardId: A } }]) {
    assert.equal(deriveCardTabs({ records: [record], memory, answers: { [A]: reply } })[0].piece, 'Tree');
    assert.equal(deriveCardTabs({ records: [record], answers: { [A]: reply } })[0].piece, 'Pinned title');
  }
  assert.equal(deriveCardTabs({ records: [record], live: { ...live, verified: false } })[0].piece, 'Pinned title');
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

test('an unfinished Wi-Fi join stays busy until the card answers as settled', () => {
  const records = [{ id: A }, { id: B, projectId: 'p-mandala' }];
  const live = { id: A, dot: 'on', status: 'Connected', projectId: 'p-tree' };
  const spirit = entry => deriveCardTabs({ records, live, memory, answers: { [B]: entry } }).find(tab => tab.id === B);
  const pending = spirit({ reachable: false, reason: 'wifi-pending' });
  assert.equal(pending.dot, 'busy');
  assert.equal(pending.status, 'Still joining Wi-Fi');
  assert.equal(pending.piece, 'Mandala');
  assert.equal(pending.answer, null);
  assert.equal(spirit(answer('p-mandala')).dot, 'on');
  assert.equal(spirit({ reachable: false }).dot, 'off');
  const active = deriveCardTabs({ records, live: { ...live, wifiPending: true }, memory }).find(tab => tab.id === A);
  assert.equal(active.dot, 'busy');
  assert.equal(active.status, 'Still joining Wi-Fi');
});

test('linked cards stand together in wall order', () => {
  const groups = linkedCardGroups({ p1: { linked: ['w2', 'w1'] }, p2: { linked: null } }, [{ id: 'w1', cardId: A }, { id: 'w2', cardId: C }]);
  assert.deepEqual(groups, [[C, A]]);
  const tabs = deriveCardTabs({ records: [A, B, C].map(id => ({ id })), numbers: { [A]: 1, [B]: 2, [C]: 3 }, groups });
  assert.deepEqual(tabs.map(tab => [tab.id, tab.group, tab.groupStart, tab.groupEnd]), [[C, 0, true, false], [A, 0, false, true], [B, null, undefined, undefined].map(value => value ?? (value === null ? null : false))]);
});

test('tabs and More use the picker words before duplicate names without renaming cards', () => {
  const storage = store();
  // All three were born with the same word. Use the global assignment,
  // even when the bar starts with a different card from the picker.
  const ids = ['lw-001000111234', 'lw-001000221234', 'lw-001000331234'];
  const words = giveCardWords(ids, { storage });
  const records = ids.map((id, i) => ({ id, label: i ? 'Gallery artwork' : 'Echo' }));
  const tabs = deriveCardTabs({
    records: [...records].reverse(), words, nameFor: record => record.label,
    live: { id: ids[2], dot: 'on', status: 'Connected', projectId: 'river', projectName: 'River Window' },
  });
  const { shown, hidden } = fitCardTabs(tabs, { width: 240, compact: true, keep: [ids[0]], connectedId: ids[2] });
  assert.deepEqual(shown.map(tab => tab.displayName), ['Echo', cardWord(ids[2], storage) + ' · Gallery artwork']);
  assert.deepEqual(hidden.map(tab => tab.displayName), [cardWord(ids[1], storage) + ' · Gallery artwork']);
  assert.equal(shown[1].compactName, cardWord(ids[2], storage));
  assert.equal(hidden[0].compactName, cardWord(ids[1], storage));
  assert.equal(shown[1].name, 'Gallery artwork');
  assert.equal(shown[1].piece, 'River Window');
  const single = deriveCardTabs({ records: [records[1]], words, nameFor: record => record.label });
  assert.equal(single[0].displayName, 'Gallery artwork');
  assert.equal(single[0].compactName, 'Gallery artwork');
});

test('both cards remain one tap away on a phone with Control, Add and the Studio build visible', () => {
  const tabs = [{ id: A, name: 'Sky', piece: 'Tree' }, { id: B, name: 'Spirit', piece: 'Mandala' }];
  for (const viewport of [390, 320]) {
    const width = viewport - 120 - 28 - 30; // Build and margins, Control, Add.
    for (const live of [A, B]) {
      const options = { width, compact: true, keep: [live, live], connectedId: live };
      assert.deepEqual(fitCardTabs(tabs, options), { shown: tabs, hidden: [] }, String(viewport));
      // A separate status action has priority when the names no longer fit.
      const action = fitCardTabs(tabs, { ...options, width: width - 130 });
      assert.deepEqual(action.shown.map(tab => tab.id), [live]);
      assert.equal(action.hidden.length, 1);
    }
  }
});

test('a 390px phone keeps the connected card beside the editor, and first when only one fits', () => {
  const tabs = [{ id: A, name: 'Echo' }, { id: B, name: 'Cricket' }, { id: C, name: 'Elm', isLive: true }];
  const width = 390 - 120 - 28 - 30; // Build and margins, Control, Add.
  const options = { width, compact: true, keep: [A, C], connectedId: C };
  const pair = fitCardTabs(tabs, options);
  assert.deepEqual(pair.shown.map(tab => tab.id), [A, C]);
  assert.deepEqual(pair.hidden.map(tab => tab.id), [B]);
  const narrow = { ...options, width: width - 130 }; // A status action also needs space.
  assert.deepEqual(fitCardTabs(tabs, narrow).shown.map(tab => tab.id), [C]);
  assert.deepEqual(fitCardTabs(tabs, { ...narrow, connectedId: '' }).shown.map(tab => tab.id), [A]);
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

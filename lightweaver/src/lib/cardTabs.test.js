import assert from 'node:assert/strict';
import test from 'node:test';
import { applyCardTabPoll, cardTabRecords, deriveCardTabs, editedCardId, fitCardTabs, linkedCardGroups } from './cardTabs.js';
import { describeFoundCard } from './cardMemory.js';
import { numberCards } from './cardNumbers.js';
import { cardElement, giveCardElements } from './cardElements.js';
import { mergeAccountCards } from './cardPicker.js';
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

test('an early press starts the same scheduled first check once, even if the card is unavailable', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const source = { card: { id: A }, validatedBootId: 'boot', readiness: { cardId: A, bootId: 'boot', projectId: 'tree' } };
  const record = { id: B, projectId: 'mandala', address: '192.168.0.2' };
  const tab = deriveCardTabs({ records: [record], checking: true })[0];
  const press = bar.waitForCardTab(tab, source, 0);
  assert.ok(press);
  const reads = [];
  const first = bar.scheduleFirstCardLook(first => reads.push(first));
  t.mock.timers.tick(40);
  assert.deepEqual(reads, []);
  first.advance(press, tab, source, true, 40);
  assert.deepEqual(reads, [true]);
  first.advance(press, tab, source, true, 41);
  t.mock.timers.tick(400);
  const unavailable = deriveCardTabs({ records: [record], answers: { [B]: { reachable: false } } })[0];
  assert.equal(bar.checkedCardTab(press, unavailable, source, 440), 'menu');
  first.advance(press, unavailable, source, true, 440);
  assert.deepEqual(reads, [true]);
});

test('a canceled, hidden, expired, replaced or changed press cannot advance the ordinary first check', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const source = { card: { id: A }, validatedBootId: 'boot', readiness: { cardId: A, bootId: 'boot', projectId: 'tree' } };
  const record = { id: B, projectId: 'mandala', address: '192.168.0.2' };
  const tab = deriveCardTabs({ records: [record], checking: true })[0];
  const press = bar.waitForCardTab(tab, source, 0);
  const reads = [];
  const old = bar.scheduleFirstCardLook(() => reads.push('old'));
  old.cancel();
  old.advance(press, tab, source, true, 1);
  const next = bar.scheduleFirstCardLook(() => reads.push('new'));
  next.advance(null, tab, source, true, 1);
  next.advance(press, tab, source, false, 2);
  next.advance(press, { ...tab, id: C }, source, true, 3);
  next.advance(press, tab, { ...source, operationGeneration: 7 }, true, 5);
  next.advance(press, tab, source, true, press.until);
  t.mock.timers.tick(399);
  assert.deepEqual(reads, []);
  t.mock.timers.tick(1);
  next.advance(press, tab, source, true, 401);
  assert.deepEqual(reads, ['new']);
});

test('only a known inactive card unanswered both before and just after startup gets one more look', () => {
  const [account] = cardTabRecords(mergeAccountCards([], [{
    cardId: B, address: '192.168.18.73', projectId: 'p-mandala', lastSeenAt: '2026-12-30T11:00:00Z',
  }]), []);
  const local = { id: C, host: 'lightweaver-eeff.local', projectId: 'p-lotus', exactWrites: true };
  const first = bar.createCardTabStartup(A);
  const pending = first.begin('');
  assert.equal(pending(account, bar.cardTabHosts(account), true), false);
  assert.equal(pending(local, bar.cardTabHosts(local), true), false);
  const connected = first.begin(A);
  assert.equal(connected(account, bar.cardTabHosts(account), true), true);
  assert.equal(connected(account, bar.cardTabHosts(account), true), false, 'at most once for that card');
  assert.equal(connected(local, bar.cardTabHosts(local), false), false, 'answered at reconnect');
  assert.equal(first.begin(A), null, 'no repeat on the 30-second poll');
  assert.equal(first.begin(''), null, 'no rearming after a later disconnect');

  const another = bar.createCardTabStartup(A);
  another.begin('')(local, bar.cardTabHosts(local), true);
  assert.equal(another.begin(A)(local, bar.cardTabHosts(local), true), true);
});

test('startup checks exclude changed assignments and routes, links, and cards with only one miss', () => {
  const row = { id: B, address: '192.168.18.73', projectId: 'p-mandala', fromAccount: true };
  const eligible = (before, after, firstMiss = true) => {
    const startup = bar.createCardTabStartup(A);
    startup.begin('')(before, bar.cardTabHosts(before), firstMiss);
    return startup.begin(A)(after, bar.cardTabHosts(after), true);
  };
  assert.equal(eligible(row, row, false), false);
  for (const change of [{ id: C }, { projectId: 'p-lotus' }, { address: '192.168.18.74' },
    { lookupHosts: ['lightweaver-ee68.local'] }]) {
    assert.equal(eligible(row, { ...row, ...change }), false, JSON.stringify(change));
  }
  for (const change of [{ id: A }, { projectId: '' }, { fromAccount: false }, { noProject: true },
    { incompatible: true }, { address: '', lookupHosts: ['lightweaver-ee68.local'] }]) {
    const unknown = { ...row, ...change };
    assert.equal(eligible(unknown, unknown), false, JSON.stringify(change));
  }
  const switched = bar.createCardTabStartup(A);
  switched.begin('')(row, bar.cardTabHosts(row), true);
  assert.equal(switched.begin(C), null);
  assert.equal(switched.begin(A), null);
  assert.equal(bar.createCardTabStartup('').begin(A), null);
});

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

test('a search supplies only an observed station hint to an existing tab, for the life of the result', () => {
  const row = { id: B, address: '192.168.42.72', projectId: 'saved' };
  const hit = { id: B, host: '192.168.42.73', address: '192.168.42.74', bootId: 'seen', exactWrites: true, projectId: 'other' };
  const original = cardTabRecords([row], []);
  const list = deriveCardTabs({ records: original, searchRows: [hit, hit, { ...hit, id: C }] });
  assert.deepEqual(list.map(tab => tab.record), [{ ...row, lookupHosts: [hit.host] }]);
  assert.equal(list[0].dot, 'off');
  assert.deepEqual(cardTabRecords([row], []), original);
  for (const patch of [{ usb: {} }, { host: '' }, { bootId: '' }, { wifiPending: true },
    { incompatible: true }, { exactWrites: false }, { host: row.address }, { id: A }]) {
    assert.equal(bar.withSearchHost(row, [{ ...hit, ...patch }]), row);
  }
});

test('a joined tab can check a newly found station without reviving its pre-install addresses', () => {
  const old = { id: B, host: '192.168.42.71', projectId: 'old-project' };
  const joined = { id: B, host: '192.168.42.72', bootId: 'new', projectId: '', noProject: true };
  const found = { ...joined, host: '192.168.42.73', exactWrites: true };
  const answers = { [B]: { joined, reachable: false } };
  const [tab] = deriveCardTabs({ records: [old], answers, searchRows: [found] });
  assert.deepEqual(bar.cardTabHosts(tab.record), [joined.host, found.host]);
  assert.equal(tab.empty, true);
  assert.equal(applyCardTabPoll(answers, old, answer('old-project')), answers);
  assert.equal(applyCardTabPoll(answers, joined, answer(''))[B].joined, joined);
});

test('tab checks share a quiet gap between search batches even when a read fails', async () => {
  const turns = bar.createCardReadTurns();
  const started = [];
  let finish, close;
  const batch = new Promise(resolve => { finish = resolve; });
  const poll = new Promise(resolve => { close = resolve; });
  const a = turns.batch(() => { started.push('search'); return batch; });
  const b = turns.check(() => { started.push('background'); return poll; });
  const c = turns.batch(() => { started.push('next'); });
  const d = turns.check(() => { started.push('foreground'); throw new Error('missed'); });
  const rejected = assert.rejects(d, /missed/);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(started, ['search']);
  finish();
  await new Promise(resolve => setImmediate(resolve));
  const first = [...started];
  close();
  await Promise.all([a, b, c, rejected]);
  assert.deepEqual(first, ['search', 'background', 'foreground']);
  assert.deepEqual(started, [...first, 'next']);
});

test('the account tab first check can use its own artwork address without borrowing a project or overwriting an old route', () => {
  const artwork = { cardId: B, cardAddress: '192.168.42.73', projectId: 'not-installed' };
  for (const address of ['', '192.168.42.72']) {
    const row = { id: B, address, projectId: 'p-mandala', fromAccount: true };
    const records = cardTabRecords([row], [artwork, { cardId: A, cardAddress: '192.168.42.74' }]);
    const result = deriveCardTabs({ records, checking: true }).find(tab => tab.id === B);
    assert.equal(result.firstCheck, true);
    assert.equal(result.record.address, address);
    assert.equal(result.projectId, row.projectId);
    const hints = bar.cardTabHosts(result.record);
    assert.ok(hints.includes(artwork.cardAddress));
    if (address) assert.equal(hints[0], address);
    assert.ok(!hints.includes('192.168.42.74'));
    assert.equal(result.answer, null);
  }
});

test('only an account or remembered tab may look up a full ID, and a queued press retires when its route changes', () => {
  const row = { id: B, projectId: 'p-mandala', fromAccount: true };
  const tabs = artworks => deriveCardTabs({ records: cardTabRecords([row], artworks), checking: true });
  const first = tabs([])[0];
  assert.equal(first.firstCheck, true);
  assert.deepEqual(bar.cardTabHosts(first.record), ['lightweaver-ee68.local']);
  const link = { card: { id: A }, validatedBootId: 'start', readiness: { cardId: A, bootId: 'start' } };
  const press = bar.waitForCardTab(first, link, 0);
  assert.ok(press);
  assert.equal(bar.checkedCardTab(press, tabs([{ cardId: B, cardAddress: '192.168.42.73' }])[0], link, 10), 'cancel');
  const [manual] = cardTabRecords([], [{ cardId: B }]);
  assert.deepEqual(bar.cardTabHosts(manual), []);
});

test('a queued press rechecks the actual same-card route that answered without changing the saved host', () => {
  const row = { id: B, host: '192.168.42.72', projectId: 'p-mandala', fromAccount: true };
  const records = cardTabRecords([row], [{ cardId: B, cardAddress: '192.168.42.73' }]);
  const link = { card: { id: A }, validatedBootId: 'start', readiness: { cardId: A, bootId: 'start' } };
  const [pending] = deriveCardTabs({ records, checking: true });
  const press = bar.waitForCardTab(pending, link, 0);
  const answered = (piece, extra) => deriveCardTabs({ records, answers: { [B]: { reachable: true, piece, ...extra } } })[0];
  for (const host of ['192.168.42.73', 'lightweaver-ee68.local']) {
    const fresh = { cardId: B, bootId: 'b', exact: true, projectId: row.projectId, host };
    const ready = answered(fresh);
    assert.equal(ready.record.host, host);
    assert.equal(bar.checkedCardTab(press, ready, link, 500), 'switch');
    assert.equal(answered(fresh, { cached: true }).record.host, row.host);
    for (const bad of [{ cardId: A }, { host: '192.168.42.74' }, { exact: false }, { bootId: '' }]) {
      assert.equal(answered({ ...fresh, ...bad }).record.host, row.host);
    }
  }
  assert.equal(records[0].host, '192.168.42.72');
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

test('a planned restart never advertises the old project, including a different unnamed replacement', () => {
  const records = [{ id: A, projectId: 'p-tree', projectTitle: 'Tree' }, { id: B, projectId: 'p-mandala', projectTitle: 'Mandala' }];
  const forCard = live => deriveCardTabs({ records, memory, live: { id: B, ...live } });
  const target = live => forCard(live).find(tab => tab.id === B);
  const during = { restarting: true, verified: false, dot: 'off' };
  const checking = target(during);
  assert.equal(forCard(during).find(tab => tab.id === A).piece, 'Tree');
  assert.equal(checking.piece, '');
  assert.equal(checking.saved, null);
  assert.equal(checking.empty, false);
  assert.equal(checking.dot, 'busy');
  assert.equal(checking.status, 'Restarting card');
  const returned = { verified: true, dot: 'on', projectId: 'new-install' };
  assert.equal(target(returned).piece, '');
  assert.equal(target({ ...returned, projectName: 'New project copy' }).piece, 'New project copy');
  assert.equal(target({ ...returned, projectId: 'p-mandala' }).piece, 'Mandala');
  assert.equal(target({ ...returned, projectId: '' }).empty, true);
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

test('duplicate typed names with different capitalization stay distinct without changing their spelling', () => {
  const records = [{ id: A, label: 'Gallery' }, { id: B, label: 'GALLERY' }];
  const tabs = deriveCardTabs({ records, words: { [A]: 'Oxygen', [B]: 'Neon' }, nameFor: row => row.label });
  assert.equal(tabs.find(tab => tab.id === A).displayName, 'Oxygen · Gallery');
  assert.equal(tabs.find(tab => tab.id === B).displayName, 'Neon · GALLERY');
});

test('tabs and More use the picker elements before duplicate names without renaming cards', () => {
  const storage = store();
  // All three share an element seed. Use the global assignment,
  // even when the bar starts with a different card from the picker.
  const ids = ['lw-001000111234', 'lw-001000221234', 'lw-001000331234'];
  const words = giveCardElements(ids, { storage });
  const records = ids.map((id, i) => ({ id, label: i ? 'Gallery artwork' : 'Echo' }));
  const tabs = deriveCardTabs({
    records: [...records].reverse(), words, nameFor: record => record.label,
    live: { id: ids[2], dot: 'on', status: 'Connected', projectId: 'river', projectName: 'River Window' },
  });
  const { shown, hidden } = fitCardTabs(tabs, { width: 240, compact: true, keep: [ids[0]], connectedId: ids[2] });
  assert.deepEqual(shown.map(tab => tab.displayName), ['Echo', cardElement(ids[2], storage) + ' · Gallery artwork']);
  assert.deepEqual(hidden.map(tab => tab.displayName), [cardElement(ids[1], storage) + ' · Gallery artwork']);
  assert.equal(shown[1].compactName, cardElement(ids[2], storage));
  assert.equal(hidden[0].compactName, cardElement(ids[1], storage));
  assert.equal(shown[1].name, 'Gallery artwork');
  assert.equal(shown[1].piece, 'River Window');
  const single = deriveCardTabs({ records: [records[1]], words, nameFor: record => record.label });
  assert.equal(single[0].displayName, 'Gallery artwork');
  assert.equal(single[0].compactName, 'Gallery artwork');
});

test('a desktop card with an update stays below 300px when a project title arrives', () => {
  for (const displayName of [cardElement(C, store()), 'Oxygen', 'Neon', 'Gallery · Long installation name']) {
    const tab = { id: C, displayName, piece: '' };
    const before = bar.cardTabWidth(tab, 144);
    assert.ok(before < 300, `${displayName} measured ${before}px`);
    assert.equal(bar.cardTabWidth({ ...tab, piece: 'Test Strip' }, 144), before);
    assert.equal(bar.cardTabWidth({ ...tab, groupStart: true }, 144), before + 22);
    const base = 112 + Math.min(150, displayName.length * 7);
    assert.equal(bar.cardTabWidth(tab), base);
    assert.ok(before > base, 'retain space for the title beside the controls and name');
  }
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

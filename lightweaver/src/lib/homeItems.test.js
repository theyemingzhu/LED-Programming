import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHomeItems, filterHomeItems, recentHomeItems, relativeTime, sortHomeItems,
} from './homeItems.js';
import { projectSummary, projectSummaryLine, savedTwinCounts, withSavedTwinCounts } from './projectSummary.js';
import { recentMenuItems } from '../components/home/recentMenuItems.js';

test('the Recent menu keeps chosen rows by source and key, never by an old project snapshot', () => {
  const items = sample();
  const held = { keys: ['device:d1', 'online:o1'] };
  const later = { ...items[3], key: 'file:d1', updatedAt: Date.now() + 1000 };
  const changed = { ...items[2], raw: { ...items[2].raw, name: 'Changed' }, title: 'Changed' };
  const latest = [later, changed, items[0], items[1]];
  const rows = recentMenuItems(latest, held);
  assert.deepEqual(rows.map(row => row.key), ['device:d1', 'online:o1', 'file:d1']);
  assert.equal(rows[0].raw, changed.raw);
  assert.equal(rows[0].title, 'Changed');
  assert.equal(recentMenuItems(latest).at(0).key, 'file:d1');
  assert.equal(recentMenuItems(latest.slice(1, 2), held), null);
  assert.equal(recentMenuItems([...latest.slice(0, 2), { ...items[0], archived: true }], held), null);
});

test('new arrivals cannot displace a fifth choice or the two Recent menu actions', () => {
  const entries = Array.from({ length: 8 }, (_, i) => ({ key: 'device:' + i, updatedAt: i }));
  const keys = entries.slice(0, 5).map(item => item.key);
  assert.deepEqual(recentMenuItems(entries, { keys }).map(item => item.key), keys);
  assert.deepEqual(recentMenuItems(entries, { keys: keys.slice(0, 2), actions: true }).map(item => item.key), keys.slice(0, 2));
  assert.deepEqual(recentMenuItems(entries, { keys: [], actions: true }), []);
  assert.equal(recentMenuItems(entries, { keys: [keys[0]], automatic: true })[0].key, keys[0]);
  assert.equal(recentMenuItems(entries, { keys: [keys[4]], automatic: true })[0].key, 'device:7');
  assert.deepEqual(recentMenuItems(entries).map(item => item.key), ['device:7', 'device:6', 'device:5', 'device:4', 'device:3']);
});

const summary = leds => ({ v: 1, leds, gpios: [18], strips: 1, preview: null });
const record = (id, name, updatedAt, svg = '') => ({
  id, name, updatedAt,
  project: { version: 1, name, layout: { svgText: svg, strips: [{ id: 's', pixelCount: 3, pixels: [] }] } },
});

function sample() {
  return buildHomeItems({
    onlineProjects: [{ id: 'o1', title: 'Moon', summary: summary(90), updatedAt: '2026-12-10T00:00:00Z', boundCardId: 'LW-AA', embeddedProjectId: 'moon' }],
    archivedProjects: [{ id: 'o2', title: 'Old', summary: summary(5), updatedAt: '2026-01-01T00:00:00Z', archived: true }],
    browserRecords: [record('d1', 'Wave', Date.parse('2026-12-12T00:00:00Z'), '<svg/>')],
    fileEntries: [{ key: 'f1', fileName: 'tree.lw.json', projectName: 'Tree', summary: summary(300), savedAt: Date.parse('2026-12-01T00:00:00Z') }],
  });
}

test('builds one item shape from every source', () => {
  const items = sample();
  assert.deepEqual(items.map(item => item.source), ['online', 'online', 'device', 'file']);
  const [moon, old, wave, tree] = items;
  assert.equal(moon.title, 'Moon');
  assert.equal(moon.summary.leds, 90);
  assert.equal(moon.updatedAt, Date.parse('2026-12-10T00:00:00Z'));
  assert.equal(old.archived, true);
  assert.equal(wave.hasArtwork, true);
  assert.equal(wave.summary.strips, 1);
  assert.equal(tree.title, 'Tree');
  assert.equal(tree.summary.leds, 300);
  assert.equal(tree.hasArtwork, false);
  assert.equal(new Set(items.map(item => item.key)).size, 4);
});

test('Recent and Files exclude a spare GPIO row from the output count', () => {
  const strips = Array.from({ length: 12 }, (_, i) => ({ id: 's' + i, pixelCount: 3 }));
  const runs = strips.map(strip => ({ id: 'r' + strip.id, type: 'strip', source: { stripId: strip.id } }));
  const outputs = [16, 17, 18, 21].map((pin, i) => ({
    pin, runIds: runs.slice(i * 3, i * 3 + 3).map(run => run.id),
  }));
  outputs.push({ pin: 15, runIds: [] });
  const summary = projectSummary({ layout: { strips, wiring: { runs, outputs } } });
  const items = buildHomeItems({ fileEntries: [{ key: 'copy', summary }] });
  for (const page of [recentHomeItems(items), filterHomeItems(items, { page: 'files' })]) {
    assert.equal(projectSummaryLine(page[0].summary), '36 LEDs · 4 outputs');
    assert.deepEqual(page[0].summary.gpios, [16, 17, 18, 21]);
    assert.equal(page[0].summary.strips, 12);
  }
});

test('missing run lists are not evidence that an older output is empty', () => {
  const summary = projectSummary({ layout: { wiring: { outputs: [{ pin: 18 }] } } });
  assert.deepEqual(summary.gpios, [18]);
});

function parallelDrawing() {
  const outputs = [[16, 155], [15, 11, 116], [18, 26, 25, 25, 25, 25], [17, 37, 36, 36, 36]];
  const strips = outputs.flatMap(([pin, ...sizes]) => sizes.map((pixelCount, index) => ({
    id: pin + '-' + index, pixelCount, hidden: pin === 15,
    pixels: [{ x: pin, y: index }],
  })));
  const runs = strips.map(s => ({ id: s.id, source: { stripId: s.id } }));
  const wiring = { runs, outputs: outputs.map(([pin, ...sizes]) => ({ pin, runIds: sizes.map((_, i) => pin + '-' + i) })) };
  strips.push({ id: 'mirror', twinOf: strips[0].id, pixelCount: 155, pixels: [{ x: -16, y: 0 }] });
  return { id: 'drawing', layout: { starterPending: false, strips, wiring } };
}

test('library and browser tiles count the addresses once and draw both sides of a parallel strip', () => {
  const project = parallelDrawing();
  const before = structuredClone(project);
  const items = buildHomeItems({
    browserRecords: [{ id: 'local', project }],
    onlineProjects: [{ id: 'remote', summary: projectSummary(project) }],
  });
  for (const { summary } of items) {
    assert.equal(summary.leds, 553);
    assert.equal(summary.strips, 12);
    assert.deepEqual(summary.gpios, [15, 16, 17, 18]);
    assert.equal(summary.preview.groups.find(group => group.pin === 16).pts.split(' ').length, 2);
  }
  assert.deepEqual(project, before);
  delete project.layout.strips.at(-1).twinOf;
  assert.equal(projectSummary(project).leds, 708, 'a separate output can have the same mirrored geometry');
});

test('a loaded parallel drawing corrects an old list count only for that saved revision', () => {
  const document = parallelDrawing();
  const row = { id: 'library', revision: 4, embeddedProjectId: document.id, hash: 'saved',
    summary: { ...summary(708), strips: 13, partial: false } };
  const counts = savedTwinCounts({ ...row, document });
  const saved = new Map([[row.id, counts]]);
  document.layout.strips[0].pixelCount = 99;
  const [shown] = withSavedTwinCounts([row], saved);
  assert.deepEqual(shown.summary, { ...row.summary, leds: 553, strips: 12 });
  assert.equal(row.summary.leds, 708);
  for (const different of [
    { id: 'copy' }, { revision: 5 }, { embeddedProjectId: 'other' }, { hash: 'changed' }, { hash: undefined },
  ]) {
    const other = { ...row, ...different };
    assert.equal(withSavedTwinCounts([other], saved)[0], other);
  }
  assert.equal(savedTwinCounts(row), null);
  assert.equal(savedTwinCounts({ ...row, document: { ...document, id: 'another' } }), null);
  assert.equal(savedTwinCounts({ ...row, document, revision: 0 }), null);
});

test('same titles show a version and a person without changing names, IDs, or the rename target', () => {
  const onlineProjects = [
    { id: 'remote-a', title: 'North', revision: 4, createdBy: 'Ada Lee (ada)' },
    { id: 'remote-b', title: 'North', revision: 2, lastEditor: 'Lin (lin)' },
    { id: 'remote-c', title: 'South', revision: 1, createdBy: 'Lee (lee)' },
  ];
  const rows = buildHomeItems({ onlineProjects });
  assert.deepEqual(rows.map(item => item.label), ['North · v4 · by Ada Lee', 'North · v2 · edited by Lin', 'South']);
  assert.equal(rows[0].title, 'North');
  assert.equal(rows[0].raw, onlineProjects[0]);
  assert.equal(rows[0].id, 'remote-a');
  assert.deepEqual(filterHomeItems(rows, { query: 'ada lee' }).map(item => item.id), ['remote-a']);
});

test('the quick switcher distinguishes same-title files by basename and keeps their original targets', () => {
  const files = [
    { key: 'copy', projectName: 'Tree', fileName: 'C:\\work\\Tree (2).lw.json', savedAt: 5 },
    { key: 'original', projectName: 'Tree', fileName: '/work/Tree.lw.json', savedAt: 4 },
    { key: 'other', projectName: 'Moon', fileName: 'other.lw.json', savedAt: 3 },
  ];
  const items = buildHomeItems({ fileEntries: files, onlineProjects: [{ id: 'cloud', title: 'Moon', updatedAt: 2 }],
    browserRecords: [record('browser', 'Tree', 1)] });
  const recent = recentHomeItems(items);
  assert.deepEqual(recent.map(item => item.label || item.title),
    ['Tree · Tree (2).lw.json', 'Tree · Tree.lw.json', 'Moon', 'Moon', 'Tree']);
  for (const [i, file] of files.entries()) {
    assert.equal(recent[i].title, file.projectName);
    assert.equal(recent[i].id, file.key);
    assert.equal(recent[i].key, 'file:' + file.key);
    assert.equal(recent[i].raw, file);
  }
  assert.equal(recentHomeItems(items, 1)[0].label, undefined, 'only visible duplicates need the filename');
});

test('a broken browser record does not throw', () => {
  const [item] = buildHomeItems({ browserRecords: [{ id: 'x', name: 'Bad', updatedAt: 1, project: null }] });
  assert.equal(item.summary?.leds ?? 0, 0);
});

test('filters by page, query, filter, artwork and card', () => {
  const items = sample();
  assert.deepEqual(filterHomeItems(items, { page: 'recent' }).map(i => i.id), ['o1', 'd1', 'f1']);
  assert.deepEqual(filterHomeItems(items, { page: 'archived' }).map(i => i.id), ['o2']);
  assert.deepEqual(filterHomeItems(items, { page: 'online' }).map(i => i.id), ['o1']);
  assert.deepEqual(filterHomeItems(items, { page: 'device' }).map(i => i.id), ['d1']);
  assert.deepEqual(filterHomeItems(items, { page: 'files' }).map(i => i.id), ['f1']);
  assert.deepEqual(filterHomeItems(items, { page: 'recent', query: ' WAV' }).map(i => i.id), ['d1']);
  assert.deepEqual(filterHomeItems(items, { page: 'recent', filter: 'files' }).map(i => i.id), ['f1']);
  assert.deepEqual(filterHomeItems(items, { page: 'recent', filter: 'online' }).map(i => i.id), ['o1']);
  assert.deepEqual(filterHomeItems(items, { page: 'recent', hasArtwork: true }).map(i => i.id), ['d1']);
  assert.deepEqual(filterHomeItems(items, { page: 'recent', onCard: true, connectedCardId: 'lw-aa',
    readiness: { cardId: 'lw-aa', projectId: 'moon' } }).map(i => i.id), ['o1']);
  assert.deepEqual(filterHomeItems(items, { page: 'recent', onCard: true }).map(i => i.id), []);
});

test('swapping projects on one card moves the installed badge and filter together', () => {
  const saved = { title: 'Moon', boundCardId: 'LW-AA' };
  const items = buildHomeItems({ onlineProjects: [
    { ...saved, id: 'first', embeddedProjectId: 'piece-A' },
    { ...saved, id: 'copy', embeddedProjectId: 'piece-B' },
    { ...saved, id: 'other', embeddedProjectId: 'piece-B', boundCardId: 'lw-bb' },
    { ...saved, id: 'piece-B' },
  ] });
  const connected = { connectedCardId: 'lw-aa', readiness: { cardId: 'lw-aa', projectId: 'piece-B' } };
  const ids = rows => rows.map(row => row.id);
  for (const page of ['recent', 'online']) {
    const shown = opts => filterHomeItems(items, { ...connected, page, ...opts });
    assert.deepEqual(ids(shown({ onCard: true })), ['copy']);
    assert.deepEqual(ids(shown({}).filter(row => row.onCard)), ['copy']);
    assert.deepEqual(ids(shown({ onCard: true, readiness: { cardId: 'lw-aa', piece: { id: 'piece-A' } } })), ['first']);
    for (const override of [
      { connectedCardId: '' }, { readiness: undefined }, { readiness: { cardId: 'lw-aa' } },
      { readiness: { cardId: 'lw-bb', projectId: 'piece-B' } },
      { readiness: { cardId: 'lw-aa', projectId: 'piece-b' } },
    ]) assert.deepEqual(shown({ ...override, onCard: true }), []);
  }
  assert.equal(items.some(item => item.onCard), false);
  const previouslyShown = filterHomeItems(items, connected);
  assert.equal(filterHomeItems(previouslyShown).some(item => item.onCard), false);
  const ambiguous = buildHomeItems({ onlineProjects: [
    { ...saved, id: 'a', embeddedProjectId: 'piece-B' },
    { ...saved, id: 'b', title: 'Sun', embeddedProjectId: 'piece-B' },
  ] });
  const searched = { ...connected, query: 'sun' };
  assert.deepEqual(ids(filterHomeItems(ambiguous, searched)), ['b']);
  assert.deepEqual(filterHomeItems(ambiguous, { ...searched, onCard: true }), []);
});

test('sorts by recent, name and LEDs', () => {
  const items = filterHomeItems(sample(), { page: 'recent' });
  assert.deepEqual(sortHomeItems(items, 'recent').map(i => i.id), ['d1', 'o1', 'f1']);
  assert.deepEqual(sortHomeItems(items, 'name').map(i => i.id), ['o1', 'f1', 'd1']);
  assert.deepEqual(sortHomeItems(items, 'leds').map(i => i.id), ['f1', 'o1', 'd1']);
  assert.deepEqual(recentHomeItems(sample(), 2).map(i => i.id), ['d1', 'o1']);
});

test('relative time reads in plain words', () => {
  const now = Date.parse('2026-12-16T12:00:00Z');
  const ago = ms => relativeTime(now - ms, now);
  assert.equal(ago(10_000), 'Just now');
  assert.equal(ago(5 * 60_000), '5 minutes ago');
  assert.equal(ago(60_000 * 60), '1 hour ago');
  assert.equal(ago(3 * 3600_000), '3 hours ago');
  assert.equal(ago(30 * 3600_000), 'Yesterday');
  assert.equal(ago(4 * 86400_000), '4 days ago');
  assert.equal(ago(100 * 86400_000), '3 months ago');
  assert.equal(relativeTime(0, now), '');
});

test('online and file items know they have artwork from the stored summary', () => {
  const summary = { v: 1, leds: 3, gpios: [], strips: 1, art: true, preview: null };
  const items = buildHomeItems({
    onlineProjects: [{ id: 'a', title: 'A', summary, updatedAt: 1 }],
    fileEntries: [{ key: 'f', projectName: 'F', summary, updatedAt: 2 }],
  });
  assert.deepEqual(items.map(item => item.hasArtwork), [true, true]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHomeItems, filterHomeItems, recentHomeItems, relativeTime, sortHomeItems,
} from './homeItems.js';
import { projectSummary, projectSummaryLine } from './projectSummary.js';

const summary = leds => ({ v: 1, leds, gpios: [18], strips: 1, preview: null });
const record = (id, name, updatedAt, svg = '') => ({
  id, name, updatedAt,
  project: { version: 1, name, layout: { svgText: svg, strips: [{ id: 's', pixelCount: 3, pixels: [] }] } },
});

function sample() {
  return buildHomeItems({
    onlineProjects: [{ id: 'o1', title: 'Moon', summary: summary(90), updatedAt: '2026-12-10T00:00:00Z', boundCardId: 'LW-AA' }],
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
  assert.deepEqual(filterHomeItems(items, { page: 'recent', onCard: true, connectedCardId: 'lw-aa' }).map(i => i.id), ['o1']);
  assert.deepEqual(filterHomeItems(items, { page: 'recent', onCard: true }).map(i => i.id), []);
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

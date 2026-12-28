import assert from 'node:assert/strict';
import test from 'node:test';
import { cardSectionSummary, ensureCardSectionsForPreview, syncRuntimePackageToCard } from './cardSectionSync.js';
import { deriveDraftDifference } from './cardDraftDifference.js';
import { flashSectionOnCard, pushLivePreviewToCard } from './cardLiveControl.js';
import { buildCardRuntimePackageFromProject } from './cardRuntimeProject.js';
import { createDefaultPatchBoard } from './patchBoard.js';
import { buildPatternPreviewSegments } from './patternPiecePreview.js';
import { groupSectionRows } from './sectionHierarchy.js';
import { applyLookToPatchBoard, deriveSectionTargets, saveCurrentLookToController } from './sectionLookModel.js';
import { compileWiring } from './wiringCompiler.js';
import { makeDefaultWiring } from './wiringModel.js';

function ringLayout(ids) {
  const strips = ids.map((id, index) => ({
    id, name: `Ring ${index + 1}`, pixelCount: 134,
    pixels: Array.from({ length: 134 }, (_, x) => ({ x, y: index })),
  }));
  const wiring = makeDefaultWiring(strips);
  const patchBoard = createDefaultPatchBoard(strips);
  return { strips, patchBoard, wiring, compiledWiring: compileWiring({ strips, wiring }) };
}

function rings() {
  const layout = ringLayout(['Mandala-1', 'Mandala-2', 'Mandala-3']);
  layout.patchBoard.patches[1].playback.patternId = 'fire';
  const { config } = buildCardRuntimePackageFromProject(layout);
  return { layout, targets: deriveSectionTargets(layout), zones: config.zones };
}

test('a lowercase single section needs exactly one matching card record even when two labels agree', async () => {
  const layout = ringLayout(['strip-1']);
  const { zones } = buildCardRuntimePackageFromProject(layout).config;
  const targets = deriveSectionTargets(layout);
  assert.equal(cardSectionSummary(targets, { zones }), '');
  assert.equal(deriveDraftDifference({ ...layout, zones }).sections.differs, false);
  const duplicates = [zones[0], zones[0], { ...zones[0], id: 'other' }];
  assert.match(cardSectionSummary(targets, { zones: duplicates.slice(0, 2) }), /Save to card/);
  const calls = [];
  const flash = await flashSectionOnCard({ host: 'practice.invalid', zones: duplicates,
    zoneId: 'strip-1', postControlImpl: payload => calls.push(payload), sleep: async () => {} });
  assert.equal(flash.flashed, false);
  assert.deepEqual(calls, []);
});

test('two distinct section IDs cannot silently become one on the card or change each other in Studio', () => {
  const layout = ringLayout(['Mixed_Case', 'mixed-case']);
  const before = structuredClone(layout);
  assert.throws(() => buildCardRuntimePackageFromProject(layout), /Ring 1.*Ring 2.*mixed-case.*Layout/);
  const edited = applyLookToPatchBoard({ ...layout, targetId: 'patch-Mixed_Case', look: { patternId: 'fire' } });
  assert.deepEqual(edited.patches.map(patch => patch.playback.patternId), ['fire', null]);
  assert.deepEqual(layout, before);
});

test('a group with a mixed-case id and a same-named strip keep independent ranges, drawings and saved looks', () => {
  const layout = ringLayout(['Mandala-1', 'Mandala-2', 'Mandala-3']);
  const layerGroups = [{ groupId: 'Ring_PAIR', name: 'Ring 3', members: ['Mandala-1', 'Mandala-2'] }];
  const grouped = { ...layout, layerGroups, compiledWiring: compileWiring({ ...layout, groups: layerGroups }) };
  const targets = deriveSectionTargets(grouped);
  const controller = saveCurrentLookToController({}, {
    label: 'Pinned', targets: targets.map(t => t.id === 'patch-Mandala-1' ? { ...t, look: { patternId: 'fire' } } : t),
  });
  controller.playlist = [{ type: 'combo', lookId: controller.looks[0].id }];
  const { config } = buildCardRuntimePackageFromProject({ ...grouped, standaloneController: controller });
  assert.deepEqual(config.zones.map(z => [z.id, z.label, z.ranges.length]),
    [['ring-pair', 'Ring 3', 2], ['mandala-3', 'Ring 3', 1]]);
  assert.equal(cardSectionSummary(targets, config), '');
  assert.deepEqual(config.looks[0].zones.map(z => z.patternId), ['fire', 'aurora']);
  assert.deepEqual(groupSectionRows({ rows: targets, targets, layerGroups }).map(group => group.rows[0].stripCount), [2, 0]);
  assert.deepEqual(buildPatternPreviewSegments({ ...grouped, targets }).map(s => s.pixels.length), [268, 134]);
});

test('Card and Patterns recognize the installed wire ids while the drawing keeps the original strip ids', () => {
  const { layout, targets, zones } = rings();
  assert.deepEqual(zones.map(zone => [zone.id, ...zone.ranges]), [
    ['mandala-1', { start: 0, count: 134 }],
    ['mandala-2', { start: 134, count: 134 }],
    ['mandala-3', { start: 268, count: 134 }],
  ]);
  assert.equal(cardSectionSummary(targets, { zones }), '');
  const renamed = zones.map(zone => ({ ...zone, label: 'Short label' }));
  assert.equal(deriveDraftDifference({ ...layout, zones: renamed }).sections.differs, false);
  assert.deepEqual([targets[2].id, targets[2].stripId, targets[2].label], ['patch-Mandala-2', 'Mandala-2', 'Ring 2']);
  assert.deepEqual(zones.map(zone => zone.patternId), ['aurora', 'fire', 'aurora']);
  assert.deepEqual(buildPatternPreviewSegments({ ...layout, targets }).map(segment => [segment.pixels[0].stripId, segment.pixels.length]),
    [['Mandala-1', 134], ['Mandala-2', 134], ['Mandala-3', 134]]);
});

test('a section preview sends exactly the installed wire id once and refuses a different id, range or duplicate', async () => {
  const { layout, targets, zones } = rings();
  const controls = [];
  let held = zones;
  const authority = {
    cardId: 'lw-practice',
    async request(path, { body }) {
      if (path === '/api/zones') return { zones: held };
      assert.equal(path, '/api/control');
      controls.push([body.zone, body.syncZones]);
      return { ok: true, cardId: this.cardId, appliedPatternId: body.patternId };
    },
  };
  const preview = () => pushLivePreviewToCard({ patternId: 'plasma', zone: targets[2].zoneId, syncZones: false }, {
    host: 'practice.invalid', authority, expectedCardId: authority.cardId, pinTransport: true,
    expectedZoneRanges: targets[2].ranges, latestOnly: false, autoDiscover: false,
  });
  await preview();
  assert.deepEqual(controls, [['mandala-2', false]]);
  for (held of [
    [zones[0], { ...zones[1], id: 'Mandala-2' }, zones[2]],
    [zones[0], { ...zones[1], ranges: [{ start: 135, count: 134 }] }, zones[2]],
    [zones[0], { ...zones[1], ranges: [{ start: 134, count: 133 }] }, zones[2]],
    [...zones, zones[1]],
  ]) {
    assert.match(cardSectionSummary(targets, { zones: held }), /Save to card/);
    assert.equal(deriveDraftDifference({ ...layout, zones: held }).sections.differs, true);
    await assert.rejects(preview, { reason: 'section-layout-mismatch' });
  }
  assert.equal(controls.length, 1);
});

test('quiet section sync passes its exact installation guard on to the config sender', async () => {
  const canApply = evidence => evidence.projectRevision === 2;
  await syncRuntimePackageToCard({
    host: 'fixture.invalid', runtimePackage: { config: {} }, canApply,
    pushConfig: async (_runtime, options) => {
      assert.equal(options.canApply, canApply);
      return { ok: true };
    },
  });
});

for (const transport of ['direct', 'bridge']) {
  test(`section sync preserves ${transport} transport through save and readback`, async () => {
    let installed = false;
    const requests = [];
    const result = await ensureCardSectionsForPreview({
      host: '192.168.50.77',
      transport,
      requiredZoneIds: ['left', 'right'],
      runtimePackage: { config: { zones: [{ id: 'left' }, { id: 'right' }] } },
      async readZones(options) {
        requests.push(['zones', options.transport]);
        return { zones: installed ? [{ id: 'left' }, { id: 'right' }] : [] };
      },
      async pushConfig(_config, options) {
        requests.push(['config', options.transport]);
        installed = true;
        return { ok: true };
      },
      sleep: async () => {},
    });
    assert.equal(result.synced, true);
    assert.deepEqual(requests, [['zones', transport], ['config', transport], ['zones', transport]]);
  });
}

test('saved mix refuses a stale direction before any section preview can proceed', async () => {
  const segments = [11, 10, 10, 10].map((count, index) => ({
    id: `part-${index + 1}`, count, direction: 'forward',
  }));
  const targetSegments = segments.map((segment, index) => (
    index === 1 ? { ...segment, direction: 'reverse' } : segment
  ));
  const neighbor = { id: 'out2', pin: 16, pixels: 5 };
  const output = { id: 'out1', pin: 18, pixels: 41 };
  const zones = { zones: segments.map(({ id }) => ({ id })) };
  let installedSegments = segments;
  let writes = 0;
  let statusReads = 0;
  const options = {
    host: '192.168.50.77',
    transport: 'bridge',
    requiredZoneIds: segments.map(({ id }) => id),
    runtimePackage: { config: { led: { outputs: [{ ...output, segments: targetSegments }, neighbor] }, ...zones } },
    verifyInstalledWiring: true,
    async readWiring({ transport }) {
      assert.equal(transport, 'bridge');
      statusReads += 1;
      return { outputs: [{ ...output, segments: installedSegments }, neighbor] };
    },
    async readZones() { return zones; },
    async pushConfig() { writes += 1; },
  };

  await assert.rejects(ensureCardSectionsForPreview(options), { reason: 'section-layout-mismatch' });
  assert.equal(writes, 0);

  installedSegments = targetSegments;
  assert.deepEqual(await ensureCardSectionsForPreview(options), { synced: false, zones });
  assert.equal(writes, 0);
  assert.equal(statusReads, 2);
});

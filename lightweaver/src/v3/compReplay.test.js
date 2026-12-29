import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { columnLocked } from '../lib/compLock.js';
import { WHOLE_PIECE, groupingsForProject, layerRef, normalizeGroupings, playWholeLook } from '../lib/groupings.js';
import { ownSwatchIdOf, playOnRows } from '../lib/adjust.js';
import { captureCompPress, compReplayKey } from './compReplay.js';
import { selectedTestTarget } from '../lib/lightTestSession.js';
import { beginToolPlayback } from '../components/layout/hooks/layoutToolPress.js';
import { editorLeads } from '../lib/editorControl.js';
import { beginCompAction } from '../lib/editorTrail.js';

// Run the tile handler with the same saved whole-piece swatch as after a reload.
function pick(id, event) {
  const source = readFileSync(new URL('./lw-pattern.jsx', import.meta.url), 'utf8');
  const handler = source.slice(source.indexOf('const pickTile ='), source.indexOf('const playingId = layersMode'));
  const strips = [{ id: 's16', pixelCount: 12 }];
  const arrangements = playWholeLook(normalizeGroupings({ groupings: [{ id: 'g1', layers: [
    { id: 'p16', name: 'Output 16', children: [{ stripId: 's16' }] },
  ] }] }, strips), 'g1', { swatchId: 'plasma' });
  const targetRefs = [layerRef(WHOLE_PIECE)];
  const targetSwatchId = ownSwatchIdOf(arrangements.groupings[0], targetRefs[0]);
  assert.equal(targetSwatchId, 'plasma');
  const actions = [];
  const deps = {
    beginCompAction, compAction: {}, cardLink: link, projectId, pieceIsOurs: true, pieceHasLook: true,
    arrangements, strips, openArrangement: arrangements.groupings[0], compId: 'g1', openColumnId: 'c1',
    layersMode: true, active: true, switchingCard: false, document: { hidden: false }, cardSwitchPending: () => false,
    canRetryPreviewTile: () => false, compPreviewError: null, visiblePatternPreviewSegments: [],
    targetSwatchId, targetRefs, targetPatternId: 'plasma', tileFitsCell: () => true,
    WHOLE_PIECE, layerRef, targetName: 'Whole piece', targetRow: { id: targetRefs.join(' ') },
    groupingsForProject, playOnRows, columnLocked,
    updateArrangements: change => actions.push(change(arrangements).groupings[0].whole.look.swatchId),
    replayComp: { current: () => actions.push('temporary preview') },
  };
  const pickTile = Function(...Object.keys(deps), handler + '\nreturn pickTile;')(...Object.values(deps));
  pickTile({ id }, event);
  return actions;
}

test('a deliberate repeated Plasma tile on a reloaded comp previews without editing or saving', () => {
  assert.deepEqual(pick('plasma', { isTrusted: true, type: 'click' }), ['temporary preview']);
  assert.deepEqual(pick('ocean', { isTrusted: true, type: 'click' }), ['ocean']);
  assert.ok(!pick('plasma', { isTrusted: false, type: 'click' }).includes('temporary preview'));
  assert.ok(!pick('plasma').includes('temporary preview'));
});

const event = { isTrusted: true, type: 'click' };
const cardId = 'lw-010203040516';
const paired = { id: cardId, pickerSelectionId: 'chosen' };
const outputs = [{ pin: 16, pixels: 12, segments: [{ id: 'run-s16', count: 12, direction: 'forward' }] }];
const projectId = 'mandala';
const readiness = { cardId, projectId, outputs, commandReady: true, bootId: 'one', projectRevision: 3 };
const link = { expectedCard: paired, card: { id: cardId }, readiness, validatedBootId: 'one',
  state: 'connected-direct', host: 'lightweaver.local', transport: 'direct', operationGeneration: 4 };
const control = { generation: 5, state: 'free' };
const live = { link, paired, control };
const scope = '1/0/g1/c1';
const context = { link, control, projectId, outputs, scope };
const target = selectedTestTarget(link, 'pattern');

test('a matching free card grants only temporary playback and only once', async () => {
  const consume = captureCompPress(event, context, () => live);
  assert.equal(consume(target), true);
  assert.equal(consume(target), false);
  let current = control;
  const result = await beginToolPlayback(link, 'Patterns', async (candidate, options) => {
    assert.equal(candidate, link);
    assert.deepEqual(options, { screen: 'Patterns', test: true });
    current = { generation: 6, state: 'owned', reason: 'test' };
    return { ok: true };
  }, () => true, () => current);
  assert.equal(result.current(), true);
  assert.equal(editorLeads(current), false, 'cannot arm a pending editor save');
  assert.notEqual(compReplayKey(link, projectId, outputs, scope), compReplayKey(link, projectId, outputs, '2/0/g1/c1'));
  current = { generation: 7, state: 'other' };
  assert.equal(result.current(), false);
});

test('a stale or synthetic click, a viewer or a changed single output never auditions a draft', () => {
  for (const input of [null, { type: 'click', isTrusted: false }, { type: 'change', isTrusted: true }]) {
    assert.equal(captureCompPress(input, context, () => live), null);
  }
  for (const patch of [{ scope: '' }, { outputs: [] }, { projectId: 'other' },
    { link: { ...link, validatedBootId: 'another' } },
    { control: { ...control, state: 'view' } }, { control: { ...control, busy: true } }]) {
    assert.equal(captureCompPress(event, { ...context, ...patch }, () => live), null);
  }
  for (const changed of [null, { paired: { ...paired, pickerSelectionId: 'new' } },
    ...['view', 'other', 'checking', 'owned', 'busy'].map(state => ({ control: { ...control, state } })),
    { control: { ...control, generation: 7 } }, { control: { ...control, busy: true } },
    ...[{ host: '192.168.1.94' }, { transport: 'bridge' }, { operationGeneration: 5 }, { cardBlank: true },
      { expectedCard: { id: 'lw-ffeeddccbbaa' } }, { missedPings: 1 }, { requiresStableRevalidation: true },
    ].map(change => ({ link: { ...link, ...change } })),
    ...[{ bootId: 'two' }, { cardId: 'lw-ffeeddccbbaa' }, { projectId: 'tree' }, { projectRevision: 4 },
      { provisionalSetup: true }, { commandReady: false }, { hasCandidate: true }, { wiringProbation: { active: true } },
      { outputs: null }, { outputs: [{ ...outputs[0], pixels: 13 }] }, { outputs: [{ ...outputs[0], pin: 17 }] },
      { outputs: [{ ...outputs[0], segments: [{ id: 'run-other', count: 12, direction: 'forward' }] }] },
      { outputs: [{ ...outputs[0], segments: [{ count: 12, direction: 'reverse' }] }] },
    ].map(change => ({ link: { ...link, readiness: { ...readiness, ...change } } })),
  ]) {
    let current = live;
    const consume = captureCompPress(event, context, () => current);
    current = changed && { ...live, ...changed };
    assert.equal(consume(target), false, JSON.stringify(changed));
    current = live;
    assert.equal(consume(target), false, 'a denied click is spent');
  }
});

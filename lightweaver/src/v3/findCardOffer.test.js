import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { isCardLinkConnected } from '../lib/cardConnectionFlow.js';
import { cardForProject, lastPieceForCard } from '../lib/cardMemory.js';
import { isBenchProjectEvidence } from '../lib/benchConfig.js';
import { wifiJoinPending } from '../lib/wifiJoinPending.js';
import { cardSearchMessage } from '../lib/cardSearchStatus.js';

const sky = 'lw-010203040501', spirit = 'lw-010203040502';
const project = { id: 'mandala', name: 'Tree', cardBinding: { cardId: sky } };
const paired = { id: spirit, pickerSelectionId: 'current' };
const status = { app: 'Lightweaver', provisioningContractVersion: 1, cardId: spirit,
  bootId: 'boot', firmwareVersion: '1.9.1', buildId: 'a'.repeat(40), projectId: 'mandala', projectName: 'Mandala Test',
  runtimePhase: 'ready', commandReady: true, knownGoodProject: true, outputReady: true, playbackReady: true };

// Render just the search hook. No effect runs and no transport is available.
const bindings = { ...React, isCardLinkConnected, cardForProject, lastPieceForCard, cardSearchMessage,
  wifiJoinPending, isBenchProjectEvidence, readPersistedCardIdentity: () => paired,
  useFoundCard: () => ({ project, memory: { accountCards: [] } }) };
const source = readFileSync(new URL('./useFindCard.js', import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '').replace('export function useFindCard', 'function useFindCard');
const useFindCard = Function(...Object.keys(bindings), source + '\nreturn useFindCard;')(...Object.values(bindings));
function find(readiness = {}, link = {}) {
  let result;
  function ReadOffer() {
    result = useFindCard({ cardLink: { state: 'connected-direct', card: { id: spirit }, expectedCard: paired,
      validatedBootId: 'boot', readiness: { ...status, ...readiness }, ...link } });
    return null;
  }
  renderToStaticMarkup(React.createElement(ReadOffer));
  return result;
}

test('a fresh answer from the selected card outweighs an older binding for the find offer only', () => {
  for (const state of ['connected-direct', 'connected-bridge']) {
    const result = find({}, { state });
    assert.equal(result.liveId, spirit);
    assert.equal(result.elsewhere, false);
    assert.equal(project.cardBinding.cardId, sky);
  }
});

test('an unrelated project or uncertain report never overrides the historical association', () => {
  for (const evidence of [{ projectId: 'tree', projectName: 'Tree' }, { piece: { id: 'tree' } },
    { bootId: 'new' }, { provisionalSetup: true }, { playbackReady: false }, { wifi: { transitionPending: true } },
    { wifi: { networkBindingsPending: true } }, { ok: false }, { wiringProbation: { active: true } }, { hasCandidate: true }]) {
    assert.equal(find(evidence).elsewhere, true, JSON.stringify(evidence));
  }
  for (const link of [{ validatedBootId: '' }, { missedPings: 1 }, { requiresStableRevalidation: true },
    { expectedCard: { ...paired, pickerSelectionId: 'different' } }, { handoffCorrelation: {} },
    { expectedCard: null }, { card: { id: 'lw-010203040503' } }, { cardBlank: true }]) {
    assert.equal(find({}, link).elsewhere, true, JSON.stringify(link));
  }
  assert.equal(find({ commandReady: false }).connected, false);
  assert.equal(find({}, { state: 'revalidating' }).connected, false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { isCardLinkConnected } from '../lib/cardConnectionFlow.js';
import { cardForProject, lastPieceForCard } from '../lib/cardMemory.js';
import { isBenchProjectEvidence } from '../lib/benchConfig.js';
import { wifiJoinPending } from '../lib/wifiJoinPending.js';
import { NO_ANSWER, NO_OTHER, cardSearchMessage, mergeFoundCard, searchRowStatus, whereItLooked, wifiScanPending } from '../lib/cardSearchStatus.js';

const sky = 'lw-010203040501', spirit = 'lw-010203040502';
const project = { id: 'mandala', name: 'Tree', cardBinding: { cardId: sky } };
const paired = { id: spirit, pickerSelectionId: 'current' };
const status = { app: 'Lightweaver', provisioningContractVersion: 1, cardId: spirit,
  bootId: 'boot', firmwareVersion: '1.9.1', buildId: 'a'.repeat(40), projectId: 'mandala', projectName: 'Mandala Test',
  runtimePhase: 'ready', commandReady: true, knownGoodProject: true, outputReady: true, playbackReady: true };

// Render just the search hook. No effect runs and no transport is available.
const bindings = { ...React, NO_ANSWER, NO_OTHER, isCardLinkConnected, cardForProject, lastPieceForCard, cardSearchMessage, searchRowStatus,
  wifiJoinPending, isBenchProjectEvidence, readPersistedCardIdentity: () => paired,
  useFoundCard: () => ({ project, memory: { accountCards: [] } }) };
const source = readFileSync(new URL('./useFindCard.js', import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '').replace('export function useFindCard', 'function useFindCard');
function find(readiness = {}, link = {}, firstCable, overrides = {}) {
  const hooks = { ...bindings, ...overrides };
  const useFindCard = Function(...Object.keys(hooks), source + '\nreturn useFindCard;')(...Object.values(hooks));
  let result;
  function ReadOffer() {
    result = useFindCard({ firstCable, cardLink: { state: 'connected-direct', card: { id: spirit }, expectedCard: paired,
      validatedBootId: 'boot', readiness: { ...status, ...readiness }, ...link } });
    return null;
  }
  renderToStaticMarkup(React.createElement(ReadOffer));
  return result;
}

function cablePanel(overrides = {}) {
  const hello = { cardId: spirit, bootId: 'boot', wifi: { stationIp: '192.168.42.73', transition: 'station' } };
  const card = { id: spirit, usb: { hello, onWifi: true, canJoin: true } };
  // Retain the mounted search panel's state across a tab change. Only the
  // active hostname answers. The USB-reported station address stays silent.
  const slots = [];
  let index;
  const hooks = {
    mergeFoundCard, wifiScanPending,
    // Abort controllers outlive a render just like the search rows.
    useRef(initial) {
      const slot = index++;
      if (slot >= slots.length) slots.push({ current: initial });
      return slots[slot];
    },
    useState(initial) {
      const slot = index++;
      if (slot >= slots.length) slots.push(initial);
      return [slots[slot], change => { slots[slot] = typeof change === 'function' ? change(slots[slot]) : change; }];
    },
    chooseUsbCard: async () => ({ ok: true, card }),
    cardSwitchPending: () => false, captureUsbSelection: () => ({ paired }),
    searchPickerCards: async () => ({ cards: [] }),
    ...overrides,
  };
  function select(id, generation, link = {}) {
    index = 0;
    return find({ cardId: id }, { card: { id }, expectedCard: { id }, host: id + '.local',
      operationGeneration: generation, ...link }, null, hooks);
  }
  return { select, card };
}

test('a selected card also answering on USB cannot become a Wi-Fi setup offer when another card is selected', async () => {
  const { select, card } = cablePanel();
  await select(spirit, 1).lookOnUsb();
  const here = select(spirit, 1);
  assert.equal(whereItLooked(here, here.found, true), 'This card is connected on Wi-Fi. The same card also answered on the USB cable.');
  assert.deepEqual(here.found, []);
  const other = select(sky, 2);
  assert.deepEqual(other.found, [], 'a tab change is not a failed Wi-Fi search for the previous card');
  assert.deepEqual(other.cableIds, []);
  assert.deepEqual(select(spirit, 3).cableIds, [], 'a new connection needs a new cable check');
  await select(sky, 4).lookOnUsb();
  const fresh = select(sky, 4);
  assert.deepEqual(fresh.found, [card], 'a deliberate fresh check can still find a different cable-only card');
  assert.deepEqual(fresh.cableIds, [spirit]);
});

test('a late matching USB answer stays with the original connection, not the newly selected card', async () => {
  let finish;
  const { select, card } = cablePanel({ chooseUsbCard: () => new Promise(resolve => { finish = resolve; }) });
  const checking = select(spirit, 1).lookOnUsb();
  select(sky, 2);
  finish({ ok: true, card });
  await checking;
  for (const result of [select(sky, 2), select(spirit, 3), select(spirit, 1, { validatedBootId: 'another' }),
    select(spirit, 1, { disconnectGeneration: 1 }), select(spirit, 1, { expectedCard: paired })]) {
    assert.deepEqual(result.found, []);
    assert.deepEqual(result.cableIds, []);
  }
});

test('a fresh cable check keeps a pending handoff distinct and refuses to use a different station reply', async () => {
  const { select, card } = cablePanel({
    searchPickerCards: async ({ onCard }) => onCard({ id: 'lw-987654320502', exactWrites: true }),
  });
  card.usb.hello.wifi.transitionPending = true;
  await select(sky, 1).lookOnUsb();
  const result = select(sky, 1);
  assert.deepEqual(result.found, [{ ...card, wifiPending: true }]);
  assert.equal(result.usbStarted(result.found[0], new AbortController()), false);
});

test('Find another card retires cable evidence and uses Wi-Fi alone, including Look again', async () => {
  for (const hasCable of [false, true]) {
    const calls = [];
    // Card Home passes an empty string before any USB setup or identification.
    const firstCable = hasCable ? { id: spirit, retire: () => calls.push('retire') } : '';
    const offer = find({}, {}, firstCable, {
      stopQuietCardSearch: () => {},
      readUsbCards: async () => { calls.push('usb'); return []; },
      searchPickerCards: async () => { calls.push('wifi'); return { cards: [] }; },
    });
    await offer.look({ others: true });
    assert.deepEqual(calls, hasCable ? ['retire', 'wifi'] : ['wifi']);
    calls.length = 0;
    await offer.look({ others: true });
    assert.deepEqual(calls, hasCable ? ['retire', 'wifi'] : ['wifi']);
    calls.length = 0;
    offer.reset();
    assert.deepEqual(calls, hasCable ? ['retire'] : []);
  }
});

test('a new search cannot reuse a cable answer or a late station check', async () => {
  const calls = [];
  let release;
  const { select } = cablePanel({
    stopQuietCardSearch() {},
    readUsbCards: async () => { calls.push('usb'); return []; },
    searchPickerCards: async ({ sweep, onCard }) => {
      if (!sweep) await new Promise(resolve => { release = () => { onCard({ id: spirit, exactWrites: true }); resolve(); }; });
      return { cards: [] };
    },
  });
  const pending = select(sky, 1).lookOnUsb();
  await new Promise(resolve => setImmediate(resolve));
  const checked = select(sky, 1);
  assert.deepEqual(checked.cableIds, [spirit]);
  assert.equal(checked.checkingUsbWifi, true);
  await checked.look({ others: true });
  release();
  await pending;
  const after = select(sky, 1);
  assert.deepEqual(calls, []);
  assert.deepEqual(after.found, []);
  assert.deepEqual(after.cableIds, []);
  assert.equal(after.checkingUsbWifi, false);
  assert.equal(after.cableState, '');
});

test('a connected switch and a repeat after losing the live connection do not open cables', async () => {
  const calls = [];
  const { select } = cablePanel({
    stopQuietCardSearch() {},
    readUsbCards: async () => { calls.push('usb'); return []; },
    searchPickerCards: async () => { calls.push('list'); return { cards: [] }; },
    directReach: async () => ({ state: 'allowed' }),
    findCardById: async () => { calls.push('wifi'); return { ok: false, reason: 'not-found' }; },
  });
  await select(spirit, 1).look();
  await select(spirit, 1).look({ others: true });
  const disconnected = () => select(spirit, 1, { state: 'disconnected' });
  assert.equal(disconnected().message, NO_OTHER);
  await disconnected().look();
  assert.equal(disconnected().message, NO_ANSWER);
  await disconnected().look();
  assert.deepEqual(calls, ['wifi', 'list', 'wifi', 'wifi']);
});

test('neither a failed nor a stopped list search grants permission to open a cable', async () => {
  const calls = [];
  const { select } = cablePanel({
    stopQuietCardSearch() {},
    readUsbCards: async () => { calls.push('usb'); return []; },
    searchPickerCards: async () => { throw new Error('scan interrupted'); },
    directReach: async () => ({ state: 'allowed' }),
    findCardById: async () => { calls.push('wifi'); return { ok: false, reason: 'not-found' }; },
  });
  await select(spirit, 1).look({ others: true });
  const disconnected = () => select(spirit, 1, { state: 'disconnected' });
  assert.match(disconnected().message, /finish connecting/);
  await disconnected().look();
  disconnected().stop();
  await disconnected().look();
  assert.deepEqual(calls, ['wifi', 'wifi']);
});

test('a disconnected first Find can still discover a remembered cable', async () => {
  const calls = [];
  const offer = find({}, { state: 'disconnected' }, '', {
    stopQuietCardSearch() {},
    readUsbCards: async () => { calls.push('usb'); return []; },
    directReach: async () => ({ state: 'allowed' }),
    findCardById: async () => { calls.push('wifi'); return { ok: false, reason: 'not-found' }; },
  });
  await offer.look();
  assert.deepEqual(calls, ['usb', 'wifi']);
});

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

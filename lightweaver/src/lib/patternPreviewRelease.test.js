import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLivePreviewControlPayload } from './cardLiveControl.js';
import { CUSTOMER_CONTROL_WIRE_FIELDS } from './cardCustomerControlContract.js';
import { captureCardOwnLook, releasePatternPreview } from './patternPreviewRelease.js';

const installed = 'lightweaver-section-layout';
const intent = { patternId: 'ocean', brightness: .06, speed: .5, syncZones: true };
const payload = buildLivePreviewControlPayload(intent);
const controls = Object.fromEntries(CUSTOMER_CONTROL_WIRE_FIELDS
  .filter(({ wire }) => payload[wire] !== undefined)
  .map(({ wire, control }) => [control, payload[wire]]));

function fixture() {
  const captured = {
    status: {
      cardId: 'test-card', bootId: 'boot-a', projectId: 'piece', projectRevision: 14,
      projectFingerprint: 'fingerprint', projectHead: 'head', wiringDigest: 'wiring',
      streaming: false, currentLookId: installed, currentPatternId: installed,
      currentLookIndex: 1, playlist: { playing: false },
    },
    zones: {
      syncZones: false, blackout: false,
      zones: ['plasma', 'fire', 'aurora', 'fire', 'scanner'].map((patternId, index) => ({
        id: 'zone-' + index, patternId, brightness: (index + 1) / 8,
      })),
    },
  };
  const live = structuredClone(captured);
  live.status.currentLookId = live.status.currentPatternId = '';
  live.status.currentLookIndex = -1;
  live.zones.syncZones = true;
  for (const zone of live.zones.zones) Object.assign(zone, controls);
  const sent = [];
  const options = {
    intent,
    readStatus: async () => structuredClone(live.status),
    readZones: async () => structuredClone(live.zones),
    postControl: async (body, options) => {
      sent.push(body);
      assert.equal(options.expectedCardId, captured.status.cardId);
      assert.equal(options.previewArbitration.isCurrent(), true);
      Object.assign(live, structuredClone(captured));
      return { ok: true };
    },
  };
  return { captured, live, options, sent };
}

test('one installed look restores all five original renderers without defaults or saving', async () => {
  const { captured, live, options, sent } = fixture();
  assert.deepEqual(await releasePatternPreview(captured, options), { released: true });
  assert.deepEqual(sent, [{ patternId: installed, syncZones: false }]);
  assert.deepEqual(live, captured);
  assert.deepEqual(await releasePatternPreview(captured, options), { released: true });
  assert.equal(sent.length, 1);
});

test('one adjusted section in an unnamed project restores only that section', async () => {
  const { captured, live, options, sent } = fixture();
  captured.status = structuredClone(live.status);
  live.zones.syncZones = false;
  live.zones.zones.splice(1, 4, ...structuredClone(captured.zones.zones.slice(1)));
  options.intent = { ...intent, zone: 'zone-0', syncZones: false };
  assert.equal((await releasePatternPreview(captured, options)).released, true);
  assert.deepEqual(sent, [{ patternId: 'plasma', brightness: .125, zone: 'zone-0', syncZones: false }]);
});

test('success requires the actual original look on every zone, even after a positive reply', async () => {
  const { captured, options, live } = fixture();
  options.postControl = async () => {
    live.status = structuredClone(captured.status);
    return { ok: true };
  };
  assert.equal((await releasePatternPreview(captured, options)).released, false);
});

test('a newer boot, project, wiring, stream, playlist or look cannot be overwritten', async () => {
  for (const change of [
    { bootId: 'boot-b' }, { cardId: 'other' }, { projectHead: 'changed' },
    { projectRevision: 15 }, { wiringDigest: 'changed' }, { streaming: true },
    { playlist: { playing: true } }, { frameSource: 'artnet' }, { commandReady: false },
    { currentLookId: 'different' },
  ]) {
    const { captured, options, sent, live } = fixture();
    Object.assign(live.status, change);
    assert.equal((await releasePatternPreview(captured, options)).released, false, JSON.stringify(change));
    assert.deepEqual(sent, []);
  }
});

test('a newer edit or disconnect between reads cancels the return', async () => {
  for (const when of ['tuning', 'switch', 'disconnect']) {
    const { captured, options, sent, live } = fixture();
    if (when === 'tuning') live.zones.zones[4].brightness = .25;
    const read = options.readZones;
    options.readZones = async () => {
      if (when === 'switch') live.status.currentLookId = 'newer';
      if (when === 'disconnect') connected = false;
      return read();
    };
    let connected = true;
    options.isCurrent = () => connected;
    assert.equal((await releasePatternPreview(captured, options)).released, false);
    assert.deepEqual(sent, []);
  }
});

test('capture requires one consistent card and selection around the zones read', async () => {
  const { options, live } = fixture();
  assert.deepEqual(await captureCardOwnLook(options), live);
  const read = options.readZones;
  options.readZones = async () => {
    live.status.bootId = 'boot-b';
    return read();
  };
  assert.equal(await captureCardOwnLook(options), null);
  delete live.status.bootId;
  assert.equal(await captureCardOwnLook(options), null);
});

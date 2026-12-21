import assert from 'node:assert/strict';
import test from 'node:test';
import { sampleConnections } from './usb-reliability.mjs';

const card = {
  cardId: 'lw-0123456789ab', bootId: 'boot-1', buildId: 'dev', buildNumber: 0, firmwareVersion: '1.8.0',
  projectRevision: 3, projectFingerprint: 'a'.repeat(64), projectHead: 'b'.repeat(64), commandReady: true,
  controls: { eventCounts: { next: 0, previous: 0 } }, wifi: { ssid: 'private', password: 'private' },
};

function setup({ initial = {}, usb = {}, status = {}, info = {} } = {}) {
  const calls = [];
  const results = [];
  let ms = 0;
  const options = {
    cardId: card.cardId, host: 'card.local', interval: 0, cycles: 3, record: row => results.push(row),
    now: () => ms,
    usb: { async hello() { calls.push('USB'); ms += 20; return { ...card, ...usb }; } },
    http: { async get(host, path) {
      assert.equal(host, 'card.local');
      calls.push(path);
      ms += 10;
      return { ...card, ...(calls.length === 1 ? initial : path === '/api/status' ? status : info) };
    } },
  };
  return { calls, results, options };
}

test('first-attempt checks record one USB open per sample and leave Wi-Fi data out of results', async () => {
  const { calls, results, options } = setup();
  assert.equal(await sampleConnections(options), 3);
  assert.deepEqual(calls, ['/api/firmware-info', ...Array(3).fill(['USB', '/api/status', '/api/firmware-info']).flat()]);
  assert.deepEqual(results.map(r => [r.ok, r.streak, r.usbMs, r.lanMs, r.totalMs]),
    [1, 2, 3].map(i => [true, i, 20, 10, 40]));
  assert.doesNotMatch(JSON.stringify(results), /private|password|ssid/);
});

test('invalid count and an unready or different card fail before opening a USB port', async () => {
  for (const initial of [{ cardId: 'lw-111111111111' }, { commandReady: false }, { safeMode: true }, { projectFingerprint: '' }]) {
    const { calls, options } = setup({ initial });
    await assert.rejects(sampleConnections(options));
    assert.deepEqual(calls, ['/api/firmware-info']);
  }
  for (const cycles of [0, -1, 2.5, 1001, NaN]) {
    const { calls, options } = setup();
    await assert.rejects(sampleConnections({ ...options, cycles }));
    assert.deepEqual(calls, []);
  }
});

test('a reboot, stale build, modified project, safe mode or phantom Next press breaks the streak', async () => {
  for (const [change, reason] of [
    [{ usb: { bootId: 'boot-2' } }, /USB mismatch: bootId/],
    [{ usb: { buildNumber: 3 } }, /USB mismatch: buildNumber/],
    [{ status: { projectRevision: 4 } }, /LAN mismatch: projectRevision/],
    [{ status: { safeMode: true } }, /LAN check failed/],
    [{ info: { projectHead: 'c'.repeat(64) } }, /firmware-info mismatch: projectHead/],
    [{ info: { controls: { eventCounts: { next: 1, previous: 0 } } } }, /control event mismatch: next/],
  ]) {
    const { calls, results, options } = setup(change);
    await assert.rejects(sampleConnections(options), reason);
    assert.equal(calls.filter(x => x === 'USB').length, 1);
    assert.deepEqual(results.map(r => [r.ok, r.streak]), [[false, 0]]);
  }
});

test('a transport error cannot echo a raw reply or trigger a hidden retry', async () => {
  const { results, options } = setup();
  let attempts = 0;
  options.usb.hello = async () => {
    if (++attempts === 2) throw new Error('private');
    return card;
  };
  await assert.rejects(sampleConnections(options), /cycle 2: USB check failed/);
  assert.equal(attempts, 2);
  assert.deepEqual(results.map(r => r.streak), [1, 0]);
  assert.doesNotMatch(JSON.stringify(results), /private/);
});

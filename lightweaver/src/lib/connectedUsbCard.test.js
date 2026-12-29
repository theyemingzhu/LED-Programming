import test from 'node:test';
import assert from 'node:assert/strict';
import { connectedUsbIdentity, captureConnectedUsb, protectsConnectedCard, verifiedSetupUsbId, connectedSetupUsbId } from './connectedUsbCard.js';

const id = 'lw-aabbccddeeff';
const other = 'lw-112233445566';
function inspection() {
  const hello = { cardId: id, bootId: 'current', cardName: 'Spirit' };
  const hardware = { cardId: id, mac: 'ff:ee:dd:cc:bb:aa' };
  const port = { connected: true };
  const link = {
    card: { id }, expectedCard: { id }, host: 'lightweaver.local', state: 'connected-direct',
    validatedBootId: 'current', disconnectGeneration: 1, operationGeneration: 2,
    readiness: {
      app: 'Lightweaver', provisioningContractVersion: 1, firmwareVersion: '1.0.0',
      buildId: 'a'.repeat(40), cardId: id, bootId: 'current', runtimePhase: 'ready',
      knownGoodProject: true, commandReady: true, outputReady: true, projectId: 'mandala',
      projectName: 'Mandala', cardNameSupported: true, cardName: 'Spirit',
    },
  };
  return { port, hello, hardware, link };
}

test('setup records only the exact USB station reply and does not imply a live cable after the install reboot', () => {
  const { port, hello, link } = inspection();
  const session = { identity: hello };
  const reply = { identity: hello, state: 'station', stationIp: '192.168.42.73' };
  const active = captureConnectedUsb(link, { port, hello });
  const setupId = verifiedSetupUsbId({ cardId: id }, session, reply);
  assert.equal(setupId, id);
  port.connected = false;
  link.readiness.bootId = link.validatedBootId = 'after-install';
  link.operationGeneration++;
  assert.equal(connectedUsbIdentity(link, active), null);
  assert.equal(connectedSetupUsbId(link, setupId), id);
  for (const change of [
    { state: 'disconnected' }, { card: { id: other } }, { expectedCard: { id: other } },
    { readiness: { ...link.readiness, cardId: other } }, { validatedBootId: 'earlier' },
    { missedPings: 1 }, { requiresStableRevalidation: true }, { handoffCorrelation: {} },
  ]) assert.equal(connectedSetupUsbId({ ...link, ...change }, setupId), '');
  for (const [expected, current, outcome] of [
    [{ cardId: other }, session, reply], [{ cardId: id }, null, reply],
    [{ cardId: id }, session, { ...reply, identity: { ...hello } }],
    [{ cardId: id }, session, { ...reply, state: 'failed' }],
    [{ cardId: id }, session, { ...reply, stationIp: '' }],
  ]) assert.equal(verifiedSetupUsbId(expected, current, outcome), '');
});

test('the connected-card refusal names the matching runtime or freshly read chip', () => {
  const { link, port, hello, hardware } = inspection();
  for (const answer of [{ port, hello }, { port, hardware }]) {
    const proof = captureConnectedUsb(link, answer);
    assert.deepEqual(connectedUsbIdentity(link, proof), { id, name: 'Spirit' });
    assert.deepEqual(connectedUsbIdentity(structuredClone(link), proof), { id, name: 'Spirit' });
  }
  delete link.readiness.cardNameSupported;
  assert.deepEqual(connectedUsbIdentity(link, captureConnectedUsb(link, { port, hardware })), { id, name: '' });
  assert.deepEqual(connectedUsbIdentity(link, captureConnectedUsb(link, { port, hello })), { id, name: 'Spirit' });
});

test('a remembered socket, mismatched board or conflicting evidence cannot identify the cable', () => {
  const { link, hello, hardware, port } = inspection();
  for (const answer of [
    { port }, { port: { connected: true, cardId: id }, pairedId: id }, { hello }, { port, hardware: { cardId: id } },
    { port, hardware: { ...hardware, mac: '00:00:00:00:00:00' } }, { port, hello: { ...hello, cardId: other } },
    { port, hello, hardware: { ...hardware, cardId: other } }, { port: { connected: false }, hello },
  ]) assert.equal(captureConnectedUsb(link, answer), null);
});

test('a changed USB or Wi-Fi connection retires the visible identity and settings shortcut', () => {
  for (const change of [
    ({ port }) => { port.connected = false; },
    ({ link }) => { link.state = 'disconnected'; },
    ({ link }) => { link.host = '192.168.1.41'; },
    ({ link }) => { link.card.id = other; },
    ({ link }) => { link.expectedCard.id = other; },
    ({ link }) => { link.readiness.cardId = other; },
    ({ link }) => { link.validatedBootId = link.readiness.bootId = 'restarted'; },
    ({ link }) => { link.operationGeneration += 1; },
    ({ link }) => { link.disconnectGeneration += 1; },
    ({ link }) => { link.requiresStableRevalidation = true; },
  ]) {
    const sample = inspection();
    const proof = captureConnectedUsb(sample.link, sample);
    assert.ok(proof);
    change(sample);
    assert.equal(connectedUsbIdentity(sample.link, proof), null, String(change));
  }
});

test('protection does not depend on display proof or a configured project', () => {
  const { link } = inspection();
  assert.equal(protectsConnectedCard(link, id), true);
  assert.equal(protectsConnectedCard(link, other), false);
  link.readiness.knownGoodProject = false;
  link.readiness.commandReady = false;
  assert.equal(protectsConnectedCard(link, id), true);
  link.state = 'disconnected';
  assert.equal(protectsConnectedCard(link, id), false);
});

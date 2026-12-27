import test from 'node:test';
import assert from 'node:assert/strict';
import { bootstrapStudioCardConnection, waitForCardStartup } from './studioCardBootstrap.js';
import { initialCardLinkState, reduceCardLink } from './cardLink.js';

const id = 'lw-112233445566';
const other = 'lw-112233445567';
const host = 'lightweaver.local';

async function returning({ hosted = false, firstVisit = false, afterActivation } = {}) {
  const paired = { id, firmwareVersion: '1.0', buildId: 'build', pickerSelectionId: 'pick-1' };
  if (firstVisit) delete paired.pickerSelectionId;
  const readiness = { app: 'Lightweaver', provisioningContractVersion: 1, cardId: id, bootId: 'boot-a', firmwareVersion: '1.0',
    buildId: 'build', projectId: 'lotus', projectRevision: 1, projectFingerprint: 'ab'.repeat(16),
    runtimePhase: 'ready', commandReady: true, knownGoodProject: true, outputReady: true };
  const link = initialCardLinkState(host);
  if (!hosted) Object.assign(link, reduceCardLink(link, { type: 'connecting', via: 'direct', host }));
  const log = [];
  const started = Promise.withResolvers();
  const answer = Promise.withResolvers();
  const boot = bootstrapStudioCardConnection({
    bootstrapLink: async () => link, getLinkState: () => link, readIdentity: () => paired,
    candidateHosts: () => [host], readHost: () => host, grantedPort: async () => null,
    probeTransport: async () => {
      log.push('read');
      started.resolve();
      return answer.promise;
    },
    activateTransport: probe => {
      Object.assign(link, reduceCardLink(link, { type: 'direct-status', connected: true, host,
        card: probe.card, readiness: probe.readiness, expectedCard: paired }));
      afterActivation?.(link);
      return { ...probe, cardId: probe.card.id, bootId: probe.readiness.bootId };
    },
    persistIdentity: () => {},
  });
  await started.promise;
  const complete = async (status = readiness) => {
    answer.resolve(status ? { connected: true, card: { id: status.cardId }, host, readiness: status } : { connected: false });
    await boot;
  };
  return { paired, link, readiness, log, complete };
}

test('an addressless artwork may wait for the one existing direct check of its returning card', async () => {
  for (const hosted of [false, true]) {
    const { log, complete, link } = await returning({ hosted, firstVisit: !hosted });
    const selected = waitForCardStartup(id);
    assert.equal(await waitForCardStartup(other), null);
    await complete();
    assert.equal(await selected, link);
    assert.deepEqual(log, ['read']);
    assert.equal(await waitForCardStartup(id), null, 'there is no cached permission to open');
  }
});

test('a replaced startup operation, boot, route or installed project cannot finish a previous press', async () => {
  for (const change of ['superseded', 'boot', 'address', 'project']) {
    const { complete } = await returning({ afterActivation(link) {
      if (change === 'boot') {
        link.validatedBootId = 'changed';
        link.readiness = { ...link.readiness, bootId: 'changed' };
      }
      if (change === 'address') link.host = 'other.local';
      if (change === 'project') link.readiness = { ...link.readiness, projectRevision: 2 };
    } });
    const selected = waitForCardStartup(id);
    if (change === 'superseded') await (await returning()).complete();
    await complete();
    assert.equal(await selected, null, change);
  }
});

test('offline, changed or superseded checks never carry a waiting artwork into another selection', async () => {
  for (const change of ['offline', 'card', 'picker', 'operation', 'disconnect', 'cancel', 'reassigned', 'joining', 'not ready']) {
    const { log, paired, link, readiness, complete } = await returning();
    const controller = new AbortController();
    let assigned = true;
    const selected = waitForCardStartup(id, { signal: controller.signal, current: () => assigned });
    if (change === 'picker') paired.pickerSelectionId = 'pick-2';
    if (change === 'operation') link.operationGeneration++;
    if (change === 'disconnect') link.disconnectGeneration++;
    if (change === 'cancel') controller.abort();
    if (change === 'reassigned') assigned = false;
    if (change === 'card') readiness.cardId = other;
    if (change === 'joining') readiness.wifi = { transitionPending: true };
    if (change === 'not ready') readiness.commandReady = false;
    await complete(change === 'offline' ? null : readiness);
    assert.equal(await selected, null, change);
    assert.deepEqual(log, ['read'], change);
  }
});

test('closing Projects or timing out stops waiting without cancelling or starting another connection', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { complete, log } = await returning();
  const controller = new AbortController();
  const closing = waitForCardStartup(id, { signal: controller.signal });
  const expired = waitForCardStartup(id);
  controller.abort();
  assert.equal(await closing, null);
  t.mock.timers.tick(10000);
  assert.equal(await expired, null);
  await complete();
  assert.deepEqual(log, ['read']);
});

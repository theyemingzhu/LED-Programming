#!/usr/bin/env node
// Read-only, first-attempt proof. A cycle opens USB once and compares the
// reply to two network reads. Exit on the first failure, never hide a retry.
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { httpClient, usbClient } from '../bench-rig.mjs';

function identity(info) {
  const { cardId, bootId, buildId, buildNumber, firmwareVersion, projectRevision, projectFingerprint } = info;
  if (!bootId || !buildId || !firmwareVersion || !projectFingerprint
    || !Number.isSafeInteger(buildNumber) || !Number.isSafeInteger(projectRevision)) {
    throw new Error('Incomplete firmware or saved project identity.');
  }
  return { cardId, bootId, buildId, buildNumber, firmwareVersion, projectRevision, projectFingerprint };
}

function verify(expected, value, source) {
  for (const [key, item] of Object.entries(expected)) {
    if (item == null || value?.[key] !== item) throw new Error(`${source} mismatch: ${key}`);
  }
}

function assertReady(info, cardId) {
  if (info?.cardId !== cardId || info.commandReady !== true || info.safeMode) {
    throw new Error('Expected ready card not found.');
  }
}

export async function sampleConnections({
  http, usb, host, cardId, cycles, interval = 250, record, now = () => performance.now(),
}) {
  if (!host || !/^lw-[0-9a-f]{12}$/.test(cardId) || !Number.isInteger(cycles) || cycles < 1 || cycles > 1000
    || !Number.isFinite(interval) || interval < 0 || typeof record !== 'function') {
    throw new Error('Supply a host, exact card ID, recorder, 1–1000 cycles and a nonnegative interval.');
  }
  const initial = await http.get(host, '/api/firmware-info');
  assertReady(initial, cardId);
  const expected = identity(initial);
  const initialEvents = initial.controls?.eventCounts;
  const networkEvidence = initial.projectHead ? { ...expected, projectHead: initial.projectHead } : expected;

  for (let index = 1; index <= cycles; index++) {
    const started = now();
    const attempt = { index, at: new Date().toISOString(), ...expected, ok: false };
    let stage = 'USB';
    try {
      const hello = await usb.hello();
      attempt.usbMs = Math.round(now() - started);
      verify(expected, hello, stage);
      stage = 'LAN';
      const lanStarted = now();
      const status = await http.get(host, '/api/status');
      attempt.lanMs = Math.round(now() - lanStarted);
      verify(networkEvidence, status, stage);
      assertReady(status, cardId);
      stage = 'firmware-info';
      const info = await http.get(host, '/api/firmware-info');
      verify(networkEvidence, info, stage);
      assertReady(info, cardId);
      // On some adapters opening a port can look like a physical Next press.
      if (initialEvents) verify(initialEvents, info.controls?.eventCounts, 'control event');
      attempt.currentLookId = status.currentLookId;
      attempt.freeHeap = info.freeHeap;
      attempt.rssi = info.rssi;
      attempt.ok = true;
    } catch (error) {
      // Never include a raw serial reply, HTTP body or credential in evidence.
      attempt.error = /^(USB|LAN|firmware-info|control event) mismatch: \w+$/.test(error?.message)
        ? error.message : `${stage} check failed`;
    }
    record({ ...attempt, streak: attempt.ok ? index : 0, totalMs: Math.round(now() - started) });
    if (!attempt.ok) throw new Error(`Stopped at cycle ${index}: ${attempt.error}`);
    if (index < cycles && interval) await delay(interval);
  }
  return cycles;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [cardId, host, port, count = '50'] = process.argv.slice(2);
  if (!host || !port) throw new Error('Usage: node scripts/test-station/usb-reliability.mjs CARD_ID HOST PORT [COUNT]');
  await sampleConnections({
    http: httpClient, usb: usbClient(port), host, cardId, cycles: Number(count),
    record: result => console.log(JSON.stringify(result)),
  });
}

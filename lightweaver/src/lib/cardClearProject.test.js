import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CLEAR_PROJECT_CONFIRM_TOKEN,
  CLEAR_PROJECT_MIN_BRIDGE_VERSION,
  ClearProjectError,
  clearCardProject,
} from './cardClearProject.js';

function okResponse(body = { ok: true, accepted: true, wifiPreserved: true, requiresReboot: true }) {
  return { ok: true, status: 202, json: async () => body };
}

test('a discovery recovery clear checks its target after preflight and never resends after a lost reply', async () => {
  for (const changed of [false, true]) {
    let selected = true;
    let sent = 0;
    await assert.rejects(clearCardProject({
      host: 'lightweaver.local', direct: true,
      verifyDiscovery: () => { if (!selected) throw new Error('selection changed'); },
      guardImpl: async () => { selected = !changed; },
      fetchImpl: async () => { sent++; throw new TypeError('Failed to fetch'); },
      readStatusImpl: async () => ({ knownGoodProject: true }), waitImpl: async () => {},
    }));
    assert.equal(sent, changed ? 0 : 1);
  }
});

test('direct clear guards identity first, then posts the exact confirmation token', async () => {
  const calls = [];
  const response = await clearCardProject({
    host: 'lightweaver.local',
    direct: true,
    guardImpl: async host => { calls.push(['guard', host]); return null; },
    fetchImpl: async (url, init) => {
      calls.push(['fetch', url, init.method, init.body]);
      return okResponse();
    },
  });
  assert.equal(response.ok, true);
  assert.equal(response.wifiPreserved, true);
  assert.deepEqual(calls[0], ['guard', 'lightweaver.local']);
  assert.equal(calls[1][1], 'http://lightweaver.local/api/clear-project');
  assert.equal(calls[1][2], 'POST');
  assert.deepEqual(JSON.parse(calls[1][3]), { confirm: CLEAR_PROJECT_CONFIRM_TOKEN });
});

test('a refused direct clear surfaces the card error and reason', async () => {
  await assert.rejects(
    clearCardProject({
      host: 'lightweaver.local',
      direct: true,
      guardImpl: async () => null,
      fetchImpl: async () => ({ ok: false, status: 400, json: async () => ({ ok: false, error: 'missing confirmation' }) }),
    }),
    error => error instanceof ClearProjectError
      && error.reason === 'refused'
      && /missing confirmation/.test(error.message),
  );
});

test('the bridge path relays clear-project with the token', async () => {
  const sends = [];
  const response = await clearCardProject({
    host: 'lightweaver.local',
    direct: false,
    bridgeVersion: CLEAR_PROJECT_MIN_BRIDGE_VERSION,
    bridgeRequestImpl: async (type, payload, options) => {
      sends.push([type, payload, options.host]);
      return { ok: true, accepted: true, wifiPreserved: true };
    },
  });
  assert.equal(response.ok, true);
  assert.deepEqual(sends, [['clear-project', { confirm: 'CLEAR' }, 'lightweaver.local']]);
});

test('a pre-v5 bridge is refused with the firmware-update message before any send', async () => {
  let sent = 0;
  await assert.rejects(
    clearCardProject({
      host: 'lightweaver.local',
      direct: false,
      bridgeVersion: 4,
      bridgeRequestImpl: async () => { sent += 1; return { ok: true }; },
    }),
    error => error instanceof ClearProjectError && error.reason === 'bridge-too-old',
  );
  assert.equal(sent, 0, 'no bridge message may be sent to a card that has no relay for it');
});

test('a bridge reply without ok:true is never treated as cleared', async () => {
  await assert.rejects(
    clearCardProject({
      host: 'lightweaver.local',
      direct: false,
      bridgeVersion: 5,
      bridgeRequestImpl: async () => ({ accepted: true }),
    }),
    error => error instanceof ClearProjectError && error.reason === 'unacknowledged',
  );
});

// W1-6: the established link's transport wins over the page-protocol guess.
// With no window at all the guess is "bridge"; an explicit direct link must
// still post directly, and an explicit bridge link must still relay.
test('an explicit link transport overrides the page-protocol default', async () => {
  const calls = [];
  await clearCardProject({
    host: '192.168.18.70',
    transport: 'direct',
    guardImpl: async () => null,
    fetchImpl: async url => { calls.push(['fetch', url]); return okResponse(); },
    bridgeRequestImpl: async () => { throw new Error('bridge must not run for a direct link'); },
  });
  assert.deepEqual(calls, [['fetch', 'http://192.168.18.70/api/clear-project']]);

  const relayed = [];
  await clearCardProject({
    host: '192.168.18.70',
    transport: 'bridge',
    bridgeVersion: CLEAR_PROJECT_MIN_BRIDGE_VERSION,
    fetchImpl: async () => { throw new Error('direct fetch must not run for a bridge link'); },
    bridgeRequestImpl: async (type, payload) => { relayed.push([type, payload]); return { ok: true, accepted: true }; },
  });
  assert.deepEqual(relayed, [['clear-project', { confirm: CLEAR_PROJECT_CONFIRM_TOKEN }]]);
});

const abort = () => Object.assign(new Error('signal is aborted without reason'), { name: 'AbortError' });

test('a lost reply is settled by asking the card, not reported as a failure', async () => {
  let posts = 0;
  const response = await clearCardProject({
    host: 'lightweaver.local', direct: true, guardImpl: async () => null, waitImpl: async () => {},
    fetchImpl: async () => { posts += 1; throw abort(); },
    readStatusImpl: async () => ({ projectId: '', knownGoodProject: false }),
  });
  assert.equal(response.ok, true);
  assert.equal(posts, 1);
});

test('a card that still holds the setup after a lost reply is asked again', async () => {
  let posts = 0;
  const response = await clearCardProject({
    host: 'lightweaver.local', direct: true, guardImpl: async () => null, waitImpl: async () => {},
    fetchImpl: async () => { posts += 1; if (posts === 1) throw abort(); return okResponse(); },
    readStatusImpl: async () => ({ projectId: 'lightweaver-bench-discovery-v1', knownGoodProject: false }),
  });
  assert.equal(response.ok, true);
  assert.equal(posts, 2);
});

test('a card that never answers gets a plain sentence, never the browser\u2019s own words', async () => {
  await assert.rejects(
    clearCardProject({
      host: 'lightweaver.local', direct: true, guardImpl: async () => null, waitImpl: async () => {},
      fetchImpl: async () => { throw abort(); },
      readStatusImpl: async () => { throw abort(); },
    }),
    error => error instanceof ClearProjectError && error.reason === 'unconfirmed' && /did not confirm the clear/.test(error.message),
  );
});

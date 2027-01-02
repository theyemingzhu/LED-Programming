import test from 'node:test';
import assert from 'node:assert/strict';
import { serialPortCleanupState } from './flashConnection.js';
import { chooseUsbCard, meetJoinedCard, putUsbCardOnWifi, readUsbCards, recoverUsbJoin, scanFromUsbCard, usbCardRow } from './usbCards.js';

const hello = { cardId: 'lw-283e4e8fee68', bootId: 'b1', firmwareVersion: '1.9.1', buildId: 'x', buildNumber: 1, hasProject: true, projectId: 'p', projectName: 'Mandala', usbWifiChange: true, wifi: { stationIp: '', transition: 'ap' } };
const port = (more = {}) => ({ connected: true, readable: null, writable: null, getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }), ...more });
const cable = (more = {}) => { const calls = []; return { calls, session: async args => { calls.push(['open', args.expected]); return { close: async () => calls.push(['close']), ...more }; } }; };
const joined = { state: 'station', stationIp: '192.168.18.9', identity: { ...hello, bootId: 'boot-cable' }, handoffGeneration: 4 };
const status = more => ({ app: 'Lightweaver', cardId: hello.cardId, bootId: 'boot-cable', buildId: 'x',
  firmwareVersion: hello.firmwareVersion, buildNumber: hello.buildNumber, wifi: {}, ...more });
const pending = { transitionPending: true, transition: 'handoff-ready', stationIp: joined.stationIp, handoffGeneration: 4 };
const stable = { ...pending, transitionPending: false, transition: 'station', handoffGeneration: 0 };
const clock = () => { let at = 0; return { now: () => at, wait: async ms => { at += ms; } }; };
const quick = { wait: async () => {} };

test('reads every allowed cable that is free, and asks nobody', async () => {
  const other = port({ getInfo: () => ({ usbVendorId: 1, usbProductId: 2 }) });
  const serial = { getPorts: async () => [port(), port({ readable: {} }), other], requestPort: () => assert.fail('asked') };
  const rows = await readUsbCards({ serial, busyWaitMs: 0, hello: async () => hello });
  assert.deepEqual(rows.map(row => [row.id, row.projectTitle, row.usb.canJoin, row.usb.onWifi]), [[hello.cardId, 'Mandala', true, false]]);
  // A card that is plugged in and silent is told apart from no cable at all.
  let ports = null;
  assert.deepEqual(await readUsbCards({ serial, busyWaitMs: 0, hello: async () => null, onPorts: count => { ports = count; } }), []);
  assert.equal(ports, 2);
  // One that Studio itself is still reading is waited for, then asked.
  const held = port({ readable: {} });
  setTimeout(() => { held.readable = null; }, 20);
  assert.equal((await readUsbCards({ serial: { getPorts: async () => [held] }, hello: async () => hello })).length, 1);
});

test('a card that does not say what it holds is never called empty, and an old one cannot join', () => {
  const row = usbCardRow({ ...hello, hasProject: null, usbWifiChange: false }, port());
  assert.equal(row.noProject, false);
  assert.equal(row.usb.canJoin, false);
});

test('automatic and manual USB searches report read problems without another chooser, retry or private detail', async () => {
  for (const [code, expected] of [['usb-hello-unverified', /replied.*verify/i], ['usb-read-interrupted', /interrupted/i]]) {
    const cable = port();
    const calls = [];
    const messages = [];
    const options = {
      serial: { getPorts: async () => [cable], requestPort: async () => { calls.push('choose'); return cable; } },
      hello: async ({ requireOpen }) => {
        calls.push(requireOpen ? 'strict' : 'loose');
        throw Object.assign(new Error('private driver detail'), { code });
      },
      askOthers: async () => { calls.push('ask'); return 'freed'; },
      onProblem: message => messages.push(message),
    };
    assert.deepEqual(await readUsbCards(options), []);
    const chosen = await chooseUsbCard(options);
    assert.equal(chosen.ok, false);
    assert.equal(chosen.openFailed, true);
    assert.ok(!chosen.silent);
    assert.deepEqual(calls, ['strict', 'choose', 'strict']);
    assert.deepEqual(messages, [chosen.message]);
    assert.match(chosen.message, expected);
    assert.doesNotMatch(chosen.message, /private|did not answer|socket|restart|erase/i);
  }
});

test('automatic USB reports denied, busy and unavailable ports without treating them as silent', async () => {
  for (const [name, expected] of [
    ['NotAllowedError', /permission/i], ['SecurityError', /permission/i],
    ['NetworkError', /could not open|in use|busy/i], ['NotFoundError', /no longer available/i],
  ]) {
    const operations = [];
    const cable = port({
      open: async () => { operations.push('open'); throw new DOMException('private details', name); },
      close: async () => operations.push('close'),
    });
    const messages = [];
    const serial = { getPorts: async () => [cable], requestPort: () => operations.push('choose') };
    assert.deepEqual(await readUsbCards({ serial, onProblem: note => messages.push(note) }), []);
    assert.deepEqual(operations, ['open']);
    assert.equal(messages.length, 1, name);
    assert.match(messages[0], expected);
    assert.doesNotMatch(messages[0], /private|did not answer|eras|reset|socket/i);
  }
});

test('passive discovery leaves a held cable alone and retains a different card that answers', async () => {
  const operations = [];
  const held = port({ readable: { locked: true }, close: async () => operations.push('close') });
  const available = port();
  const messages = [];
  const options = {
    busyWaitMs: 0, onProblem: note => messages.push(note),
    hello: async args => { operations.push([args.port === available, args.requireOpen]); return hello; },
  };
  await readUsbCards({ ...options, serial: { getPorts: async () => [held] } });
  assert.match(messages.join(' '), /in use|busy/i);
  const rows = await readUsbCards({ ...options, serial: { getPorts: async () => [held, available] } });
  assert.deepEqual(rows.map(row => row.id), [hello.cardId]);
  assert.deepEqual(operations, [[true, true]]);
  assert.doesNotMatch(messages.join(' '), /did not answer|erase|reset/i);
});

test('automatic and manual pending opens give recovery advice and close only their late handles', async () => {
  await Promise.all([false, true].map(async manual => {
    const operations = [];
    let finish;
    const cable = port({
      open: async () => { operations.push('open'); await new Promise(resolve => { finish = resolve; }); },
      close: async () => operations.push('close'),
    });
    const serial = { getPorts: async () => [cable], requestPort: async () => { operations.push('choose'); return cable; } };
    const askOthers = async () => { operations.push('ask others'); return 'freed'; };
    let problem = '';
    try {
      if (manual) {
        const result = await chooseUsbCard({ serial, askOthers });
        assert.equal(result.ok, false);
        assert.ok(!result.silent);
        problem = result.message;
      } else await readUsbCards({ serial, onProblem: note => { problem = note; } });
      assert.match(problem, /still opening|did not open|open.*time|taking too long/i);
      assert.doesNotMatch(problem, /did not answer|erase|reset|socket/i);
      assert.equal(serialPortCleanupState(cable), 'pending');
      assert.deepEqual(operations, manual ? ['choose', 'open'] : ['open']);
    } finally {
      finish?.();
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.deepEqual(operations, manual ? ['choose', 'open', 'close'] : ['open', 'close']);
    assert.equal(serialPortCleanupState(cable), '');
  }));
});

test('a cancelled USB chooser does not start a read or fall back to a remembered port', async () => {
  const remembered = port();
  const chosen = port();
  const steps = [];
  let resolveChoice, cancelChoice;
  const options = {
    serial: {
      getPorts: async () => { steps.push('remembered'); return [remembered]; },
      requestPort: () => new Promise((resolve, reject) => {
        steps.push('chooser');
        resolveChoice = resolve;
        cancelChoice = reject;
      }),
    },
    onSelected: () => steps.push('selected'),
    free: async selected => { assert.equal(selected, chosen); steps.push('free'); return true; },
    hello: async ({ port }) => { assert.equal(port, chosen); steps.push('hello'); return hello; },
  };
  const first = chooseUsbCard(options);
  assert.deepEqual(steps, ['chooser']);
  cancelChoice(new DOMException('No port', 'NotFoundError'));
  const result = await first;
  assert.equal(result.ok, false);
  assert.deepEqual(steps, ['chooser']);
  assert.match(result.message, /browser did not return a USB port/i);
  const retry = chooseUsbCard(options);
  assert.deepEqual(steps, ['chooser', 'chooser']);
  resolveChoice(chosen);
  assert.equal((await retry).ok, true);
  assert.deepEqual(steps, ['chooser', 'chooser', 'selected', 'free', 'hello']);
});

test('an empty USB list says what to check; a silent card says what to do', async () => {
  const closed = { requestPort: async () => { throw Object.assign(new Error(), { name: 'NotFoundError' }); } };
  const none = await chooseUsbCard({ serial: closed });
  assert.match(none.message, /carries data/);
  assert.equal(none.silent, undefined);
  assert.doesNotMatch(none.message, /did not answer|new card/i);
  const silent = await chooseUsbCard({ serial: { requestPort: async () => port() }, hello: async () => null });
  assert.match(silent.message, /did not answer/);
  assert.doesNotMatch(silent.message, /erase|backup|new card/i);
  assert.equal(silent.silent, true);
});

test('networks come strongest first, each name once, and the cable is let go', async () => {
  const { calls, session } = cable({ scan: async () => ({ scanning: false, networks: [{ ssid: 'A', rssi: -80 }, { ssid: 'B', rssi: -40 }, { ssid: 'A', rssi: -50 }] }) });
  const list = await scanFromUsbCard({ port: port(), hello }, { session, ...quick });
  assert.deepEqual(list.map(item => [item.ssid, item.rssi]), [['B', -40], ['A', -50]]);
  assert.deepEqual(calls.at(-1), ['close']);
});

test('the new network is confirmed only to the same card', async () => {
  const { session } = cable({ join: async () => joined });
  const acks = [];
  const replies = [null, status({ wifi: pending }), status({ wifi: pending }), status({ wifi: stable })];
  const ok = await putUsbCardOnWifi({ port: port(), hello }, {}, { session, ...clock(), readStatus: async () => replies.shift(), acknowledge: async (host, ack) => { acks.push([host, ack]); return true; } });
  assert.equal(replies.length, 0);
  assert.equal(ok.ok, true);
  assert.deepEqual(acks, [['192.168.18.9', { bootId: 'boot-cable', handoffGeneration: 4 }]]);
  const wrong = await putUsbCardOnWifi({ port: port(), hello }, {}, { session, ...quick, readStatus: async () => status({ cardId: 'lw-000000000001' }), acknowledge: () => assert.fail('confirmed another card') });
  assert.equal(wrong.ok, false);
  assert.match(wrong.message, /Another card/);
});

test('a protected USB scan stops on one response, a legacy temporary busy still polls', async () => {
  for (const busyReason of ['controller-held', 'firmware-update', 'private detail', undefined]) {
    let scans = 0;
    const { calls, session } = cable({ scan: async () => {
      if (++scans === 1) throw Object.assign(new Error('private detail'), { code: 'busy', busyReason });
      return { scanning: false, networks: [{ ssid: 'Room', rssi: -50 }] };
    } });
    const scan = scanFromUsbCard({ port: port(), hello }, { session, ...clock() });
    if (busyReason === 'controller-held' || busyReason === 'firmware-update') {
      await assert.rejects(scan, { code: 'busy', busyReason });
      assert.equal(scans, 1);
    } else {
      assert.equal((await scan)[0].ssid, 'Room');
      assert.equal(scans, 2);
    }
    assert.equal(calls.at(-1)[0], 'close');
  }
});

test('a busy USB provision never probes Wi-Fi or replays credentials, including unknown busy details', async () => {
  for (const busyReason of ['project-upload', 'firmware-update', 'private detail', undefined]) {
    let joins = 0;
    const { calls, session } = cable({ identity: hello, join: async (_, { onAttempt }) => {
      joins++;
      onAttempt({ id: 'one', bootId: hello.bootId });
      throw Object.assign(new Error('private detail'), { code: 'busy', busyReason });
    } });
    const result = await putUsbCardOnWifi({ port: port(), hello }, { ssid: 'Room', password: 'private pass' }, {
      session, onChecking: () => assert.fail('read after refusal'), readStatus: () => assert.fail('read after refusal'),
    });
    assert.equal(result.reason, 'busy');
    assert.match(result.message, busyReason === 'project-upload' ? /project save/
      : busyReason === 'firmware-update' ? /card software/ : /card is busy/i);
    assert.doesNotMatch(JSON.stringify(result), /private/);
    assert.equal(joins, 1);
    assert.equal(calls.at(-1)[0], 'close');
  }
});

// Do not authorize a handoff from the address alone. A card may restart
// when the cable opens, so the join session (not the discovery boot) counts.
const conflicts = [
  ['version', { firmwareVersion: '1.9.0' }, /software|version/i],
  ['build', { buildId: 'other' }, /software|build/i],
  ['build number', { buildNumber: 2 }, /software|build/i],
  ['card', { cardId: 'lw-other' }, /another card/i],
  ['address', { wifi: { stationIp: '192.168.18.10' } }, /address/i],
  ['restart', { bootId: hello.bootId }, /restart/i],
  ['another join', { wifi: { handoffGeneration: 5 } }, /join|connection changed/i],
];
for (const [name, conflict, message] of conflicts) {
  test('USB handoff rejects a changed ' + name + ' before acknowledgement and on final status', async () => {
    for (const afterAck of [false, true]) {
      const sent = [];
      const { session } = cable({ join: async () => joined });
      const reply = status({ ...conflict, wifi: { ...(afterAck ? stable : pending), ...conflict.wifi } });
      const replies = [...(afterAck ? [status({ wifi: pending })] : []), reply];
      const result = await putUsbCardOnWifi({ port: port(), hello }, {}, {
        session, ...clock(), readStatus: async () => replies.shift() || status({ wifi: stable }),
        acknowledge: async (host, body) => { sent.push(body); return true; },
      });
      assert.equal(sent.length, afterAck ? 1 : 0);
      assert.equal(result.ok, false);
      assert.equal(result.joined, true);
      assert.match(result.message, message);
      assert.doesNotMatch(result.message, /password/i);
    }
  });
}

test('a pending join needs the same positive uint32 on USB and Wi-Fi, even if both show the same malformed value', async () => {
  for (const generation of [undefined, null, 0, -1, 4.5, '4', 2 ** 32]) {
    for (const usbGeneration of [generation, 4]) {
      const { session } = cable({ join: async () => ({ ...joined, handoffGeneration: usbGeneration }) });
      const result = await putUsbCardOnWifi({ port: port(), hello }, {}, {
        session, ...clock(), readStatus: async () => status({ wifi: { ...pending, handoffGeneration: generation } }),
        acknowledge: async () => assert.fail('acknowledged a malformed generation'),
      });
      assert.equal(result.ok, false);
      assert.equal(result.joined, true);
    }
  }
});

test('a stable station can be read without a pending attempt, but no pending join can be acknowledged that way', async () => {
  const expected = { cardId: hello.cardId, buildId: hello.buildId };
  for (const wifi of [stable, pending]) {
    const result = await meetJoinedCard(expected, joined.stationIp, {
      ...clock(), readStatus: async () => status({ wifi }), acknowledge: async () => assert.fail('no USB attempt'),
    });
    assert.equal(result.ok, wifi === stable);
  }
});

const settled = { ...stable, transport: 'station', ip: joined.stationIp, phase: 'connected', networkBindingsPending: false, apActive: false };

function lostJoin({ reply, error = 'timeout', signal, onChecking, progress = () => {} }) {
  const calls = [];
  const identity = { ...hello, bootId: 'boot-usb' };
  const { session } = cable({ identity, async join(_credentials, options) {
    calls.push('join');
    await options?.onAttempt?.({ id: 'test-attempt', bootId: identity.bootId });
    throw Object.assign(new Error('private device data'), { code: error });
  } });
  const result = putUsbCardOnWifi({ port: port(), hello }, { ssid: 'Studio', password: 'test-only' }, {
    session, signal, ...clock(), knownHosts: [joined.stationIp], onChecking,
    readStatus: async host => {
      calls.push('read');
      progress();
      return host === joined.stationIp ? reply() : null;
    },
    acknowledge: () => assert.fail('a lost USB reply cannot authorize a pending handoff'),
  });
  return { calls, result };
}

test('a lost USB join reply can recover the same restarted card on the selected Wi-Fi without sending again', async () => {
  for (const error of ['timeout', 'disconnected']) {
    let checks = 0;
    const { calls, result } = lostJoin({ error, reply: () => ++checks < 3 ? null
      : status({ bootId: 'after-restart', wifi: { ...settled, ssid: 'Studio' } }) });
    const answer = await result;
    assert.equal(answer.ok, true);
    assert.equal(answer.host, joined.stationIp);
    assert.equal(answer.status.cardId, hello.cardId);
    assert.equal(calls.filter(call => call === 'join').length, 1);
    assert.equal(checks, 3);
  }
});

test('a card discovered by its USB suffix must also answer at the reported station IP', async () => {
  const label = 'lightweaver-ee68.local';
  const answer = status({ wifi: { ...settled, ssid: 'Studio', proven: true } });
  for (const direct of [answer, null, { ...answer, cardId: 'lw-40402bad4f7c' }]) {
    const reads = [];
    const result = await recoverUsbJoin(hello, 'Studio', { ...clock(), readStatus: async host => {
      reads.push(host);
      return host === label ? answer : direct;
    } });
    assert.equal(reads[0], label);
    assert.ok(reads.includes(joined.stationIp));
    assert.deepEqual([...new Set(reads)], [label, joined.stationIp]);
    assert.equal(result.ok, direct === answer);
  }
});

test('lost USB status after accepted provision can finish only that same boot and generation at the station IP', async () => {
  const identity = { ...joined.identity, handoffGeneration: 4 };
  for (const scenario of ['accepted', 'settled', 'newer', 'other-boot', 'wrong-ssid', 'wrong-release', 'wrong-ip', 'no-usb-generation']) {
    const calls = [];
    const wifi = { ...settled, ssid: 'Studio', proven: true, phase: 'station', handoffGeneration: 4 };
    const result = await recoverUsbJoin(identity, 'Studio', {
      ...clock(), acceptedGeneration: scenario === 'no-usb-generation' ? undefined : 4,
      readStatus: async host => status({
        ...(scenario === 'other-boot' ? { bootId: 'changed' } : {}),
        ...(scenario === 'wrong-release' ? { buildNumber: 1234 } : {}),
        wifi: {
          ...wifi, ...(calls.length || scenario === 'settled' ? {} : { ...pending, phase: 'handoff-ready', apActive: true }),
          ...(scenario === 'newer' ? { handoffGeneration: 5 } : {}),
          ...(scenario === 'wrong-ssid' ? { ssid: 'Other' } : {}),
          ...(scenario === 'wrong-ip' && host === joined.stationIp ? { ip: '192.168.18.77' } : {}),
        },
      }),
      acknowledge: async (host, body) => { calls.push({ host, body }); return true; },
    });
    assert.equal(result.ok, ['accepted', 'settled'].includes(scenario), scenario);
    assert.deepEqual(calls, scenario === 'accepted'
      ? [{ host: joined.stationIp, body: { bootId: 'boot-cable', handoffGeneration: 4 } }] : [], scenario);
  }
});

test('a lost USB join never accepts the old Wi-Fi, an unfinished join, another card or a different release', async () => {
  const wifi = { ...settled, ssid: 'Studio' };
  for (const change of [
    { cardId: 'lw-111111111111' }, { buildId: 'different' }, { buildNumber: 42 }, { firmwareVersion: '0.0.1' },
    { bootId: '' }, { wifi: { ...wifi, ssid: 'Previous' } }, { wifi: { ...wifi, ssid: undefined } },
    { wifi: { ...wifi, stationIp: '192.168.18.33' } }, { wifi: { ...wifi, ...pending } },
    { wifi: { ...wifi, previousRestored: true } }, { wifi: { ...wifi, proven: false } },
  ]) {
    const { result, calls } = lostJoin({ reply: () => status({ wifi, ...change }) });
    const answer = await result;
    assert.equal(answer.ok, false);
    assert.equal(answer.unverified, true);
    assert.doesNotMatch(answer.message, /private|test-only|did not answer over USB|Studio joined/);
    assert.equal(calls.filter(call => call === 'join').length, 1);
  }
});

test('abandoning a lost USB join ignores a late station response and an explicit refusal never starts recovery', async () => {
  const controller = new AbortController();
  const { result } = lostJoin({ signal: controller.signal, progress: () => controller.abort(),
    reply: () => status({ wifi: { ...settled, ssid: 'Studio' } }) });
  assert.equal((await result).cancelled, true);
  const refused = lostJoin({ error: 'identity_mismatch', reply: () => assert.fail('read after refusal') });
  assert.equal((await refused.result).reason, 'identity_mismatch');
  assert.deepEqual(refused.calls, ['join']);
});
const encounter = (reply, reread = false, expected = { ...joined.identity, handoffGeneration: 4 }) =>
  meetJoinedCard(expected, joined.stationIp, {
    ...clock(), reread, readStatus: async () => reply, acknowledge: async () => assert.fail('acknowledged a different join'),
  });

test('a setup network, missing station proof or an unfinished transition cannot complete a USB join', async () => {
  for (const change of [
    { transport: 'ap', transition: 'recovery-ap', phase: 'recovery-ap', stationIp: '', ip: '192.168.4.1' },
    { transport: 'ap' }, { transition: 'setup-ap' }, { phase: 'recovery-ap' }, { transition: 'joining' },
    { transition: undefined }, { transitionPending: undefined }, { transitionPending: 'false' }, { stationIp: '' },
    { apActive: true }, { networkBindingsPending: true }, { joinFailed: true },
  ]) {
    const result = await encounter(status({ wifi: { ...settled, ...change } }));
    assert.equal(result.ok, false, JSON.stringify(change));
    assert.equal(result.joined, true);
    assert.match(result.message, /Wi-Fi|setup network/i);
  }
});

test('only an explicit reread may inspect a restarted card on a fully verified station', async () => {
  const reply = status({ bootId: 'new-boot', wifi: settled, projectId: 'occupied' });
  assert.equal((await encounter(reply)).ok, false);
  assert.equal((await encounter(reply, true)).status?.projectId, 'occupied');
  for (const change of [
    { app: undefined }, { bootId: '' }, { buildNumber: 2 }, { cardId: 'lw-other' }, { firmwareVersion: 'old' },
    { wifi: pending }, { wifi: stable }, { wifi: { ...settled, ip: '192.168.18.10' } },
    { wifi: { ...settled, handoffGeneration: 6 } }, { wifi: { ...settled, handoffGeneration: undefined } },
    { wifi: { ...settled, transitionPending: true, transition: 'handoff-ready', handoffGeneration: 4 } },
  ]) assert.equal((await encounter({ ...reply, ...change }, true)).ok, false, JSON.stringify(change));
  assert.equal((await encounter(reply, true, { ...joined.identity, buildNumber: undefined })).ok, false);
});

test('a failed join keeps the reason the card gave, and lets the cable go', async () => {
  const { calls, session } = cable({ join: async () => ({ state: 'failed', message: 'Check the Wi-Fi password.' }) });
  const result = await putUsbCardOnWifi({ port: port(), hello }, {}, { session, ...quick, readStatus: () => assert.fail('looked') });
  assert.deepEqual(result, { ok: false, message: 'Check the Wi-Fi password.' });
  assert.deepEqual(calls.at(-1), ['close']);
});

test('a superseded USB picker cannot free or read a port picked after it was cancelled', async () => {
  const stop = new AbortController();
  const steps = [];
  const result = await chooseUsbCard({
    signal: stop.signal, serial: { requestPort: async () => { stop.abort(); return port(); } },
    free: async () => { steps.push('free'); return true; },
    hello: async () => { steps.push('read'); return hello; },
  });
  assert.equal(result.ok, false);
  assert.deepEqual(steps, []);
});

test('a cancelled cable task cannot begin a join or announce a later response', async () => {
  for (const cancelAt of ['open', 'join']) {
    const stop = new AbortController();
    const steps = [];
    const result = await putUsbCardOnWifi({ port: port(), hello }, {}, {
      signal: stop.signal, session: async () => {
        if (cancelAt === 'open') stop.abort();
        return {
          join: async () => { steps.push('join'); stop.abort(); return joined; },
          close: async () => { steps.push('close'); },
        };
      },
      onJoined: () => steps.push('joined'), readStatus: () => assert.fail('read after cancellation'),
    });
    assert.equal(result.ok, false);
    assert.deepEqual(steps, cancelAt === 'open' ? ['close'] : ['join', 'close']);
  }
});

test('a late network status cannot confirm or acknowledge an abandoned join', async () => {
  for (const transitionPending of [true, false]) {
    const stop = new AbortController();
    const actions = [];
    const result = await meetJoinedCard(hello, joined.stationIp, {
      signal: stop.signal, ...quick,
      readStatus: async () => {
        stop.abort();
        return status({ wifi: { transitionPending, transition: 'handoff-ready', handoffGeneration: 4 } });
      },
      acknowledge: async () => { actions.push('ack'); return true; },
    });
    assert.equal(result.ok, false);
    assert.deepEqual(actions, []);
  }
});

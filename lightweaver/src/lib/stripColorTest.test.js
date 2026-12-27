import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createStripColorTest, stripColorPath } from './stripColorTest.js';

test('color check buttons keep their visible names when a tooltip appears under the pointer', () => {
  const source = readFileSync(new URL('../components/layout/wire/StripColorOrderCheck.jsx', import.meta.url), 'utf8');
  const buttons = source.match(/<button\b[\s\S]*?<\/button>/g);
  const unstable = [];
  for (const button of buttons.filter(item => item.includes('data-tooltip='))) {
    const caption = button.match(/>([^<>]+)<\/button>$/)[1].trim();
    const label = caption.startsWith('{') ? caption : JSON.stringify(caption);
    if (!button.includes('aria-label=' + label)) unstable.push(caption);
  }
  assert.deepEqual(unstable, []);
});

function fixture(options = {}) {
  const link = {
    state: 'connected-direct', host: 'lightweaver.local', transport: 'direct',
    card: { id: 'lw-010203040506' }, validatedBootId: 'boot-a', operationGeneration: 4,
    readiness: { cardId: 'lw-010203040506', bootId: 'boot-a', projectId: 'art', projectHead: 'one' },
  };
  const control = { state: 'free', generation: 0, busy: false };
  const calls = [];
  const confirmed = [];
  const writes = [];
  const state = { visible: true, front: 'pattern', owns: true, link: structuredClone(link) };
  const director = {
    getFrontScreen: () => state.front,
    subscribe(fn) { state.listener = fn; return () => { state.listener = null; }; },
    claim(options) {
      calls.push('claim');
      state.claim = options;
      return {
        release: () => calls.push('release'),
        isDriving: () => state.owns,
        setSource: source => { state.claim.source = source; state.delivered = false; },
      };
    },
    whenSettled: async () => {},
    forget: () => {},
    isFollowing: () => !!state.delivered,
    statusFor: () => ({ state: 'live', delivered: !!state.delivered }),
    frameEvidence: () => state.receipt,
  };
  const accept = extra => {
    const { cardId, bootId, projectId, level, screen, source } = state.claim;
    state.receipt = { cardId, bootId, projectId, level, screen, source, ackAt: Date.now(), ...extra };
    state.delivered = true;
    state.listener?.();
  };
  const job = createStripColorTest({
    link, projectId: 'art', screen: 'pattern', current: () => state.visible, preflight: options.preflight,
    onState: next => { state.view = next; }, onConfirmed: value => confirmed.push(value),
    onPicture: picture => { state.picture = picture; },
    order: {
      async readColorOrder({ stillCurrent }) {
        calls.push('baseline');
        assert.ok(stillCurrent());
        return { order: 'GRB', pixelCount: 708, stillCurrent };
      },
      async verifyColorOrder(check) {
        assert.ok(check.stillCurrent());
        await options.verify?.();
        return check;
      },
      async correctColorOrder(check, order) {
        assert.ok(check.stillCurrent());
        writes.push(order);
        await options.apply?.();
        return { ...check, order };
      },
    },
  }, {
    director, getLink: () => state.link, getControl: () => control,
    begin: async () => {
      calls.push('begin');
      Object.assign(control, { state: 'owned', generation: 1, busy: true });
      await options.grant?.();
      return { ok: true, current: () => state.owns, end: () => { if (state.owns) calls.push('end'); } };
    },
    note: (_link, screen, { source }) => { state.report = [screen, source]; },
  });
  return { job, accept, state, calls, writes, confirmed, control };
}

test('a visit stays quiet, then a deliberate check waits for each test receipt and a separate correction', async t => {
  const { job, state, calls, accept, writes, confirmed } = fixture();
  t.after(job.stop);
  assert.deepEqual(calls, []);
  await job.start();
  assert.deepEqual(calls, ['begin', 'baseline', 'claim']);
  assert.equal(state.claim.level, 'test');
  assert.deepEqual(state.claim.getFrame(), Array(708).fill('400000'));
  assert.equal(state.view.phase, 'sending');
  await job.answer('G');
  assert.equal(state.report, undefined);
  accept();
  assert.equal(state.view.channel, 'R');
  assert.deepEqual(state.report, ['Test lights', 'Shift colors · Red']);
  await job.answer('G');
  assert.equal(state.view.phase, 'sending');
  assert.deepEqual(state.claim.getFrame(), Array(708).fill('004000'));
  accept({ source: 'Shift colors · Red' });
  assert.equal(state.view.phase, 'sending');
  accept();
  assert.deepEqual(state.report, ['Test lights', 'Shift colors · Green']);
  await job.answer('G');
  assert.equal(state.view.phase, 'question');
  await job.answer('R');
  assert.equal(state.view.solved, 'RGB');
  assert.deepEqual(writes, []);
  await Promise.all([job.apply(), job.apply()]);
  assert.deepEqual(writes, ['RGB']);
  assert.deepEqual(confirmed, ['RGB']);
  assert.deepEqual(calls.slice(-2), ['release', 'end']);
});

test('confirming an unchanged order performs readback only', async t => {
  const { job, accept, writes, confirmed } = fixture();
  t.after(job.stop);
  await job.start();
  accept();
  await job.answer('R');
  accept();
  await job.answer('G');
  await job.apply();
  assert.deepEqual(writes, []);
  assert.deepEqual(confirmed, ['GRB']);
});

test('an off, parked, busy or hidden card never acquires test control', async () => {
  for (const invalidate of [
    ({ state }) => { state.link.readiness.blackout = true; },
    ({ state }) => { state.front = 'layout'; },
    ({ state }) => { state.visible = false; },
    ({ control }) => { control.busy = true; },
    ({ control }) => { control.state = 'other'; },
    ({ control }) => { control.state = 'view'; },
  ]) {
    const f = fixture();
    invalidate(f);
    await f.job.start();
    f.job.stop();
    assert.deepEqual(f.calls, []);
  }
});

test('changed delivery, card, project or controller cannot authorize a correction', async t => {
  for (const invalidate of [
    f => { f.state.link.readiness.bootId = 'boot-b'; },
    f => { f.state.link.readiness.projectHead = 'two'; },
    f => { f.state.link.card.id = 'lw-010203040507'; },
    f => { f.state.front = 'card'; },
    f => { f.control.generation++; },
    f => { f.state.receipt.ackAt -= 30_000; },
    f => { f.state.receipt.level = 'screen'; },
    f => { f.state.owns = false; },
  ]) {
    const f = fixture();
    t.after(f.job.stop);
    await f.job.start();
    f.accept();
    await f.job.answer('G');
    f.accept();
    await f.job.answer('R');
    invalidate(f);
    await f.job.apply();
    assert.deepEqual(f.writes, []);
    assert.deepEqual(f.confirmed, []);
    if (!f.state.owns) assert.equal(f.calls.includes('end'), false);
  }
});

test('a late grant or late write cannot restart a closed test or change the selected project', async () => {
  let resume;
  const wait = () => new Promise(resolve => { resume = resolve; });
  const pending = fixture({ grant: wait });
  const start = pending.job.start();
  pending.job.stop();
  resume();
  await start;
  assert.deepEqual(pending.calls, ['begin', 'end']);
  const applying = fixture({ apply: wait });
  await applying.job.start();
  applying.accept();
  await applying.job.answer('G');
  applying.accept();
  await applying.job.answer('R');
  const completed = applying.job.apply();
  applying.job.stop();
  applying.state.owns = false;
  resume();
  await completed;
  assert.deepEqual(applying.confirmed, []);
  assert.equal(applying.calls.filter(call => call === 'release').length, 1);
  assert.equal(applying.calls.includes('end'), false);
});

test('a parked press cannot become an active test just because a delayed preflight sees a free card', async t => {
  const f = fixture({ preflight: async () => { f.control.state = 'free'; } });
  t.after(f.job.stop);
  f.control.state = 'view';
  await f.job.start();
  assert.deepEqual(f.calls, []);
});

test('a failed correction releases its own test and leaves the last project confirmation alone', async t => {
  const f = fixture({ apply: async () => { throw new Error('Order not verified.'); } });
  t.after(f.job.stop);
  await f.job.start();
  f.accept();
  await f.job.answer('G');
  f.accept();
  await f.job.answer('R');
  await f.job.apply();
  await f.job.apply();
  assert.deepEqual(f.writes, ['RGB']);
  assert.deepEqual(f.confirmed, []);
  assert.deepEqual(f.state.view, { phase: 'error', message: 'Order not verified.' });
  assert.deepEqual(f.calls.slice(-2), ['release', 'end']);
});

test('the stage displays only the acknowledged channel, including the final decision, then clears', async t => {
  const f = fixture();
  t.after(f.job.stop);
  await f.job.start();
  assert.deepEqual(f.state.picture, {});
  f.accept({ level: 'screen' });
  assert.deepEqual(f.state.picture, {});
  f.accept();
  assert.deepEqual(f.state.picture, { hex: '400000', pixelCount: 708 });
  await f.job.answer('G');
  assert.deepEqual(f.state.picture, {});
  f.accept();
  await f.job.answer('R');
  assert.deepEqual(f.state.picture, { hex: '004000', pixelCount: 708 });
  f.state.visible = false;
  f.state.listener();
  assert.equal(f.state.picture, null);
  assert.equal(f.state.view.phase, 'error');
});

test('the test picture needs a complete matching map and repeats twins only in the drawing', () => {
  const pixels = [0, 1].map(x => ({ x, y: 3, stripId: 'a', sourceLed: x }));
  const segments = [{ id: 'run', pixels }];
  const outputs = [{ pin: 18, pixels: 2 }];
  const compiled = { ok: true, outputs, pixels };
  const twin = { id: 'copy', twinOf: 'a', pixels: [{ x: 4, y: 6 }, { x: 5, y: 6 }] };
  const path = (cardOutputs, count = 2, lines = segments) =>
    stripColorPath(lines, [twin], compiled, cardOutputs, count);
  assert.equal(path(outputs), 'M0 3h.001 M1 3h.001 M4 6h.001 M5 6h.001');
  assert.equal(path(undefined), '');
  assert.equal(path([{ pin: 17, pixels: 2 }]), '');
  assert.equal(path(outputs, 3), '');
  assert.equal(path(outputs, 2, [{ pixels: [pixels[0], pixels[0]] }]), '');
  assert.equal(path(outputs, 2, [{ pixels: [pixels[0]] }]), '');
  assert.equal(segments[0].pixels.length, 2);
  assert.equal(compiled.pixels.length, 2);
});

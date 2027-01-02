import test from 'node:test';
import assert from 'node:assert/strict';
import { quietMs } from './quietMotion.js';

test('panel timing accepts source and minified durations and respects reduced motion', t => {
  let token = '160ms';
  let reduced = false;
  globalThis.document = { documentElement: {} };
  globalThis.window = {
    matchMedia: () => ({ matches: reduced }),
    getComputedStyle: () => ({ getPropertyValue: () => token }),
  };
  t.after(() => { delete globalThis.window; delete globalThis.document; });
  assert.equal(quietMs(), 160);
  token = ' .16s ';
  assert.equal(quietMs(), 160);
  token = '0.24s';
  assert.equal(quietMs(), 240);
  token = '0ms';
  assert.equal(quietMs(), 0);
  token = '';
  assert.equal(quietMs(), 160);
  reduced = true;
  assert.equal(quietMs(), 0);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { readStudioAccessVisit, startStudioAccessSignIn, studioAccessUrl } from './studioAccessLink.js';

const token = 'X'.repeat(43);
const entry = 'https://led.mandalacodes.com/?studio-access=1';
function browser(href = entry) {
  const values = new Map();
  const location = { href, assign(value) { location.href = new URL(value, location.href).href; } };
  return {
    values, location,
    sessionStorage: {
      setItem: (key, value) => values.set(key, value),
      getItem: key => values.get(key),
      removeItem: key => values.delete(key),
    },
    history: { replaceState: (_, title, value) => location.assign(value) },
  };
}

test('Studio Admin link uses only the fragment, then clears it before Google or normal navigation', () => {
  const win = browser(studioAccessUrl(token));
  assert.equal(win.location.href, entry + '#key=' + token);
  assert.deepEqual(readStudioAccessVisit(win), { token });
  assert.equal(win.location.href, entry);
  assert.equal(win.values.size, 0);
  assert.equal(startStudioAccessSignIn(token, win), true);
  assert.equal(win.location.href, 'https://led.mandalacodes.com/api/account/google/start?access=1');
  assert.equal(win.values.size, 1);
  win.location.href = entry + '&lwSignIn=worker-pending';
  assert.deepEqual(readStudioAccessVisit(win), { token, outcome: 'worker-pending' });
  assert.equal(win.values.size, 0);
  assert.equal(win.location.href, entry);
  assert.deepEqual(readStudioAccessVisit(win), { token: '' });
});

test('an ordinary sign-in, project share or stale return cannot continue a Studio Admin link', () => {
  for (const target of ['?lwSignIn=success', '?share=' + token, '#screen=card', '?studio-access=0']) {
    const win = browser();
    startStudioAccessSignIn(token, win);
    win.location.href = 'https://led.mandalacodes.com/' + target;
    assert.equal(readStudioAccessVisit(win), null);
    assert.equal(win.values.size, 0);
    assert.ok(win.location.href.endsWith(target));
  }
  for (const when of [Date.now() - 601000, Date.now() + 601000, 'yesterday']) {
    const win = browser(entry + '&lwSignIn=success');
    win.values.set('lw_studio_admin_return_v1', JSON.stringify({ token, when }));
    assert.deepEqual(readStudioAccessVisit(win), { token: '' });
    assert.equal(win.values.size, 0);
  }
});

test('Studio Admin link rejects missing, malformed or query keys and blocked storage', () => {
  for (const suffix of ['', '&key=' + token, '#key=' + token + '&home=online', '#key=bad', '#key=' + token + 'a']) {
    const win = browser(entry + suffix);
    assert.deepEqual(readStudioAccessVisit(win), { token: '' });
    assert.equal(win.location.href, entry);
  }
  const win = browser(studioAccessUrl(token));
  Object.defineProperty(win, 'sessionStorage', { get() { throw new Error('blocked'); } });
  assert.deepEqual(readStudioAccessVisit(win), { token });
  assert.equal(startStudioAccessSignIn(token, win), false);
  assert.equal(win.location.href, entry);
  assert.throws(() => studioAccessUrl('wrong'));
});

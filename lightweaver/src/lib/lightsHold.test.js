import test from 'node:test';
import assert from 'node:assert/strict';
import { lightsHeld, onLightsLetGo, registerLightsHolder, suspendLights } from './lightsHold.js';

test('a suspend tells every listener why, then asks the holder to let go', async () => {
  const seen = [];
  registerLightsHolder({ isHeld: () => true, suspend: reason => { seen.push(`holder:${reason}`); } });
  const stop = onLightsLetGo(reason => seen.push(`first:${reason}`));
  onLightsLetGo(() => { throw new Error('a broken listener'); });
  const last = onLightsLetGo(reason => seen.push(`last:${reason}`));
  await suspendLights('playlist');
  assert.deepEqual(seen, ['first:playlist', 'last:playlist', 'holder:playlist']);
  stop(); last();
  assert.equal(lightsHeld(), true);
  await suspendLights('stop');
  assert.deepEqual(seen.slice(3), ['holder:stop']);
  registerLightsHolder(null);
  assert.equal(lightsHeld(), false);
});

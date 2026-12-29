// The whole card test against a pretend card: a 16 MB memory, a bootloader that
// passes over versions as the real one does, and versions that behave as named.
import assert from 'node:assert/strict';
import test from 'node:test';
import { activeChoice, chooseOtherSlot, OTADATA_BYTES, OTADATA_OFFSET, readEntry, SECTOR, SLOT_OFFSETS } from '../bad-start-lib.mjs';
import { CASES, imageBytes, layoutProblem, packCopy, runCardTest, SPARE_CARD_ID, unpackCopy } from './run.mjs';

const STATE = { before: 2, crash: 4, hang: 4, check: 3, later: 3, good: 2 };

function image(name, size) {
  const bytes = new Uint8Array(size).fill(name.length);
  bytes.set([0xe9, 1], 0);
  new DataView(bytes.buffer).setUint32(28, size - 100, true);
  bytes.set(new TextEncoder().encode(name.padEnd(8, '\0')), 40);
  return bytes;
}
function memory() {
  const flash = new Uint8Array(16 << 20).fill(0xff);
  const table = new DataView(flash.buffer, 0x8000);
  [['nvs', 0x9000, 0x5000], ['otadata', 0xe000, 0x2000], ['app0', 0x10000, 0x640000], ['app1', 0x650000, 0x640000], ['spiffs', 0xc90000, 0x360000]]
    .forEach(([name, offset, size], index) => {
      table.setUint16(index * 32, 0x50aa, true);
      table.setUint32(index * 32 + 4, offset, true);
      table.setUint32(index * 32 + 8, size, true);
      flash.set(new TextEncoder().encode(name.padEnd(16, '\0')), 0x8000 + index * 32 + 12);
    });
  const choice = Buffer.alloc(OTADATA_BYTES, 0xff);
  Buffer.from('01000000', 'hex').copy(choice, 0);
  Buffer.from('9a984347', 'hex').copy(choice, 28);
  flash.set(choice, OTADATA_OFFSET);
  flash.set(image('old', 0x3000), SLOT_OFFSETS[0]);
  flash.set(image('older', 0x2000), SLOT_OFFSETS[1]);
  flash.fill(7, 0x9000, 0xe000);
  return flash;
}
function pretendCard({ oldBuild = 'abc', behaves = STATE, cardId = SPARE_CARD_ID, failWrite = () => false } = {}) {
  const flash = memory();
  const writes = [];
  const running = () => {
    const slot = activeChoice(flash.subarray(OTADATA_OFFSET, OTADATA_OFFSET + OTADATA_BYTES)).slot;
    return new TextDecoder().decode(flash.subarray(SLOT_OFFSETS[slot] + 40, SLOT_OFFSETS[slot] + 48)).replace(/\0+$/, '');
  };
  const chip = {
    read: async (address, size) => flash.slice(address, address + size),
    write: async parts => {
      for (const { address, data } of parts) {
        if (failWrite(writes.length)) { writes.push('failed'); throw new Error('cable'); }
        writes.push(address);
        flash.set(data, address);
      }
    },
  };
  return {
    cardId, flash, writes,
    async session(work) {
      const result = await work(chip);
      // The new version runs at once and the chip notes how that ended.
      const name = running();
      if (name in behaves) {
        const now = activeChoice(flash.subarray(OTADATA_OFFSET, OTADATA_OFFSET + OTADATA_BYTES));
        new DataView(flash.buffer).setUint32(OTADATA_OFFSET + now.entry * SECTOR + 24, behaves[name], true);
      }
      return result;
    },
    async hello() {
      const name = running();
      if (name === 'before') return null;
      return { cardId, projectId: 'p', projectRevision: 3, projectFingerprint: 'f', firmwareVersion: '1.9.1',
        ...(name === 'good' ? { buildId: 'dev', buildNumber: 0 } : { buildId: oldBuild, buildNumber: oldBuild === 'dev' ? 0 : 5 }) };
    },
  };
}
const images = Object.fromEntries(CASES.map(({ id }) => [id, image(id, 0x4000)]));
const run = async card => {
  const steps = [];
  let copy = null;
  const outcome = await runCardTest({ card, images, wait: async () => {}, onSaved: saved => { copy = saved; },
    on: { step: (id, state) => steps.push(`${id}:${state}`), progress() {} } });
  return { ...outcome, steps, copy };
};

for (const oldBuild of ['abc', 'dev']) test(`a card that does everything right passes and ends as it began (old build ${oldBuild})`, async () => {
  const card = pretendCard({ oldBuild });
  const start = card.flash.slice();
  const { report, steps } = await run(card);
  assert.deepEqual(report.results.map(result => [result.case, result.pass]), CASES.map(({ id }) => [id, true]));
  assert.equal(report.passed, true);
  assert.ok(steps.indexOf('save:done') < steps.indexOf('crash:now'));
  // The other slot is longer now than what was in it; all that is used is as before.
  assert.deepEqual(card.flash.subarray(0, 0x650000 + 0x2000), start.subarray(0, 0x650000 + 0x2000));
  assert.deepEqual(card.flash.subarray(0xc90000), start.subarray(0xc90000));
  assert.ok(!card.writes.includes(SLOT_OFFSETS[0]), 'the running version is never written');
});

test('a version that is not sent back fails its case, and the card is still put back', async () => {
  const { report } = await run(pretendCard({ behaves: { ...STATE, crash: 2 } }));
  assert.equal(report.passed, false);
  assert.deepEqual(report.results.filter(result => !result.pass).map(result => result.case), ['crash']);
  assert.equal(report.restored, true);
});

test('a write that fails halfway puts the card back and says so', async () => {
  const card = pretendCard({ failWrite: count => count === 3 });
  const { report } = await run(card);
  assert.equal(report.error, 'cable');
  assert.equal(report.passed, false);
  assert.equal(report.restored, true);
});

test('another card, or another layout, is left alone', async () => {
  const other = pretendCard();
  other.hello = async () => ({ cardId: 'lw-40402bad4f7c' });
  await assert.rejects(run(other), /not the spare test card/);
  const strange = pretendCard();
  strange.flash[0x8000 + 4] = 1;
  await assert.rejects(run(strange), /laid out differently/);
  assert.deepEqual([...other.writes, ...strange.writes], []);
  assert.equal(layoutProblem(memory().subarray(0x8000, 0x8c00)), '');
});

test('only the used part of a slot is saved, and an empty slot costs one block', async () => {
  const flash = memory();
  const read = async (offset, size) => flash.slice(offset, offset + size);
  assert.equal(await imageBytes(read, SLOT_OFFSETS[1]), 0x2000);
  flash.fill(0xff, SLOT_OFFSETS[1], SLOT_OFFSETS[1] + 64);
  assert.equal(await imageBytes(read, SLOT_OFFSETS[1]), 0);
});

test('a saved copy reads back, and only for its own card', async () => {
  const parts = [{ address: 0x9000, data: new Uint8Array([10, 2, 3]) }, { address: 0xe000, data: new Uint8Array([4]) }];
  const bytes = new Uint8Array(await new Blob(packCopy(SPARE_CARD_ID, parts)).arrayBuffer());
  assert.deepEqual(unpackCopy(bytes, SPARE_CARD_ID), parts);
  assert.throws(() => unpackCopy(bytes, 'lw-40402bad4f7c'), /belongs to/);
  assert.throws(() => unpackCopy(bytes.subarray(0, -1), SPARE_CARD_ID), /not complete/);
  assert.equal(readEntry(chooseOtherSlot(memory().slice(OTADATA_OFFSET, OTADATA_OFFSET + OTADATA_BYTES)).otadata, 1).state, 'new');
});

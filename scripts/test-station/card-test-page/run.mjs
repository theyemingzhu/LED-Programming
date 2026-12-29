// The card test, without a browser or a card in it: what is saved, what is
// written, what counts as passed. page.mjs gives it a real card over USB and
// run.test.mjs a pretend one. Guide: docs/firmware-return.md.
import { activeChoice, chooseOtherSlot, OTADATA_BYTES, OTADATA_OFFSET, readEntry, SLOT_OFFSETS } from '../bad-start-lib.mjs';

export const SPARE_CARD_ID = 'lw-b0fe81f61b44';

// A new version that starts badly is written to the slot the card is not using,
// and chosen the way the card's own updater does it. `returns`: the old version
// has to be back. `state`: what the chip has to say about the new one.
export const CASES = [
  { id: 'before', returns: false, state: 'approved', waitS: 20, title: 'A version without the fix crashes, and stays stuck', note: 'This one has to fail. It shows the test can tell the difference.' },
  { id: 'crash', returns: true, state: 'stopped', waitS: 90, title: 'A version that crashes at once' },
  { id: 'hang', returns: true, state: 'stopped', waitS: 120, title: 'A version that freezes at once' },
  { id: 'check', returns: true, state: 'sent-back', waitS: 90, title: 'A version that fails its own check' },
  { id: 'later', returns: true, state: 'sent-back', waitS: 260, title: 'A version that crashes 20 seconds after every start' },
  { id: 'good', returns: false, state: 'approved', waitS: 120, title: 'A good version, which has to stay' },
];

// Where the card keeps things (default_16MB.csv). The test stops when the card
// in front of it is laid out in any other way.
const PARTITION_TABLE = 0x8000;
const LAYOUT = [
  ['nvs', 0x9000, 0x5000], ['otadata', OTADATA_OFFSET, OTADATA_BYTES],
  ['app0', SLOT_OFFSETS[0], 0x640000], ['app1', SLOT_OFFSETS[1], 0x640000], ['spiffs', 0xc90000, 0x360000],
];
const region = name => LAYOUT.find(entry => entry[0] === name);

export function layoutProblem(table) {
  const data = new DataView(table.buffer, table.byteOffset, table.byteLength);
  const found = new Map();
  for (let at = 0; at + 32 <= table.byteLength && data.getUint16(at, true) === 0x50aa; at += 32) {
    const name = String.fromCharCode(...table.subarray(at + 12, at + 28)).replace(/\0.*$/s, '');
    found.set(name, [data.getUint32(at + 4, true), data.getUint32(at + 8, true)]);
  }
  const wrong = LAYOUT.find(([name, offset, size]) => found.get(name)?.[0] !== offset || found.get(name)?.[1] !== size);
  return wrong ? `this card's memory is laid out differently (${wrong[0]})` : '';
}

const pad = value => Math.ceil(value / 0x1000) * 0x1000;

// Bytes of the software in a slot, or 0 when there is none. The header names
// every part's length, so the empty rest of the slot is not read.
export async function imageBytes(read, offset) {
  const head = await read(offset, 24);
  if (head[0] !== 0xe9 || !head[1] || head[1] > 16) return 0;
  let at = 24;
  for (let part = 0; part < head[1]; part += 1) {
    const size = await read(offset + at, 8);
    at += 8 + new DataView(size.buffer, size.byteOffset, 8).getUint32(4, true);
    if (at > 0x640000) return 0;
  }
  return Math.min(pad(at + 64), 0x640000);
}

const sameProject = (a, b) => ['projectId', 'projectRevision', 'projectFingerprint'].every(key => (a?.[key] ?? '') === (b?.[key] ?? ''));
const buildOf = who => [who.firmwareVersion, who.buildId, who.buildNumber].join(' ');

/** What goes in the file the person keeps, and what puts the card back. */
export async function saveCard(chip, report) {
  const problem = layoutProblem(await chip.read(PARTITION_TABLE, 0xc00));
  if (problem) throw new Error(`Nothing was changed: ${problem}.`);
  const choice = await chip.read(OTADATA_OFFSET, OTADATA_BYTES);
  const active = activeChoice(choice);
  if (!active) throw new Error('Nothing was changed: this card does not say which software it starts.');
  const slot = 1 - active.slot;
  const slotBytes = await imageBytes((offset, size) => chip.read(offset, size), SLOT_OFFSETS[slot]) || 0x1000;
  const wanted = [[SLOT_OFFSETS[slot], slotBytes], region('nvs').slice(1), region('spiffs').slice(1)];
  const total = wanted.reduce((sum, [, size]) => sum + size, 0);
  let done = 0;
  const parts = [];
  for (const [address, size] of wanted) {
    parts.push({ address, data: await chip.read(address, size, read => report((done + read) / total)) });
    done += size;
  }
  // The choice goes last: until it is written, the card still starts what it did.
  parts.push({ address: OTADATA_OFFSET, data: choice });
  return { choice, slot: active.slot, parts };
}

/**
 * card: { session(fn), hello(seconds) }. session() holds the chip in its loader
 * and restarts it afterwards. Every session checks the card's number first.
 * on: { step(id, state, detail), progress(part) }.
 */
export async function runCardTest({ card, images, on, onSaved, wait, cases = CASES }) {
  const report = { cardId: card.cardId, startedAt: new Date().toISOString(), results: [], restored: false };
  on.step('find', 'now');
  const before = await card.hello(20);
  if (!before) throw new Error('Nothing was changed: the card did not say what it runs. Unplug it, plug it in again and wait 20 seconds.');
  if (before.cardId !== card.cardId) throw new Error(`Nothing was changed: this is another card (${before.cardId}), not the spare test card. Unplug it and plug in the spare one.`);
  report.before = before;
  on.step('find', 'done', `It runs ${buildOf(before)}`);

  const distinct = before.buildId !== 'dev';
  let saved = null;
  let chosen = null;
  // Reads what the chip says about the version that just ran, if one did.
  const judge = async (chip, item, now, seconds) => {
    const after = await chip.read(OTADATA_OFFSET, OTADATA_BYTES);
    const { state } = readEntry(after, chosen.entry);
    const startsOld = activeChoice(after)?.slot === saved.slot;
    const kept = item.id === 'before' || (Boolean(now) && sameProject(now, before));
    const pass = state === item.state && kept && startsOld === item.returns;
    report.results.push({ case: item.id, pass, state, wanted: item.state, startsOld, seconds, now });
    on.step(item.id, pass ? 'pass' : 'fail', pass ? `${seconds} seconds` : `The chip says ${state}, wanted ${item.state}`);
  };
  const putBack = async chip => {
    on.step('back', 'now');
    await chip.write(saved.parts, on.progress);
  };

  try {
    let last = null;
    for (const item of [...cases, null]) {
      if (!saved) on.step('save', 'now');
      else if (item) on.step(item.id, 'now', 'Putting it on the card');
      await card.session(async chip => {
        if (!saved) {
          const copy = await saveCard(chip, on.progress);
          await onSaved(copy);
          saved = copy;
          on.step('save', 'done');
          on.step(item.id, 'now', 'Putting it on the card');
        }
        if (last) { await judge(chip, last.item, last.now, last.seconds); last = null; }
        if (!item) { await putBack(chip); return; }
        chosen = chooseOtherSlot(saved.choice);
        await chip.write([
          { address: SLOT_OFFSETS[chosen.slot], data: images[item.id] },
          { address: OTADATA_OFFSET, data: chosen.otadata },
        ], on.progress);
      });
      if (!item) break;
      on.step(item.id, 'now', item.returns ? 'Waiting for the old software to come back' : 'Watching it start');
      const started = Date.now();
      let now = null;
      // Two versions built on the same bench look alike, so then only the time
      // and the chip's own word count. The chip's word counts in every case.
      if (item.returns && !distinct) await wait(item.waitS);
      if (item.id === 'before') await wait(item.waitS);
      else {
        const end = started + Math.max(item.waitS, 30) * 1000 + (distinct ? 0 : 30_000);
        while (!now && Date.now() < end) {
          const who = await card.hello(8);
          if (who?.cardId === card.cardId && (item.returns ? buildOf(who) === buildOf(before) : who.buildId === 'dev')) now = who;
          else await wait(2);
        }
        // A start that ends within a minute counts as a crash in the card's own book.
        if (item.id === 'good') await wait(75);
      }
      last = { item, now, seconds: Math.round((Date.now() - started) / 1000) };
    }
  } catch (error) {
    report.error = String(error?.message || error);
    if (saved) await card.session(putBack);
    else throw error;
  }
  const after = await card.hello(60);
  report.after = after;
  report.restored = Boolean(after) && buildOf(after) === buildOf(before) && sameProject(after, before);
  on.step('back', report.restored ? 'done' : 'fail', report.restored ? 'Same software, same project' : 'It does not answer as it did');
  report.passed = !report.error && report.restored && report.results.length === cases.length && report.results.every(result => result.pass);
  return { report, saved };
}

/** Puts the new software on the spare card and leaves it there, for the next tests. */
export async function leaveNewSoftware({ card, image, on }) {
  await card.session(async chip => {
    const choice = chooseOtherSlot(await chip.read(OTADATA_OFFSET, OTADATA_BYTES));
    await chip.write([
      { address: SLOT_OFFSETS[choice.slot], data: image }, { address: OTADATA_OFFSET, data: choice.otadata },
    ], on.progress);
  });
  return card.hello(60);
}

// The saved copy as one file: a line of JSON that names the parts, then the parts.
export function packCopy(cardId, parts) {
  const head = JSON.stringify({ kind: 'lightweaver-card-copy', cardId, parts: parts.map(part => ({ address: part.address, size: part.data.length })) });
  return [head + '\n', ...parts.map(part => part.data)];
}
export function unpackCopy(bytes, cardId) {
  const end = bytes.indexOf(10);
  let head = null;
  try { head = JSON.parse(new TextDecoder().decode(bytes.subarray(0, end))); } catch { /* said below */ }
  if (head?.kind !== 'lightweaver-card-copy') throw new Error('This is not a copy that this page saved.');
  if (head.cardId !== cardId) throw new Error(`This copy belongs to ${head.cardId}.`);
  let at = end + 1;
  return head.parts.map(({ address, size }) => {
    const data = bytes.subarray(at, at + size);
    at += size;
    if (data.length !== size) throw new Error('This copy is not complete.');
    return { address, data };
  });
}

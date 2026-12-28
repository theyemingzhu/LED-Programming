import test from 'node:test';
import assert from 'node:assert/strict';
import { CARD_ELEMENTS, cardElement, giveCardElements } from './cardElements.js';
import { cardDisplayName } from './cardDisplayName.js';

const A = 'lw-40402bad4f7c', B = 'lw-283e4e8fee68', C = 'lw-b0fe81f61b44';
const key = 'lw_card_elements_v1';
function store(initial) {
  const data = new Map([[key, initial]]);
  return { getItem: k => data.get(k), setItem: (k, value) => data.set(k, value) };
}
const twin = n => 'lw-' + n.toString(16).padStart(8, '0') + '4f7c';

test('the permanent suffix seeds an element independently of the profile and transport', () => {
  assert.deepEqual([A, B, C].map(id => cardElement(id, null)), ['Oxygen', 'Neon', 'Rhodium']);
  assert.equal(cardElement(twin(1).toUpperCase(), store()), 'Oxygen');
  for (const id of ['', 'lv-40402bad4f7c', 'lw-4f7c', 'card', null]) assert.equal(cardElement(id, store()), '');
});

test('every element is used before numbered rounds, including all 118 in round two', () => {
  const storage = store();
  const ids = Array.from({ length: 238 }, (_, i) => twin(i));
  const names = giveCardElements(ids, { storage });
  assert.equal(new Set(CARD_ELEMENTS.map(s => s.toLowerCase())).size, 118);
  const values = ids.map(id => names[id]);
  for (let i = 0; i < CARD_ELEMENTS.length; i++) {
    assert.equal(values[i], CARD_ELEMENTS[i]);
    assert.equal(values[i + 118], CARD_ELEMENTS[i] + ' 2');
  }
  assert.deepEqual(values.slice(236), ['Oxygen 3', 'Neon 3']);
  assert.deepEqual(giveCardElements([...ids].reverse(), { storage }), names);
});

test('a fresh account in either order protects unique seeds, and a return keeps its assignment', () => {
  const storage = store();
  const ids = [twin(2), B, twin(1)];
  const first = giveCardElements(ids, { storage });
  assert.equal(first[B], 'Neon');
  assert.equal(first[twin(1)], 'Oxygen');
  assert.deepEqual(giveCardElements([...ids].reverse(), { storage: store() }), first);
  assert.deepEqual(giveCardElements([twin(2)], { storage }), first);
  assert.equal(cardElement(twin(2), store(storage.getItem(key))), first[twin(2)]);
});

test('USB and Wi-Fi share assignments without turning defaults into saved labels', () => {
  const writes = [];
  const storage = store();
  const previous = storage.setItem;
  storage.setItem = (k, value) => { writes.push(k); previous(k, value); };
  const same = twin(0xff000000);
  const assignment = giveCardElements([{ id: A }, { id: B }, { id: same }], { storage });
  assert.equal(cardDisplayName(same, storage), assignment[same]);
  assert.equal(cardDisplayName(same, storage, { accountName: 'On deck' }), 'On deck');
  giveCardElements([same, B, A], { storage });
  assert.deepEqual(writes, [key]);
  const reload = store(storage.getItem(key));
  assert.equal(cardDisplayName(same, reload), assignment[same]);
  assert.equal(cardDisplayName(same, reload, { cardName: 'Sky' }), 'Sky');
});

test('typed names reserve an element case-insensitively, without displacing their own assignment', () => {
  const storage = store();
  const first = giveCardElements([A, B], { storage });
  assert.equal(giveCardElements([{ id: A, label: ' oxygen ' }, B], { storage })[A], first[A]);
  const next = giveCardElements([A, B, { id: C, cardName: 'OXYGEN' }], { storage });
  assert.notEqual(next[A], 'Oxygen');
  assert.equal(next[B], 'Neon');
  assert.equal(cardElement(A, storage), next[A]);
  assert.deepEqual(giveCardElements([C, A, B], { storage }), next);
  const both = giveCardElements([{ id: A, label: 'Oxygen' }, { id: B, label: 'OXYGEN' }], { storage: store() });
  assert.ok(!Object.values(both).includes('Oxygen'));
});

test('storage failure or invalid assignments cannot break naming or reuse one name for two cards', () => {
  for (const storage of [null, { getItem() { throw new Error(); }, setItem() { throw new Error(); } },
    store('{'), store('[]'), store(JSON.stringify({ [A]: 'Sky', [B]: 'Oxygen 01', bad: 'Neon' }))]) {
    const assigned = giveCardElements([A, B, twin(0xf0000000), null, 'bad'], { storage });
    assert.equal(assigned[A], 'Oxygen');
    assert.equal(assigned[B], 'Neon');
    assert.equal(assigned.bad, undefined);
    assert.equal(cardElement(twin(0xf0000000), storage), 'Hydrogen');
    assert.deepEqual(giveCardElements([B, A], { storage }), assigned);
  }
  const storage = store(JSON.stringify({ [A]: 'Oxygen', [B]: 'Oxygen' }));
  assert.notEqual(giveCardElements([A, B], { storage })[B], cardElement(A, storage));
});

test('one owner-named element takes just one slot, even on a card with a different seed', () => {
  const arrivals = Array.from({ length: 119 }, (_, i) => twin(i));
  for (const field of ['label', 'cardName', 'accountName']) {
    const owner = { id: B, [field]: ' oXygen ' };
    const storage = store();
    const batch = giveCardElements([owner, ...arrivals], { storage });
    assert.equal(arrivals.slice(0, 117).filter(id => CARD_ELEMENTS.includes(batch[id])).length, 117, field);
    assert.equal(batch[B], 'Oxygen', field);
    assert.equal(batch[arrivals[0]], 'Neon', field);
    assert.equal(batch[arrivals[117]], 'Oxygen 2', field);
    assert.equal(batch[arrivals[118]], 'Neon 2', field);
    const reload = store(storage.getItem(key));
    assert.deepEqual(giveCardElements([...arrivals, owner].reverse(), { storage: reload }), batch, field);
  }
});

test('a late owner name displaces only a conflicting default, including after reload and a new arrival', () => {
  const storage = store();
  const original = giveCardElements([A, B, C], { storage });
  const owner = { id: B, accountName: 'Oxygen' };
  const next = giveCardElements([A, owner, C], { storage });
  assert.equal(next[B], 'Oxygen');
  assert.equal(next[A], 'Neon');
  assert.equal(next[C], original[C]);
  const reload = store(storage.getItem(key));
  const later = giveCardElements([twin(1)], { storage: reload });
  assert.equal(later[B], 'Oxygen');
  assert.equal(later[A], 'Neon');
  assert.equal(later[C], original[C]);
  assert.equal(later[twin(1)], 'Hydrogen');
});

test('arrivals one at a time, separated by reloads, fill the initial round before any numbers', () => {
  let storage = store();
  giveCardElements([{ id: B, label: 'Oxygen' }], { storage });
  for (let index = 1; index <= 119; index += 1) {
    storage = store(storage.getItem(key));
    const next = giveCardElements([twin(index)], { storage });
    assert.equal(next[B], 'Oxygen');
    assert.equal(next[twin(index)], index < 118 ? CARD_ELEMENTS[index] : CARD_ELEMENTS[index - 118] + ' 2');
  }
});

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { CARD_WORDS, bornCardWord, cardWord, giveCardWords } from './cardWords.js';

const TREE = 'lw-40402bad4f7c'; const MANDALA = 'lw-283e4e8fee68'; const TEST_CARD = 'lw-b0fe81f61b44';
const store = () => { const map = new Map(); return { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value) }; };

test('the list is 256 plain words, and it never changes', () => {
  assert.equal(new Set(CARD_WORDS.map(word => word.toLowerCase())).size, 256);
  for (const word of CARD_WORDS) assert.match(word, /^[A-Z][a-z]{2,8}$/);
  // A changed list renames cards in homes and breaks the match with their Wi-Fi
  // names. If this fails, put the list back; do not update the number.
  assert.equal(createHash('sha256').update(CARD_WORDS.join(' ')).digest('hex').slice(0, 16), '8509205ed63619d6');
});

test('a card has the same word everywhere, from its id alone', () => {
  assert.deepEqual([TREE, MANDALA, TEST_CARD].map(id => cardWord(id, store())), ['Sky', 'Spirit', 'Steel']);
  assert.equal(cardWord('LW-40402BAD4F7C', store()), 'Sky');
  assert.equal(cardWord(TREE, null), 'Sky');
  for (const id of ['', null, 'lw-north-card', 'card']) assert.equal(bornCardWord(id), '');
});

test('cards bought together, one number apart, never share a word', () => {
  const words = Array.from({ length: 256 }, (_, last) => bornCardWord(`lw-b0fe81f61b${last.toString(16).padStart(2, '0')}`));
  assert.equal(new Set(words).size, 256);
});

test('two cards of one person never share a word: the first keeps it, the later takes the next', () => {
  const storage = store();
  const twin = 'lw-000000004f7c';
  giveCardWords([TREE, twin, MANDALA], { storage });
  assert.equal(cardWord(TREE, storage), 'Sky');
  assert.equal(cardWord(twin, storage), 'Bell');
  // Seen in another order later, both keep what they have.
  giveCardWords([twin, MANDALA, TREE], { storage });
  assert.deepEqual([TREE, twin, MANDALA].map(id => cardWord(id, storage)), ['Sky', 'Bell', 'Spirit']);
});

test('a word somebody already typed as a name is not given to another card', () => {
  const storage = store();
  giveCardWords([TREE], { storage, taken: ['  sky ', null] });
  assert.equal(cardWord(TREE, storage), 'Bell');
});

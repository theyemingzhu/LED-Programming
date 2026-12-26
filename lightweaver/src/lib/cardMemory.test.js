import assert from 'node:assert/strict';
import test from 'node:test';
import { cardForProject, describeFoundCard, lastPieceForCard } from './cardMemory.js';

const tree = 'lw-40402bad4f7c';
const mandala = 'lw-283e4e8fee68';
const cloudProjects = [
  { id: 'c1', embeddedProjectId: 'p-tree', title: 'Tree', boundCardId: tree },
  { id: 'c2', embeddedProjectId: 'p-mandala', title: 'Mandala' },
];

test('a wiped card is remembered by the piece the account last saw on it', () => {
  const accountCards = [{ cardId: tree, projectId: 'p-mandala', projectTitle: 'Mandala' }];
  // The last piece seen on the card wins over an older binding.
  assert.equal(lastPieceForCard(tree, { cloudProjects, accountCards }).name, 'Mandala');
  assert.equal(lastPieceForCard(tree, { cloudProjects }).item.id, 'c1');
  assert.equal(lastPieceForCard(mandala, { cloudProjects }), null);
  const gone = lastPieceForCard(mandala, { accountCards: [{ cardId: mandala, projectTitle: 'Moon' }] });
  assert.equal(gone.name, 'Moon');
  assert.equal(gone.item, null);
});

test('an artwork names its own card, and raw or odd ids are never matched', () => {
  const artworks = [{ name: 'The big tree', cardId: tree, projectId: 'c1' }];
  assert.equal(lastPieceForCard(tree, { artworks, cloudProjects }).name, 'The big tree');
  assert.equal(lastPieceForCard('tree', { artworks, cloudProjects }), null);
  assert.equal(cardForProject({ id: 'p-tree' }, { artworks, cloudProjects }), tree);
});

test('a found card is described by its piece, and by no id when nothing is known', () => {
  const found = describeFoundCard({ id: tree, projectId: 'p-tree', name: 'old name' }, { cloudProjects });
  assert.equal(found.piece.name, 'Tree');
  assert.equal(found.saved, true);
  assert.equal(describeFoundCard({ id: tree, projectId: 'x', name: 'Lightweaver' }).piece.name, '');
  const blank = describeFoundCard({ id: tree, noProject: true }, { cloudProjects });
  assert.equal(blank.empty, true);
  assert.equal(blank.piece.name, 'Tree');
});

test('a design goes to the card it was last saved to, and stays on any card that holds it', () => {
  const accountCards = [{ cardId: mandala, projectId: 'p-tree' }];
  assert.equal(cardForProject({ id: 'p-tree' }, { cloudProjects, accountCards }), mandala);
  assert.equal(cardForProject({ id: 'p-tree', cardBinding: { cardId: tree } }, { cloudProjects, accountCards }), tree);
  assert.equal(cardForProject({ id: 'p-tree', cardBinding: { cardId: tree } }, { cloudProjects, accountCards, prefer: mandala }), mandala);
  assert.equal(cardForProject({ id: 'new' }, { cloudProjects, accountCards }), '');
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { cardForProject, describeFoundCard, independentArtworkProject, lastPieceForCard, savedPiece } from './cardMemory.js';
import { projectSummary, readProjectSummary } from './projectSummary.js';

const tree = 'lw-40402bad4f7c';
const mandala = 'lw-283e4e8fee68';
const cloudProjects = [
  { id: 'c1', embeddedProjectId: 'p-tree', title: 'Tree', boundCardId: tree, summary: { v: 1, leds: 300, art: true } },
  { id: 'c2', embeddedProjectId: 'p-mandala', title: 'Mandala', summary: { v: 1, leds: 400, art: true } },
];

test('an independent drawing has no destination in the library, card history or full project', () => {
  const draft = { id: 'p-draft' };
  const saved = { id: 'c-draft', embeddedProjectId: draft.id };
  const memory = { remoteId: saved.id, cloudProjects: [...cloudProjects, saved], artworks: [{ cardId: tree, projectId: 'c1' }] };
  assert.equal(independentArtworkProject(draft, memory), true);
  assert.equal(independentArtworkProject({ ...draft, cardBinding: { cardId: tree } }, memory), false);
  assert.equal(independentArtworkProject(draft, { ...memory, accountCards: [{ cardId: tree, projectId: draft.id }] }), false);
  assert.equal(independentArtworkProject(draft, { ...memory, pickerCards: [{ id: tree, projectId: draft.id }] }), false);
  assert.equal(independentArtworkProject(draft, { ...memory, artworks: [{ cardId: tree, projectId: saved.id }] }), false);
  assert.equal(independentArtworkProject(draft, { ...memory, cloudProjects: [{ ...saved, boundCardId: tree }] }), false);
  assert.equal(independentArtworkProject(draft, { ...memory, cloudProjects: [saved, { ...saved, id: 'c1' }] }), false);
  assert.equal(independentArtworkProject({ id: 'p-other' }, memory), false);
});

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

const beforeResetMemory = {
  cloudProjects,
  accountCards: [{ cardId: mandala, projectId: 'p-mandala', projectTitle: 'Mandala' }],
};

test('a different live project on the same USB card wins before and after the reset', () => {
  const reported = { cardId: mandala, hasProject: true, projectId: 'p-tree', projectName: 'Old Tree' };
  const current = lastPieceForCard(mandala, beforeResetMemory, reported);
  assert.equal(current.item.id, 'c1');
  assert.equal(current.name, 'Tree');
  assert.equal(current.matchesHistory, false);
  const blank = { id: mandala, noProject: true };
  assert.deepEqual(describeFoundCard(blank, beforeResetMemory, reported).piece, current);
  const usual = { ...reported, projectId: 'p-mandala', projectName: 'Mandala' };
  assert.equal(lastPieceForCard(mandala, beforeResetMemory, usual).matchesHistory, true);
  assert.equal(describeFoundCard(blank, beforeResetMemory, usual).piece.item.id, 'c2');
  const renamedArtwork = { name: 'North panel', cardId: mandala, projectId: 'c1', installedRevision: 2 };
  const artworkMemory = { cloudProjects, artworks: [renamedArtwork] };
  const restored = describeFoundCard(blank, artworkMemory, reported).piece;
  assert.equal(restored.name, 'Tree');
  assert.equal(restored.item.title, 'Tree');
  // A new live project on Wi-Fi always takes priority over the pre-reset one.
  const occupied = { id: mandala, projectId: 'p-mandala' };
  assert.equal(describeFoundCard(occupied, beforeResetMemory, reported).piece.item.id, 'c2');
});

test('an unknown USB project, a name alone and an incomplete copy cannot borrow a confirmed restore', () => {
  const blank = { id: mandala, noProject: true };
  for (const [projectId, projectName] of [['lotus', 'Lotus'], ['', 'Mandala'], ['lotus', 'Mandala']]) {
    const report = { cardId: mandala, hasProject: true, projectId, projectName };
    const piece = lastPieceForCard(mandala, beforeResetMemory, report);
    assert.equal(piece.name, projectName);
    assert.equal(piece.item, null);
    assert.equal(piece.summary, null);
    assert.ok(!describeFoundCard(blank, beforeResetMemory, report).piece?.item);
  }
  const partial = { ...cloudProjects[0], summary: { v: 1, leds: 300, partial: true } };
  const memory = { ...beforeResetMemory, cloudProjects: [partial, cloudProjects[1]] };
  const report = { cardId: mandala, hasProject: true, projectId: 'p-tree', projectName: 'Tree' };
  const piece = lastPieceForCard(mandala, memory, report);
  assert.equal(piece.partial, true);
  assert.equal(piece.item, null);
  assert.equal(describeFoundCard(blank, memory, report).piece.item, null);
});

test('chip checks and unnamed legacy reports are historical only, and explicit empty overrides stale fields', () => {
  const blank = { id: mandala, noProject: true };
  for (const hasProject of [null, true]) {
    const report = { cardId: mandala, hasProject, projectId: '', projectName: '' };
    const history = lastPieceForCard(mandala, beforeResetMemory, report);
    assert.equal(history.name, 'Mandala');
    assert.ok(!history.matchesHistory);
    assert.equal(describeFoundCard(blank, beforeResetMemory, report).piece, null);
  }
  for (const report of [
    { cardId: mandala, hasProject: false, projectId: 'p-tree', projectName: 'Tree' },
    { cardId: tree, hasProject: true, projectId: 'p-tree', projectName: 'Tree' },
  ]) {
    assert.equal(lastPieceForCard(mandala, beforeResetMemory, report), null);
    assert.equal(describeFoundCard(blank, beforeResetMemory, report).piece, null);
  }
  // An ordinary search for an already-wiped board keeps its recovery path.
  assert.equal(describeFoundCard(blank, beforeResetMemory).piece.item.id, 'c2');
});

test('an artwork names its own card, and raw or odd ids are never matched', () => {
  const artworks = [{ name: 'The big tree', cardId: tree, projectId: 'c1' }];
  assert.equal(lastPieceForCard(tree, { artworks, cloudProjects }).name, 'The big tree');
  assert.equal(lastPieceForCard('tree', { artworks, cloudProjects }), null);
  assert.equal(cardForProject({ id: 'p-tree' }, { artworks, cloudProjects }), tree);
});

test('linking an artwork to a card cannot manufacture a recoverable copy or redirect a design', () => {
  const artworks = [{ name: 'Mandala', cardId: mandala, projectId: 'c1' }];
  const memory = { artworks, cloudProjects };
  const last = lastPieceForCard(mandala, memory);
  assert.equal(last.name, 'Mandala');
  assert.equal(last.item, null);
  assert.equal(last.summary, null);
  assert.equal(describeFoundCard({ id: mandala, noProject: true }, memory).piece.item, null);
  assert.equal(cardForProject({ id: 'p-tree' }, { ...memory, prefer: mandala }), tree);
  assert.equal(cardForProject({ id: 'p-tree' }, { ...memory, cloudProjects: [{ ...cloudProjects[0], boundCardId: null }] }), '');
});

test('what a card actually played outranks an unrelated artwork link and a stale binding', () => {
  const artworks = [{ name: 'Mandala', cardId: mandala, projectId: 'c1' }];
  const observed = { cardId: mandala, projectId: 'p-mandala', projectTitle: 'Mandala' };
  const memory = { artworks, cloudProjects, accountCards: [observed] };
  assert.equal(lastPieceForCard(mandala, memory).item.id, 'c2');
  const missing = lastPieceForCard(tree, { cloudProjects, accountCards: [{ ...observed, cardId: tree, projectId: 'gone' }] });
  assert.equal(missing.name, 'Mandala');
  assert.equal(missing.item, null);
});

test('an installed artwork can be suggested after a wipe, but an empty, missing or draft copy cannot', () => {
  const artworks = [{ name: 'Mandala', cardId: mandala, projectId: 'c2', installedRevision: 1 }];
  const saved = lastPieceForCard(mandala, { artworks, cloudProjects });
  assert.equal(saved.item.id, 'c2');
  for (const change of [{ summary: { v: 1, leds: 0, strips: 0 } }, { draftOfProjectId: 'other' }, { archived: true }]) {
    assert.equal(lastPieceForCard(mandala, { artworks, cloudProjects: [{ ...cloudProjects[1], ...change }] }).item, null);
  }
});

test('a partial card export remains editable without counting as a recoverable project', () => {
  const document = { id: 'p-tree', name: 'Tree', layout: { strips: [{ pixelCount: 400 }] } };
  for (const origin of [{ kind: 'card-partial' }, { kind: 'card-copy', partial: true }]) {
    const partial = { ...document, origin };
    const summary = readProjectSummary(JSON.stringify(projectSummary(partial)));
    assert.equal(summary.partial, true);
    const online = { cloudProjects: [{ ...cloudProjects[0], summary }] };
    const local = { browserRecords: [{ id: 'device-tree', project: partial }] };
    for (const memory of [online, local]) {
      assert.ok(savedPiece('p-tree', memory).item);
      assert.equal(describeFoundCard({ id: tree, projectId: 'p-tree' }, memory).saved, false);
    }
    assert.equal(lastPieceForCard(tree, online).confirmed, false);
    const complete = { browserRecords: [{ id: 'complete', project: document }] };
    assert.equal(savedPiece('p-tree', { ...online, ...complete }).item.id, 'complete');
    assert.equal(savedPiece('p-tree', { ...online, ...complete }).confirmed, true);
  }
});

test('legacy metadata is available for editing without promising recovery until the document is known', () => {
  const original = { ...cloudProjects[0], summary: null };
  for (const summary of [null, undefined, { v: 1, leds: 300, art: false }]) {
    const memory = { cloudProjects: [{ ...original, summary }] };
    assert.equal(savedPiece('p-tree', memory).item.id, 'c1');
    assert.equal(lastPieceForCard(tree, memory).confirmed, false);
    assert.equal(describeFoundCard({ id: tree, projectId: 'p-tree' }, memory).saved, false);
  }
  const document = { id: 'p-tree', layout: { strips: [{ pixelCount: 120 }] } };
  assert.equal(savedPiece('p-tree', { cloudProjects: [{ ...original, document }] }).confirmed, true);
});

test('a partial export never hides a complete backup of the same project or confirms a different document', () => {
  const document = { id: 'p-tree', layout: { strips: [{ pixelCount: 120 }] } };
  const partial = { ...document, origin: { kind: 'card-partial' } };
  const records = [{ id: 'import', project: partial }, { id: 'original', project: document }];
  assert.equal(savedPiece('p-tree', { browserRecords: records }).item.id, 'original');
  const [original] = cloudProjects;
  const imported = { ...original, id: 'import', summary: projectSummary(partial) };
  assert.equal(savedPiece('p-tree', { cloudProjects: [imported, original] }).item.id, original.id);
  const changed = { ...original, document: { ...document, id: 'p-mandala' } };
  assert.equal(savedPiece('p-tree', { cloudProjects: [changed] }), null);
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

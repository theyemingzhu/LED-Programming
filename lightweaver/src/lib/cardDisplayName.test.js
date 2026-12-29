import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cardChoiceNames, cardDisplayName, cardTabNames, shortCardName } from './cardDisplayName.js';
import { deriveCardTabs } from './cardTabs.js';
import { deriveCardHomeName } from './cardHomeName.js';
import { normalizeCardReadiness } from './cardReadiness.js';
import { pieceFromReads } from './placeSession.js';

const store = entries => ({ getItem: key => (key in entries ? entries[key] : null) });

describe('cardDisplayName', () => {
  it('uses the owner label or element after an exact blank reinstall, restore and switch to Oxygen', () => {
    const id = 'lw-283e4e8fee68', other = 'lw-40402bad4f7c';
    const records = [{ id, cardName: 'Spirit' }, { id: other }];
    const blank = { cardId: id, bootId: 'after-erase', capabilities: { cardName: 1 }, cardName: '',
      runtimePhase: 'factory', configValid: false };
    const restored = { ...blank, bootId: 'after-restore', runtimePhase: 'ready', configValid: true,
      projectId: 'mandala', projectName: 'Mandala Test' };
    for (const [label, accountName, expected] of [['Studio label', 'Gallery', 'Studio label'], ['', 'Gallery', 'Gallery'], ['', '', 'Neon']]) {
      const storage = store({ [`lw_card_picker_card_v1:${id}`]: JSON.stringify(records[0]), [`lw_card_picker_label_v1:${id}`]: label });
      const accountCards = [{ cardId: id, name: accountName }];
      const names = args => cardTabNames({ records, accountCards, storage, ...args }).nameFor;
      for (const status of [blank, restored]) {
        const readiness = normalizeCardReadiness(status);
        const link = { card: { id }, readiness, state: 'connected-direct', validatedBootId: status.bootId };
        const home = deriveCardHomeName({ link, accountName, storage });
        assert.equal(home.title, expected);
        assert.equal(home.named, Boolean(label || accountName));
        assert.equal(names({ liveId: id, liveName: home.ownName, liveNameCleared: home.cardNameCleared })({ id }), expected);
        for (const answer of [readiness, status]) {
          const piece = pieceFromReads({ cardId: id }, 'lightweaver-ee68.local', answer);
          const nameFor = names({ liveId: other, answers: { [id]: { reachable: true, piece } } });
          assert.equal(nameFor({ id }), expected);
          assert.equal(nameFor({ id: other }), 'Oxygen');
        }
      }
      assert.equal(cardDisplayName(id, storage), 'Spirit', 'the remembered record was not deleted');
    }
  });
  it('preserves the last name on absent, invalid, unsupported or unmatched blank reports', () => {
    const id = 'lw-283e4e8fee68', other = 'lw-40402bad4f7c';
    const records = [{ id, cardName: 'Spirit' }];
    const storage = store({ [`lw_card_picker_card_v1:${id}`]: JSON.stringify(records[0]) });
    const status = { cardId: id, bootId: 'after-erase', capabilities: { cardName: 1 } };
    for (const change of [{}, { cardName: null }, { cardName: ' ' }, { cardName: 0 },
      { cardName: '', capabilities: {} }, { cardName: '', bootId: '' }, { cardName: '', cardId: other }]) {
      const raw = { ...status, ...change };
      const readiness = normalizeCardReadiness(raw);
      const link = { card: { id }, readiness, state: 'connected-direct', validatedBootId: status.bootId };
      assert.equal(deriveCardHomeName({ link, storage }).title, 'Spirit');
      const piece = pieceFromReads({ cardId: id }, 'lightweaver-ee68.local', raw);
      const answers = { [id]: { reachable: true, piece } };
      assert.equal(cardTabNames({ records, accountCards: [], liveId: other, answers, storage }).nameFor({ id }), 'Spirit');
    }
    const readiness = normalizeCardReadiness({ ...status, cardName: '' });
    const link = { card: { id }, readiness, state: 'connected-direct', validatedBootId: status.bootId };
    for (const change of [{ validatedBootId: 'earlier' }, { state: 'revalidating' }, { card: null },
      { readiness: { ...status, cardName: '', bootId: 7 }, validatedBootId: 7 }]) {
      assert.equal(deriveCardHomeName({ link: { ...link, ...change }, storage }).title, 'Spirit');
    }
    const piece = pieceFromReads({ cardId: id }, 'lightweaver-ee68.local', readiness);
    const answers = { [id]: { reachable: false, piece } };
    assert.equal(cardTabNames({ records, accountCards: [], liveId: other, answers, storage }).nameFor({ id }), 'Spirit');
    assert.equal(cardTabNames({ records, accountCards: [], liveId: id, answers: { [id]: { reachable: true, piece } }, storage }).nameFor({ id }), 'Spirit');
  });
  it('keeps a verified USB card name in the tab and controls after switching away and checking it over Wi-Fi', () => {
    const id = 'lw-283e4e8fee68';
    const other = 'lw-40402bad4f7c';
    const storage = store({ [`lw_card_picker_label_v1:${id}`]: 'Studio label' });
    const accountCards = [{ cardId: id, name: 'Account label' }];
    const records = [{ id, cardName: 'Spirit' }, { id: other }];
    const status = { cardId: id, bootId: 'boot-1', cardName: 'Boron', capabilities: { cardName: 1 },
      projectId: 'mandala', projectName: 'Mandala Test' };
    const link = { card: { id }, readiness: status, state: 'connected-direct', validatedBootId: 'boot-1' };
    const name = deriveCardHomeName({ link, storage, accountName: accountCards[0].name });
    assert.equal(name.title, 'Boron');
    const tab = (live, liveName, answers) => deriveCardTabs({
      records, live, answers, ...cardTabNames({ records, accountCards, storage, liveId: live.id, liveName, answers }),
    }).find(card => card.id === id);
    const live = { id, verified: true, projectId: status.projectId, projectName: status.projectName };
    assert.equal(tab(live, name.ownName, {}).displayName, 'Boron');
    for (const cached of [true, false]) {
      const answer = cached ? { ...status, capabilities: {}, cardNameSupported: true } : status;
      const piece = pieceFromReads({ cardId: id }, 'lightweaver-ee68.local', answer);
      const checked = tab({ id: other }, 'Oxygen', { [id]: { cached, reachable: true, piece } });
      assert.equal(checked.displayName, 'Boron');
      assert.equal(checked.piece, 'Mandala Test');
    }
  });
  it('ignores old, mismatched and unsupported names until this exact card reports its own', () => {
    const id = 'lw-283e4e8fee68', other = 'lw-40402bad4f7c';
    const piece = { cardId: id, bootId: 'boot-1', cardName: 'Boron', cardNameSupported: true };
    const name = (answer, liveId = other) => cardTabNames({
      records: [{ id }], accountCards: [{ cardId: id, name: 'Gallery' }], liveId,
      answers: { [id]: answer }, storage: null,
    }).nameFor({ id });
    assert.equal(name({ reachable: true, piece }, id), 'Gallery', 'an old poll cannot name the current link');
    assert.equal(name({ reachable: false, piece }), 'Gallery');
    for (const change of [{ cardId: other }, { bootId: '' }, { cardNameSupported: false }]) {
      assert.equal(name({ reachable: true, piece: { ...piece, ...change } }), 'Gallery');
    }
    assert.equal(name({ reachable: true, piece }), 'Boron');
  });
  it('gives artwork options with duplicate aliases and identical ID endings the same distinct prefixes as tabs', () => {
    const a = 'lw-001000114f7c', b = 'lw-001000224f7c';
    const accountCards = [{ cardId: b, name: 'gallery' }, { cardId: a, name: 'Gallery' }];
    const choices = cardChoiceNames({ accountCards, storage: store({}) });
    assert.equal(choices.get(a), 'Oxygen · Gallery');
    assert.equal(choices.get(b), 'Neon · gallery');
    assert.equal(accountCards[0].name, 'gallery');
  });
  it('reserves known cards when the cable alone reveals a new ID, without borrowing project titles', () => {
    const a = 'lw-001000114f7c', b = 'lw-001000224f7c';
    const records = [{ id: a, name: 'Matrix piece' }];
    const choices = cardChoiceNames({ records, liveId: b, storage: store({}) });
    assert.equal(choices.get(a), 'Oxygen');
    assert.equal(choices.get(b), 'Neon');
    const named = cardChoiceNames({ records, liveId: b, liveName: 'OXYGEN', storage: store({}) });
    assert.equal(named.get(a), 'Neon');
    assert.equal(named.get(b), 'OXYGEN');
  });
  it('reserves the same explicit name displayed on the bar, even for a newly connected card', () => {
    const a = 'lw-40402bad4f7c', b = 'lw-283e4e8fee68';
    const accountCards = [{ cardId: b, name: 'oXygen' }];
    for (const source of [
      { accountCards },
      { liveId: b, liveName: 'oXygen' },
      { records: [{ id: a }, { id: b, cardName: 'oXygen' }] },
      { liveId: b, storage: store({ [`lw_card_picker_label_v1:${b}`]: 'oXygen' }) },
      { liveId: b, storage: store({ [`lw_card_picker_card_v1:${b}`]: JSON.stringify({ id: b, cardName: 'oXygen' }) }) },
    ]) {
      const { words, nameFor } = cardTabNames({ records: [{ id: a }], accountCards: [], storage: store({}), ...source });
      assert.equal(nameFor({ id: b }), 'oXygen');
      assert.equal(nameFor({ id: a }), 'Neon');
      assert.equal(words[b], 'Oxygen');
    }
  });
  it('reserves only the highest-priority owner name, never the project or a hidden alias', () => {
    const a = 'lw-40402bad4f7c', b = 'lw-283e4e8fee68';
    const { nameFor } = cardTabNames({
      records: [{ id: a }, { id: b, name: 'Oxygen', cardName: 'Old name', label: 'Oxygen' }],
      accountCards: [{ cardId: b, name: 'Oxygen' }], liveId: b, liveName: 'Upper landing', storage: store({}),
    });
    assert.equal(nameFor({ id: a }), 'Oxygen');
    assert.equal(nameFor({ id: b }), 'Upper landing');
  });
  it('defaults to a stable element over USB and Wi-Fi, preserving deliberate old-word names', () => {
    const a = 'lw-40402bad4f7c', b = 'lw-283e4e8fee68';
    const legacy = store({ lw_card_words_v1: JSON.stringify({ [a]: 'Sky', [b]: 'Spirit' }) });
    assert.deepEqual([a, b].map(id => cardDisplayName(id, legacy)), ['Oxygen', 'Neon']);
    assert.equal(cardDisplayName(a, null, { cardName: 'Sky' }), 'Sky');
    assert.equal(cardDisplayName(b, legacy, { accountName: 'Spirit' }), 'Spirit');
    assert.equal(cardDisplayName(b, store({ [`lw_card_picker_label_v1:${b}`]: 'Spirit' })), 'Spirit');
  });
  it('uses the label the owner gave this card in the picker', () => {
    assert.equal(cardDisplayName('lw-b0fe81f61b44', store({ 'lw_card_picker_label_v1:lw-b0fe81f61b44': '  Hall lotus ' })), 'Hall lotus');
  });
  it('falls back to the element of the card', () => {
    assert.equal(cardDisplayName('lw-b0fe81f64f7c', store({})), 'Oxygen');
    assert.equal(shortCardName('lw-b0fe81f64f7c'), 'Card 4f7c');
  });
  it('keeps descriptive card ids distinct when they share the same generic suffix', () => {
    assert.equal(shortCardName('lw-north-card'), 'Lightweaver card · north');
    assert.equal(shortCardName('lw-south-card'), 'Lightweaver card · south');
    assert.equal(shortCardName('card'), 'Lightweaver card');
  });
  it('ignores a label saved for another card or an empty one', () => {
    assert.equal(cardDisplayName('lw-b0fe81f64f7c', store({
      'lw_card_picker_label_v1:lw-other': 'Other',
      'lw_card_picker_label_v1:lw-b0fe81f64f7c': '   ',
    })), 'Oxygen');
  });
  it('survives blocked storage and an unknown card', () => {
    assert.equal(cardDisplayName('lw-b0fe81f64f7c', { getItem() { throw new Error('blocked'); } }), 'Oxygen');
    assert.equal(cardDisplayName('', store({})), '');
    assert.equal(cardDisplayName(undefined, store({})), '');
  });
});

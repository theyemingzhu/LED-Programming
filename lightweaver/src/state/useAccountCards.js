import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { accountCardToSave, renamedAccountCard } from '../lib/accountCardRecord.js';
import { getCardLinkState, subscribeCardLink } from '../lib/cardLink.js';
import { readPickerLabel } from '../lib/cardPicker.js';
import { mayRecordConnection, useCardConnectionChoice, useCurrentSession } from './cardAccount.js';

// The cards the signed-in account remembers. A convenience, so every failure is
// swallowed into "no cards": nothing here may block or alarm the owner.

const SAVE_RETRY_MS = 30_000;
const EMPTY_CARDS = [];

function newestFirst(rows) {
  return [...rows].sort((a, b) => String(b.lastSeenAt).localeCompare(String(a.lastSeenAt))
    || a.cardId.localeCompare(b.cardId));
}

export function useAccountCards({ client, session }) {
  const [cards, setCards] = useState([]);
  const [loadedFor, setLoadedFor] = useState(null);
  const cardsRef = useRef([]);
  const sentRef = useRef(new Map());
  const link = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const signedIn = session?.status === 'authenticated';
  const person = signedIn ? `${session.username || session.email || ''}` : '';
  const scope = useCurrentSession(person, client);
  useCardConnectionChoice(person);

  const applyCards = useCallback(rows => {
    cardsRef.current = rows;
    setCards(rows);
  }, []);

  useEffect(() => {
    sentRef.current = new Map();
    setLoadedFor(null);
    if (!signedIn || typeof client?.listCards !== 'function') {
      applyCards([]);
      return undefined;
    }
    applyCards([]);
    let cancelled = false;
    client.listCards().then(rows => {
      if (cancelled || !scope.active) return;
      applyCards(newestFirst(rows));
      setLoadedFor(scope);
    }).catch(() => { /* Cards are a convenience; stay quiet. */ });
    return () => { cancelled = true; };
  }, [applyCards, client, scope, signedIn]);

  const saveCard = useCallback(async (cardId, fields) => {
    if (!signedIn || !scope.active || typeof client?.saveCard !== 'function') return null;
    try {
      const row = await client.saveCard(cardId, fields);
      if (!scope.active) return null;
      applyCards(newestFirst([...cardsRef.current.filter(other => other.cardId !== row.cardId), row]));
      return row;
    } catch {
      return null;
    }
  }, [applyCards, client, scope, signedIn]);

  const forgetCard = useCallback(async cardId => {
    if (!signedIn || !scope.active || typeof client?.forgetCard !== 'function') return false;
    applyCards(cardsRef.current.filter(other => other.cardId !== cardId));
    try {
      await client.forgetCard(cardId);
      return scope.active;
    } catch {
      return false;
    }
  }, [applyCards, client, scope, signedIn]);

  // The card's name lives here and in the picker's label store, never on the card.
  const renameCard = useCallback((record, label) => {
    const existing = cardsRef.current.find(other => other.cardId === record?.id);
    return saveCard(record.id, renamedAccountCard(existing, record, label));
  }, [saveCard]);

  useEffect(() => {
    if (!scope.active || !mayRecordConnection(session, link) || loadedFor !== scope || typeof client?.saveCard !== 'function') return;
    const cardId = link?.card?.id;
    if (!cardId) return;
    const accountCard = cardsRef.current.find(other => other.cardId === cardId) || null;
    const decision = accountCardToSave({
      accountCard,
      previous: sentRef.current.get(cardId) || null,
      link,
      session,
      label: readPickerLabel(cardId),
      accountName: accountCard?.name || '',
    });
    if (!decision) return;
    // Marked before sending, so one change is sent once. A failed save is
    // forgotten after a pause, so the next link update tries again: an address
    // that moved mid-boot must reach the account, or a new computer would be
    // sent to the old one.
    sentRef.current.set(cardId, decision);
    saveCard(decision.cardId, decision.fields).then(row => {
      if (row || sentRef.current.get(cardId) !== decision) return;
      setTimeout(() => {
        if (sentRef.current.get(cardId) === decision) sentRef.current.delete(cardId);
      }, SAVE_RETRY_MS);
    });
  }, [client, link, loadedFor, saveCard, scope, session]);

  const cardsLoaded = loadedFor === scope;
  return { cards: cardsLoaded ? cards : EMPTY_CARDS, cardsLoaded, saveCard, forgetCard, renameCard };
}

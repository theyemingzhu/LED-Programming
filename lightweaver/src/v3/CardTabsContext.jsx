// The cards the bottom bar shows, kept once for the bar, the top bar and Save to
// card, so all three name the same card. Contract: docs/cards-bar.md.
//
// Studio is linked to one card. The other cards on the bar are only read: a
// plain look at each, every half minute, while this page is in front and the
// browser already lets it reach the home network. Nothing here connects,
// pairs or writes, and it never raises the browser's permission question.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useProject } from '../state/ProjectContext.jsx';
import { useOptionalCloudLibrary } from '../state/CloudLibraryContext.jsx';
import { usePlaceLinks } from '../components/projects/usePlaceLinks.js';
import { cardDisplayName } from '../lib/cardDisplayName.js';
import { cardHomeNameVersion, subscribeCardHomeName } from '../lib/cardHomeName.js';
import { canPushDirectlyToCard } from '../lib/cardConnection.js';
import { readPersistedCardIdentity } from '../lib/cardIdentity.js';
import { isCardTransportConnected } from '../lib/cardConnectionFlow.js';
import { mergeAccountCards, readCardPickerRecords } from '../lib/cardPicker.js';
import { numberCards } from '../lib/cardNumbers.js';
import { giveCardWords } from '../lib/cardWords.js';
import { deriveCardTabs, editedCardId, linkedCardGroups } from '../lib/cardTabs.js';
import { localNetworkAnswer } from '../lib/localNetworkPermission.js';
import { findPiece } from '../lib/placeSession.js';
import { listProjectLibraryRecords } from '../lib/projectStorage.js';

export const CARD_LOOK_MS = 30000;
const PROBLEM_STATES = new Set(['wrong-card', 'target-mismatch', 'update-rolled-back', 'update-required', 'attention-required']);
const BUSY_STATES = new Set(['connecting', 'confirming', 'recovering', 'reconnecting', 'verifying', 'updating', 'update-recovering']);
const EMPTY = Object.freeze([]);

const CardTabsContext = createContext(null);
export const useCardTabs = () => useContext(CardTabsContext);

const hostsOf = card => [card.address, card.host, card.hostname].filter(Boolean);

function useOtherCards(cards, liveId) {
  const [answers, setAnswers] = useState({});
  const cardsRef = useRef(cards);
  cardsRef.current = cards;
  const liveRef = useRef(liveId);
  liveRef.current = liveId;
  const look = useCallback(async () => {
    const others = cardsRef.current.filter(card => card.id !== liveRef.current && hostsOf(card).length);
    if (!others.length || document.visibilityState === 'hidden') return;
    if (!canPushDirectlyToCard() && await localNetworkAnswer() !== 'granted') return;
    await Promise.all(others.map(async card => {
      const piece = await findPiece({ id: card.id, name: card.id, cardId: card.id }, { found: { [card.id]: hostsOf(card) } });
      setAnswers(now => ({ ...now, [card.id]: { reachable: piece.reachable, piece: piece.reachable ? piece : null } }));
    }));
  }, []);
  // Asked again when the list or the linked card changes: the card just left is
  // the one a person looks at next.
  const key = `${liveId}|${cards.map(card => `${card.id}@${hostsOf(card).join(',')}`).join('|')}`;
  useEffect(() => {
    const first = setTimeout(look, 400);
    const timer = setInterval(look, CARD_LOOK_MS);
    const onFront = () => { if (document.visibilityState === 'visible') void look(); };
    document.addEventListener('visibilitychange', onFront);
    return () => { clearTimeout(first); clearInterval(timer); document.removeEventListener('visibilitychange', onFront); };
  }, [key, look]);
  // The card Studio was linked to a moment ago has not gone anywhere.
  const before = useRef({ id: '', connected: false });
  const left = useCallback((id, connected) => {
    const was = before.current;
    if (was.id && was.connected && was.id !== id) setAnswers(now => ({ ...now, [was.id]: { reachable: true, piece: null } }));
    before.current = { id, connected };
  }, []);
  return { answers, look, left };
}

export function CardTabsProvider({ link, lifecycle, blackout = false, enabled = true, children }) {
  const { projectId, projectName, cardBinding } = useProject();
  const cloud = useOptionalCloudLibrary();
  const names = useSyncExternalStore(subscribeCardHomeName, cardHomeNameVersion, cardHomeNameVersion);
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion(value => value + 1), []);
  const accountCards = cloud?.cards || EMPTY;
  const artworks = cloud?.artworks || EMPTY;
  const cloudProjects = cloud?.activeProjects || EMPTY;

  const linkedId = String(link?.card?.id || link?.readiness?.cardId || '').trim();
  // Before anything answers, Studio's own card is the one this browser is paired with.
  const liveId = linkedId || String(link?.expectedCard?.id || readPersistedCardIdentity()?.id || '').trim();
  const connected = isCardTransportConnected(link);
  const readiness = link?.readiness?.cardId === liveId ? link.readiness : null;

  const records = useMemo(() => (enabled ? mergeAccountCards(readCardPickerRecords(), accountCards) : EMPTY),
    // `names`, `version` and the link's id stand for changes in this browser's own storage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enabled, accountCards, liveId, connected, names, version]);
  const { answers, look, left } = useOtherCards(records, connected ? liveId : '');
  useEffect(() => { left(liveId, connected); }, [left, liveId, connected]);

  const memory = useMemo(() => ({ cloudProjects, artworks, accountCards, browserRecords: listProjectLibraryRecords() }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cloudProjects, artworks, accountCards, projectId, projectName, liveId, version]);

  const cardIds = records.map(record => record.id).join('|');
  const placeIds = useMemo(() => {
    const ours = new Set(cardIds.split('|'));
    const counts = new Map();
    for (const row of artworks) if (row.placeId && ours.has(row.cardId)) counts.set(row.placeId, (counts.get(row.placeId) || 0) + 1);
    return [...counts].filter(([, count]) => count > 1).map(([id]) => id);
  }, [artworks, cardIds]);
  const placeLinks = usePlaceLinks({ readPlaceLink: cloud?.readPlaceLink, savePlaceLink: cloud?.savePlaceLink }, cloud?.readPlaceLink ? placeIds : EMPTY);
  const linkRows = Object.fromEntries(placeIds.map(id => [id, placeLinks.linkOf(id)]));
  const linkKey = JSON.stringify(linkRows);

  const state = lifecycle?.state || '';
  const dot = !connected ? (BUSY_STATES.has(state) ? 'busy' : PROBLEM_STATES.has(state) ? 'problem' : 'off')
    : PROBLEM_STATES.has(state) || lifecycle?.label === 'Needs attention' || blackout ? 'problem' : 'on';
  const heldId = readiness ? String(readiness.projectId || '') : undefined;
  const heldName = String(readiness?.projectName || readiness?.piece?.name || '');

  const tabs = useMemo(() => {
    const ids = records.map(record => record.id);
    // The account's own order first, so two browsers of one person agree.
    const met = [...accountCards].sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || ''))).map(row => row.cardId);
    const all = [...met, ...ids, liveId].filter(Boolean);
    const numbers = numberCards(all);
    giveCardWords(all, { taken: [...records.map(record => record.label || record.cardName), ...accountCards.map(row => row.name)] });
    return deriveCardTabs({
      records, answers, numbers, memory,
      groups: linkedCardGroups(JSON.parse(linkKey), artworks),
      live: liveId ? { id: liveId, dot, status: connected ? 'Connected' : dot === 'busy' ? 'Connecting' : 'Not connected', ...(heldId === undefined ? {} : { projectId: heldId, projectName: heldName }) } : null,
      nameFor: record => cardDisplayName(record.id, undefined, { accountName: accountCards.find(row => row.cardId === record.id)?.name || '' }),
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [records, answers, accountCards, artworks, memory, liveId, connected, dot, heldId, heldName, linkKey, names]);

  const remoteId = cloud?.activeRemoteProject?.id || '';
  const editedId = useMemo(() => editedCardId({
    project: { id: projectId, cardBinding }, tabs, liveId: connected ? liveId : '', memory, remoteId,
  }), [projectId, cardBinding, tabs, connected, liveId, memory, remoteId]);

  const value = useMemo(() => {
    const edited = tabs.find(tab => tab.id === editedId) || null;
    return { tabs, edited, liveId, connected, look, refresh, artworks, linkOf: placeLinks.linkOf, saveLink: placeLinks.save };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabs, editedId, liveId, connected, look, refresh, artworks, linkKey, placeLinks.save]);
  return <CardTabsContext.Provider value={value}>{children}</CardTabsContext.Provider>;
}

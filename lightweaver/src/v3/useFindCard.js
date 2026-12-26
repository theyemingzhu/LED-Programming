// "Find my card" as one place: who is being looked for, every card that
// answers, and how the search ended. It opens no window. The state lives in
// Card Home, so it survives the moment a chosen card connects.
import { useCallback, useEffect, useRef, useState } from 'react';
import { findAndConnectCard } from '../lib/cardFind.js';
import { readPersistedCardIdentity } from '../lib/cardIdentity.js';
import { cardForProject, describeFoundCard, lastPieceForCard } from '../lib/cardMemory.js';
import { findCardById, stopQuietCardSearch } from '../lib/cardFindById.js';
import { readCardPickerRecords, searchPickerCards } from '../lib/cardPicker.js';
import { isCardLinkConnected } from '../lib/cardLink.js';
import { directReach } from '../lib/cardReach.js';
import { useFoundCard } from './useFoundCard.js';

const SLOW_AFTER_MS = 40_000;
const IDLE = { busy: false, slow: false, pairing: false, listing: false, ended: false, message: '', pageHost: '', localHandoff: null };
const NO_ANSWER = 'No card answered. Check that the piece has power and that this device is on the same Wi-Fi, then look again.';
const NETWORK_MESSAGES = {
  denied: 'This browser is not allowed to look on your Wi-Fi. Open this site’s settings, set Local network access to Allow, then look again.',
  blocked: 'This browser cannot look for a card on your Wi-Fi. Use Chrome or Edge on a computer.',
};

export function useFindCard({ cardLink, onFound = () => {} }) {
  const actions = useFoundCard();
  const { memory, project, remoteId, starter } = actions;
  const [state, setState] = useState(IDLE);
  const [found, setFound] = useState([]);
  const [chosen, setChosen] = useState(null);
  const run = useRef(null);
  useEffect(() => () => run.current?.abort(), []);

  const paired = readPersistedCardIdentity();
  const pairedId = paired?.id || cardLink?.expectedCard?.id || cardLink?.card?.id || '';
  const liveId = isCardLinkConnected(cardLink) ? cardLink.card?.id || '' : '';
  const designCardId = starter ? '' : cardForProject(project, { ...memory, remoteId, prefer: liveId || pairedId });
  const targetId = designCardId || pairedId;
  const targetPiece = targetId === designCardId && designCardId
    ? { name: project?.name || '', summary: lastPieceForCard(targetId, memory)?.summary || null }
    : lastPieceForCard(targetId, memory);
  const knowsACard = Boolean(targetId || cardLink?.discoveredCard?.id || memory.accountCards.length || readCardPickerRecords().length);

  const stop = useCallback(() => {
    run.current?.abort();
    run.current = null;
    setState(IDLE);
  }, []);
  const reset = useCallback(() => { stop(); setFound([]); setChosen(null); }, [stop]);

  // `others` looks for every card here, whichever piece is wanted, and keeps
  // the ones already on the list.
  const look = async ({ pair = false, cardPage = false, others = false } = {}) => {
    if (run.current && !others) return;
    run.current?.abort();
    stopQuietCardSearch();
    const controller = new AbortController();
    run.current = controller;
    const { signal } = controller;
    const current = () => run.current === controller && !signal.aborted;
    const note = card => {
      if (!current() || !card || (!others && card.id === targetId && card.exactWrites)) return;
      const row = { ...card, incompatible: card.incompatible || !card.exactWrites };
      setFound(list => [...list.filter(other => other.id !== row.id), row]);
    };
    if (!others) setFound([]);
    setChosen(null);
    setState({ ...IDLE, busy: true, pairing: pair, listing: others });
    const onProgress = message => { if (current()) setState(value => ({ ...value, message })); };
    const end = result => {
      if (current()) setState({ ...IDLE, ended: !result.ok, message: result.message || '', pageHost: result.cardPageHost || '', localHandoff: result.localHandoff || null });
      if (current() && result.ok) onFound();
    };
    const row = memory.accountCards.find(card => card.cardId === targetId);
    // A card that is changing Wi-Fi can take minutes, so the search may go on
    // for long. The one next step is shown well before it gives up.
    const slow = setTimeout(() => { if (current()) setState(value => ({ ...value, slow: true })); }, SLOW_AFTER_MS);
    try {
      let result;
      if (others) {
        onProgress('Looking for other cards on your Wi-Fi.');
        const known = new Set(found.map(card => card.id));
        const search = await searchPickerCards({ sweep: true, accountCards: memory.accountCards, signal, onCard: note });
        const fresh = search.cards.some(card => !known.has(card.id));
        end({ ok: false, message: fresh ? '' : 'No other card answered. Check that the other piece has power and is on this Wi-Fi.' });
        return;
      }
      if (pair || cardPage) {
        result = await findAndConnectCard({ link: cardLink || {}, pair, bridgeFirst: cardPage, signal, onProgress });
      } else {
        const reach = await directReach();
        if (!current()) return;
        if (NETWORK_MESSAGES[reach.state] && targetId !== pairedId) { end({ ok: false, message: NETWORK_MESSAGES[reach.state] }); return; }
        onProgress('Looking for your card. Allow local network access if asked.');
        result = await findCardById(targetId, { link: cardLink || {}, accountCards: memory.accountCards, onOther: note, signal, onProgress });
      }
      // Someone chose another card meanwhile. That choice stands, in silence.
      if (result.reason === 'cancelled') { if (current()) setState(IDLE); } else if (result.reason === 'not-found') end({ ...result, message: result.others ? '' : NO_ANSWER });
      else end(result.ok || result.message ? result : { ...result, message: 'The card answered but did not finish connecting. Look again.' });
    } catch {
      if (current()) setState({ ...IDLE, ended: true, message: 'Studio couldn’t finish connecting. Try again or open the connection options.' });
    } finally {
      clearTimeout(slow);
      if (run.current === controller) run.current = null;
    }
  };

  // A choice ends the search: the person has decided which card this is about.
  const act = async (card, action, ...args) => {
    run.current?.abort();
    run.current = null;
    setChosen({ card, busy: true, message: '', action });
    setState(value => ({ ...value, busy: false, ended: true, message: '' }));
    const result = await actions[action](card, ...args).catch(() => ({ ok: false, message: 'That did not finish. Nothing was changed on the card. Try again.' }));
    if (result.ok) { setChosen(null); setFound([]); setState(IDLE); onFound(); return; }
    setChosen({ card, busy: false, action, args, reason: result.reason || '', message: result.message || '' });
  };

  return {
    ...state, found, chosen, targetId, targetPiece, knowsACard, starter, project,
    pieces: actions.pieces, describe: card => describeFoundCard(card, memory),
    // The open design plays on another card than the one connected now.
    elsewhere: Boolean(liveId && designCardId && designCardId !== liveId),
    look, stop, reset, act, clearChosen: () => setChosen(null),
  };
}

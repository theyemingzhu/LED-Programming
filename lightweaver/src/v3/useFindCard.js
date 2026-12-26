// "Find my card" as one place: who is being looked for, every card that
// answers, on the Wi-Fi or on a USB cable, and how the search ended. It opens no window. The state lives in
// Card Home, so it survives the moment a chosen card connects.
import { useCallback, useEffect, useRef, useState } from 'react';
import { findAndConnectCard } from '../lib/cardFind.js';
import { readPersistedCardIdentity } from '../lib/cardIdentity.js';
import { cardForProject, describeFoundCard, lastPieceForCard } from '../lib/cardMemory.js';
import { findCardById, stopQuietCardSearch } from '../lib/cardFindById.js';
import { pickerCardFromStatus, readCardPickerRecords, searchPickerCards } from '../lib/cardPicker.js';
import { isCardLinkConnected } from '../lib/cardLink.js';
import { directReach } from '../lib/cardReach.js';
import { chooseUsbCard, putUsbCardOnWifi, readUsbCards } from '../lib/usbCards.js';
import { useFoundCard } from './useFoundCard.js';

const SLOW_AFTER_MS = 40_000;
const IDLE = { busy: false, usbBusy: false, slow: false, pairing: false, listing: false, ended: false, message: '', pageHost: '', localHandoff: null, cut: false };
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
  const [usbNote, setUsbNote] = useState('');
  const [usbReload, setUsbReload] = useState(false);
  // What is known about the cable: '' not checked, 'reading', or 'silent' when a
  // plugged in card gave no answer. A card that answered is on the list.
  const [cableState, setCableState] = useState('');
  const run = useRef(null);
  // Reading a cable is quick and ends by itself. It outlives a stopped search,
  // so a card on USB is still listed when the person goes another way.
  const cable = useRef(null);
  useEffect(() => () => { run.current?.abort(); cable.current?.abort(); }, []);

  // A card met on the Wi-Fi replaces the same card on the cable, never the
  // other way round: only the Wi-Fi one can be opened.
  const addCard = row => setFound(list => {
    const known = list.find(card => card.id === row.id);
    return known && !known.usb && row.usb ? list : [...list.filter(card => card.id !== row.id), row];
  });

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
  const reset = useCallback(() => { stop(); cable.current?.abort(); setFound([]); setChosen(null); setUsbNote(''); setCableState(''); }, [stop]);

  const showUsbCards = async (rows, signal) => {
    for (const row of rows) addCard(row);
    // One that says it is on a Wi-Fi may be on this one: then it is an
    // ordinary card, found at the address it gave.
    const hosts = rows.filter(row => row.usb.onWifi).map(row => row.usb.hello.wifi.stationIp);
    if (hosts.length) await searchPickerCards({ hosts, signal, onCard: card => { if (!signal.aborted && rows.some(row => row.id === card.id)) addCard({ ...card, incompatible: card.incompatible || !card.exactWrites }); } });
  };
  const lookOnCables = () => {
    cable.current?.abort();
    const controller = new AbortController();
    cable.current = controller;
    const told = value => { if (cable.current === controller && !controller.signal.aborted) setCableState(value); };
    told('');
    let ports = 0;
    void readUsbCards({ signal: controller.signal, onPorts: count => { ports = count; if (count) told('reading'); } })
      .then(rows => { told(ports && !rows.length ? 'silent' : ''); return controller.signal.aborted || showUsbCards(rows, controller.signal); })
      .catch(() => told(''));
  };
  // The browser asks once which USB device this site may use.
  const lookOnUsb = async () => {
    cable.current?.abort();
    const controller = new AbortController();
    cable.current = controller;
    setUsbNote('');
    setUsbReload(false);
    setState(value => ({ ...value, usbBusy: true }));
    const result = await chooseUsbCard({ signal: controller.signal });
    if (cable.current === controller) setState(value => ({ ...value, usbBusy: false }));
    if (controller.signal.aborted) return;
    if (result.ok) { setCableState(''); await showUsbCards([result.card], controller.signal); }
    else { setUsbNote(result.message); setUsbReload(Boolean(result.reload)); setCableState(result.silent ? 'silent' : ''); }
  };
  // The person now works on this card, so the search for others ends.
  const usbStarted = () => {
    run.current?.abort();
    run.current = null;
    setState(value => ({ ...IDLE, usbBusy: value.usbBusy, ended: true, cut: value.busy || value.cut }));
  };
  const joinWifi = async (card, credentials, onJoined) => {
    const result = await putUsbCardOnWifi(card.usb, credentials, { onJoined });
    if (!result.ok) return result;
    const row = pickerCardFromStatus(result.host, result.status);
    if (!row) return { ok: false, message: 'The card is on the Wi-Fi. Press “Look for another card” to list it.' };
    addCard({ ...row, joined: true, incompatible: row.incompatible || !row.exactWrites });
    return { ok: true };
  };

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
      addCard({ ...card, incompatible: card.incompatible || !card.exactWrites });
    };
    if (!others) setFound([]);
    setChosen(null);
    setUsbNote('');
    setState({ ...IDLE, busy: true, pairing: pair, listing: others });
    if (!pair && !cardPage) lookOnCables();
    const onProgress = message => { if (current()) setState(value => ({ ...value, message })); };
    const end = result => {
      if (current()) setState({ ...IDLE, ended: !result.ok, message: result.message || '', pageHost: result.cardPageHost || '', localHandoff: result.localHandoff || null });
      // Connected: the search is over. A card still on a cable is worth keeping.
      if (current() && result.ok) { setFound(list => list.filter(card => card.usb)); onFound(); }
    };
    const row = memory.accountCards.find(card => card.cardId === targetId);
    // A card that is changing Wi-Fi can take minutes, so the search may go on
    // for long. The one next step is shown well before it gives up.
    const slow = setTimeout(() => { if (current()) setState(value => ({ ...value, slow: true })); }, SLOW_AFTER_MS);
    try {
      let result;
      if (others) {
        onProgress('Looking for other cards on your Wi-Fi.');
        const known = new Set([...found.map(card => card.id), liveId]);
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
    // The connected card is the page itself, so it is never one to find.
    ...state, found: liveId ? found.filter(card => card.id !== liveId) : found, chosen, targetId, targetPiece, knowsACard, starter, project,
    pieces: actions.pieces, describe: card => describeFoundCard(card, memory),
    // The open design plays on another card than the one connected now.
    connected: Boolean(liveId),
    elsewhere: Boolean(liveId && designCardId && designCardId !== liveId),
    usbNote, usbReload: usbReload && Boolean(usbNote), cableState: state.usbBusy ? 'reading' : cableState, lookOnUsb, usbStarted, joinWifi,
    look, stop, reset, act, clearChosen: () => setChosen(null),
  };
}

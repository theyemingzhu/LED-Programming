// "Find my card" as one place: who is being looked for, every card that
// answers, on the Wi-Fi or on a USB cable, and how the search ended. It opens no window. The state lives in
// Card Home, so it survives the moment a chosen card connects.
import { useCallback, useEffect, useRef, useState } from 'react';
import { findAndConnectCard } from '../lib/cardFind.js';
import { readPersistedCardIdentity } from '../lib/cardIdentity.js';
import { cardForProject, describeFoundCard, lastPieceForCard } from '../lib/cardMemory.js';
import { findCardById, stopQuietCardSearch } from '../lib/cardFindById.js';
import { NO_ANSWER, NO_OTHER, cardSearchMessage, laterStation, mergeFoundCard, searchRowStatus, wifiScanPending } from '../lib/cardSearchStatus.js';
import { pickerCardFromStatus, readCardPickerRecords, searchPickerCards, wifiJoinPending } from '../lib/cardPicker.js';
import { getCardLinkState, isCardLinkConnected } from '../lib/cardLink.js';
import { cardSwitchPending } from '../lib/cardSwitch.js';
import { captureUsbSelection } from '../lib/usbCardHelloFollowUp.js';
import { isBenchProjectEvidence } from '../lib/benchConfig.js';
import { directReach } from '../lib/cardReach.js';
import { chooseUsbCard, putUsbCardOnWifi, readUsbCards } from '../lib/usbCards.js';
import { useFoundCard } from './useFoundCard.js';

const SLOW_AFTER_MS = 40_000;
const IDLE = { busy: false, slow: false, pairing: false, listing: false, ended: false, message: '', pageHost: '', localHandoff: null, cut: false };
const NETWORK_MESSAGES = {
  denied: 'This browser is not allowed to look on your Wi-Fi. Open this site’s settings, set Local network access to Allow, then look again.',
  blocked: 'This browser cannot look for a card on your Wi-Fi. Use Chrome or Edge on a computer.',
};

export function useFindCard({ cardLink, firstCable, onFound = () => {} }) {
  const actions = useFoundCard();
  const { memory, project, remoteId, starter } = actions;
  const [state, setState] = useState(IDLE);
  const [found, setFound] = useState([]);
  const [chosen, setChosen] = useState(null);
  const [usbNote, setUsbNote] = useState('');
  const [usbReload, setUsbReload] = useState(false);
  // Ending a Wi-Fi search must not release a browser chooser still on screen.
  const [usbPhase, setUsbPhase] = useState('');
  const usbBusy = Boolean(usbPhase);
  const choosing = useRef(false);
  const [usbWorking, setUsbWorking] = useState(false);
  const usbSession = useRef(null);
  const acting = useRef(false);
  const occupied = () => choosing.current || usbSession.current || acting.current;
  // A Wi-Fi row replaces a USB row for the same id. Keep the cable evidence
  // separately, including when the card is already the connected one.
  const [cableAnswers, setCableAnswers] = useState([]);
  const [usbWifiSignal, setUsbWifiSignal] = useState(null);
  const checkingUsbWifi = Boolean(usbWifiSignal && !usbWifiSignal.aborted);
  // 'silent' requires an open port. 'unopened' carries separate recovery advice.
  const [cableState, setCableState] = useState('');
  const run = useRef(null);
  // A stopped scan, failed scan or Wi-Fi drop must not turn Look again
  // into a fresh, disconnected Find that opens previously granted ports.
  const wifiSearchOnly = useRef(false);
  // Reading a cable is quick and ends by itself. It outlives a stopped search,
  // so a card on USB is still listed when the person goes another way.
  const cable = useRef(null);
  useEffect(() => () => { usbSession.current = null; run.current?.abort(); cable.current?.abort(); }, []);

  // `found` is the snapshot taken before this search, `list` includes any
  // fresh answers already received from the other route.
  const addCard = row => setFound(list => mergeFoundCard(list, row, found));

  const paired = readPersistedCardIdentity();
  const pairedId = paired?.id || cardLink?.expectedCard?.id || cardLink?.card?.id || '';
  const liveId = isCardLinkConnected(cardLink) ? cardLink.card?.id || '' : '';
  const { setSearchRows } = actions;
  useEffect(() => {
    if (!setSearchRows || !state.listing || !found.length) return;
    setSearchRows(found.filter(card => card.id !== liveId));
    return () => setSearchRows([]);
  }, [setSearchRows, state.listing, found, liveId]);
  const connection = liveId && JSON.stringify([liveId, cardLink.validatedBootId, cardLink.operationGeneration,
    cardLink.disconnectGeneration, cardLink.expectedCard?.pickerSelectionId]);
  const cableIds = firstCable?.id === liveId ? [liveId] : cableAnswers
    .filter(answer => !answer.connection || answer.connection === connection).map(answer => answer.id);
  const designCardId = starter ? '' : cardForProject(project, { ...memory, remoteId, prefer: liveId || pairedId });
  // A design can be on two cards. A fresh answer from this one outweighs
  // its older association for the switch offer only, never for a save.
  const status = cardLink?.readiness;
  const installedHere = liveId && liveId === cardLink.expectedCard?.id && liveId === status?.cardId
    && (!paired || (paired.id === liveId && paired.pickerSelectionId === cardLink.expectedCard.pickerSelectionId))
    && status.bootId && status.bootId === cardLink.validatedBootId
    && !cardLink.missedPings && !cardLink.requiresStableRevalidation && !cardLink.cardBlank && !cardLink.handoffCorrelation
    && status.ok !== false && status.playbackReady === true && !wifiJoinPending(status.wifi) && !status.wifi?.networkBindingsPending
    && !status.wiringProbation?.active && !status.hasCandidate && !status.provisionalSetup && !isBenchProjectEvidence(status)
    && project?.id && status.projectId === project.id && (!status.piece?.id || status.piece.id === project.id);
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
  const retireCable = useCallback(() => {
    cable.current?.abort();
    cable.current = null;
    // A different card may now be on the same cable. Require a fresh hello.
    firstCable?.retire?.();
    setFound(list => list.filter(card => !card.usb && !card.wifiPending));
    setUsbNote('');
    setUsbReload(false);
    setUsbWifiSignal(null);
    setCableAnswers([]);
    setCableState('');
  }, [firstCable]);
  const reset = useCallback(() => {
    stop();
    wifiSearchOnly.current = false;
    retireCable();
    setFound([]);
    setChosen(null);
  }, [stop, retireCable]);

  const showUsbCards = async (rows, signal) => {
    if (signal.aborted) return;
    // A cable answer from the card already connected is evidence for that
    // connection only. Never park a hidden setup offer behind its tab.
    const answers = new Map();
    const others = [];
    for (const row of rows) {
      const pending = wifiJoinPending(row.usb.hello.wifi);
      const selected = row.id === liveId && !pending;
      answers.set(row.id, { id: row.id, connection: selected ? connection : '', checkedAt: Date.now() });
      if (selected) continue;
      others.push(row);
      addCard(pending ? { ...row, wifiPending: true } : row);
    }
    setCableAnswers([...answers.values()]);
    // One that says it is on a Wi-Fi may be on this one: then it is an
    // ordinary card, found at the address it gave.
    await checkStations(others, signal);
  };
  const checkStations = async (others, signal) => {
    const hosts = others.filter(row => row.usb.onWifi).map(row => row.usb.hello.wifi.stationIp);
    if (!hosts.length) return;
    // This check can outlast the full scan, or run on its own after a cable
    // was chosen. A cancelled lookup must not unlock a newer one.
    setUsbWifiSignal(signal);
    try {
      await searchPickerCards({ hosts, signal, onCard: card => {
        if (!signal.aborted && others.some(row => row.id === card.id)) addCard({ ...card, incompatible: card.incompatible || !card.exactWrites });
      } });
    } catch { /* The cable row still offers Wi-Fi recovery. */ }
    finally { setUsbWifiSignal(active => active === signal ? null : active); }
  };
  const checkStation = card => {
    if (occupied() || state.busy || checkingUsbWifi || !found.includes(card) || card.id === liveId
      || !card.usb?.onWifi || card.wifiPending) return;
    cable.current?.abort();
    cable.current = new AbortController();
    return checkStations([card], cable.current.signal);
  };
  const beginCableCheck = () => {
    retireCable();
    const controller = new AbortController();
    cable.current = controller;
    return controller;
  };
  const lookOnCables = () => {
    const controller = beginCableCheck();
    const current = () => cable.current === controller && !controller.signal.aborted;
    let ports = 0, problem = '';
    void readUsbCards({
      signal: controller.signal,
      onPorts: count => { ports = count; if (count && current()) setCableState('reading'); },
      onProblem: message => { problem = message; },
    }).then(rows => {
      if (!current()) return;
      if (problem) setUsbNote(problem);
      setCableState(rows.length ? '' : problem ? 'unopened' : ports ? 'silent' : '');
      return showUsbCards(rows, controller.signal);
    }).catch(() => { if (current()) setCableState(''); });
  };
  // The browser asks once which USB device this site may use.
  const lookOnUsb = async () => {
    if (occupied()) return;
    choosing.current = true;
    setUsbPhase('choosing');
    const controller = beginCableCheck();
    const result = await chooseUsbCard({
      signal: controller.signal,
      onSelected: () => setUsbPhase('reading'),
      pairedCheck: liveId && !cardSwitchPending() ? {
        link: cardLink, selection: captureUsbSelection(),
        currentLink: () => choosing.current && cable.current === controller && !cardSwitchPending() ? getCardLinkState() : null,
      } : null,
    }).catch(() => ({
      ok: false, message: 'Studio could not finish reading the cable. Try again.',
    }));
    choosing.current = false;
    setUsbPhase('');
    if (controller.signal.aborted) return;
    if (result.ok) await showUsbCards([result.card], controller.signal);
    else if (result.silent) setCableState('silent');
    else {
      if (result.openFailed) setCableState('unopened');
      setUsbNote(result.message);
      setUsbReload(Boolean(result.reload));
    }
  };
  // One row owns the scan, the draft and the entire join, through the last
  // station read. A second press must not interrupt a pending handoff.
  const usbStarted = (card, controller) => {
    if (occupied() || card.wifiPending || controller.signal.aborted || wifiScanPending({ ...state, checkingUsbWifi }, card)) return false;
    run.current?.abort();
    run.current = null;
    cable.current?.abort();
    cable.current = controller;
    usbSession.current = { card, controller, joining: false };
    setUsbWorking(true);
    controller.signal.addEventListener('abort', () => {
      if (usbSession.current?.controller !== controller) return;
      usbSession.current = null;
      if (cable.current === controller) cable.current = null;
      setUsbWorking(false);
    }, { once: true });
    setState(value => ({ ...IDLE, listing: value.listing, ended: true, cut: value.busy || value.cut }));
    return true;
  };
  const usbChanged = (card, message) => {
    // Retire the old cable row and its form. The replacement must be found
    // in its own right before it can be offered any Wi-Fi details.
    setFound(list => list.filter(item => item.usb !== card.usb));
    setCableAnswers(answers => answers.filter(answer => answer.id !== card.id));
    setCableState('changed');
    setUsbNote(message);
  };
  const joinWifi = async (card, credentials, onJoined, signal, onChecking) => {
    const session = usbSession.current;
    if (signal.aborted || !session || session.card !== card || session.controller.signal !== signal || session.joining) {
      return { ok: false, cancelled: true };
    }
    session.joining = true;
    // After a submit, only the join's own verification can settle the row.
    // Back from an unsubmitted draft may still use the latest Wi-Fi reply.
    setCableAnswers(answers => answers.map(answer => answer.id === card.id ? { ...answer, checkedAt: undefined } : answer));
    const knownHosts = [
      ...memory.accountCards.filter(row => row?.cardId === card.id),
      ...readCardPickerRecords().filter(row => row.id === card.id),
    ].map(row => row.address);
    const result = await putUsbCardOnWifi(card.usb, credentials, { onJoined, onChecking, knownHosts, signal })
      .catch(() => ({ ok: false, joined: true, message: 'Studio could not confirm the Wi-Fi connection. Look again to check the card.' }));
    session.joining = false;
    if (signal.aborted || cable.current?.signal !== signal) return { ok: false, cancelled: true };
    if (!result.ok) return result;
    const row = pickerCardFromStatus(result.host, result.status);
    if (!row || row.id !== card.id) return { ok: false, joined: true, message: 'The card is on the Wi-Fi. Press “Look for another card” to list it.' };
    addCard({ ...row, joined: true, incompatible: row.incompatible || !row.exactWrites });
    return { ok: true };
  };

  // Recheck previous addresses, but only display answers from this search.
  const look = async ({ pair = false, cardPage = false, others = false, wifiOnlyId = '' } = {}) => {
    if (occupied() || (run.current && !others)) return;
    run.current?.abort();
    stopQuietCardSearch();
    const controller = new AbortController();
    run.current = controller;
    const { signal } = controller;
    const current = () => run.current === controller && !signal.aborted;
    const listing = others || Boolean(wifiOnlyId);
    const note = card => {
      if (!current() || !card || (wifiOnlyId && card.id !== wifiOnlyId)
        || (!listing && card.id === targetId && card.exactWrites)) return;
      addCard({ ...card, incompatible: card.incompatible || !card.exactWrites });
    };
    setFound([]);
    setChosen(null);
    setUsbNote('');
    setState({ ...IDLE, busy: true, pairing: pair, listing });
    // Opening even a previously granted port can restart a playing card.
    // Find another and its repeat search Wi-Fi only. A worker can still
    // choose a specific cable without interrupting the Wi-Fi search.
    if (listing || liveId) wifiSearchOnly.current = true;
    if (wifiSearchOnly.current) retireCable();
    else if (!pair && !cardPage) lookOnCables();
    else cable.current?.abort();
    const onProgress = message => { if (current()) setState(value => ({ ...value, message })); };
    const end = result => {
      if (current()) setState({ ...IDLE, listing, ended: !result.ok, message: result.message || '', pageHost: result.cardPageHost || '', localHandoff: result.localHandoff || null });
      // Connected: the search is over. A card still on a cable is worth keeping.
      if (current() && result.ok) { setFound(list => list.filter(card => card.usb)); onFound(); }
    };
    const row = memory.accountCards.find(card => card.cardId === targetId);
    // A card that is changing Wi-Fi can take minutes, so the search may go on
    // for long. The one next step is shown well before it gives up.
    const slow = setTimeout(() => { if (current()) setState(value => ({ ...value, slow: true })); }, SLOW_AFTER_MS);
    try {
      let result;
      if (listing) {
        onProgress(wifiOnlyId ? 'Looking for this card on Wi-Fi.' : 'Looking for other cards on your Wi-Fi.');
        const hosts = found.map(card => card.host).filter(Boolean);
        // Only the first connected list can finish at known stations. Once a
        // second row is visible, “Look for another card” searches beyond it.
        const knownPeerIds = liveId && others && !wifiOnlyId && !found.some(card => card.id !== liveId)
          ? (actions.tabs || []).filter(tab => tab.id !== liveId).map(tab => tab.id) : [];
        const search = await searchPickerCards({ hosts, sweep: true, knownPeerIds, runSweepBatch: actions.runSweepBatch,
          accountCards: memory.accountCards, signal, onCard: note });
        const answered = search.cards.some(card => wifiOnlyId ? card.id === wifiOnlyId : card.id !== liveId);
        end({ ok: false, message: answered ? '' : wifiOnlyId ? 'This card did not answer on Wi-Fi. Check its Wi-Fi setup and try again.' : NO_OTHER });
        return;
      }
      if (pair || cardPage) {
        result = await findAndConnectCard({
          link: cardLink || {}, pair, bridgeFirst: cardPage, explicitPage: cardPage, signal, onProgress,
        });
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
    if (occupied() || card.wifiPending || card.changed || card.missed) return;
    acting.current = true;
    run.current?.abort();
    run.current = null;
    cable.current?.abort();
    setChosen({ card, busy: true, message: '', action });
    setState(value => ({ ...value, busy: false, ended: true, message: '' }));
    const result = await actions[action](card, ...args).catch(() => ({ ok: false, message: 'That did not finish. Nothing was changed on the card. Try again.' }));
    acting.current = false;
    if (result.ok) { setChosen(null); setFound([]); setState(IDLE); onFound(); return; }
    setChosen({ card, busy: false, action, args, reason: result.reason || '', message: result.message || '' });
  };

  // A late reply after the scan can retire an obsolete cable offer. Never
  // unmount a worker's form, interrupt an action or confirm a pending join.
  useEffect(() => {
    if (!actions.tabs || usbWorking || usbBusy || chosen || usbSession.current || acting.current || choosing.current) return;
    for (const card of found) {
      if (!card.usb?.onWifi || card.id === liveId) continue;
      const checkedAt = cableAnswers.find(answer => answer.id === card.id)?.checkedAt;
      const poll = actions.tabs.find(tab => tab.id === card.id)?.poll;
      if (!poll || poll.checkedAt < Date.now() - 30_000) continue;
      const station = laterStation({ ...card, checkedAt }, poll);
      if (station) setFound(list => list.map(row => row === card ? station : row));
    }
  }, [actions.tabs, found, cableAnswers, liveId, usbWorking, usbBusy, chosen]);
  const rows = found.filter(card => card.id !== liveId).map(card => {
    const poll = actions.tabs?.find(tab => tab.id === card.id)?.poll;
    return searchRowStatus(card, poll);
  });
  const message = cardSearchMessage(state.message, rows, { usbBusy, cableState, usbNote, cableIds });
  return {
    // The connected card is the page itself, so it is never one to find.
    ...state, message, found: rows, liveId, chosen, targetId, targetPiece, knowsACard, starter, project, checkingUsbWifi,
    pieces: actions.pieces, describe: card => describeFoundCard(card, memory),
    // The open design plays on another card than the one connected now.
    connected: Boolean(liveId),
    elsewhere: Boolean(liveId && designCardId && designCardId !== liveId && !installedHere),
    usbNote, usbReload: usbReload && Boolean(usbNote), cableIds, setupUsbId: firstCable?.setupId, inspectedUsbId: firstCable?.inspectedId,
    usbBusy, usbWorking, cableState: usbPhase || cableState, lookOnUsb, usbStarted, usbChanged, joinWifi,
    look, stop, reset, act, checkStation, clearChosen: () => setChosen(null),
  };
}

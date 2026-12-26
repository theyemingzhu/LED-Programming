// One session with the pieces of a place: find them, send to them, and say what
// happened. Used by the "All together" panel and by the wall view, so both do the
// same thing the same way. It finds the pieces once when it opens, and again only
// when a person presses. It talks to the cards directly over the local network
// (lib/placeSession.js); nothing here runs on a timer, and the website is not
// involved. Contract: docs/artwork-refresh.md, section 2, and docs/place-set.md.
import { useEffect, useMemo, useRef, useState } from 'react';

import { directProbingBlocked, searchPickerCards } from '../../lib/cardPicker.js';
import { keepTime } from '../../lib/pieceDay.js';
import { clockPlan, clockSentence, sendClock } from '../../lib/placeClock.js';
import { RIPPLE_STEP_MS, glowSentence, middlePiece, recallRipple, sendGlow, sendRipple } from '../../lib/placeRipple.js';
import { SEARCHING_SENTENCE, matchFoundCards, rememberBody, searchAccountRows, searchSentence } from '../../lib/placeSearch.js';
import {
  BROWSER_ASK_SENTENCE, PLACE_ASK_TIMEOUT_MS, findPiece, findPlace, localNetworkAnswer, lookChoices, nothingFoundSentence, recallScene, sceneFromPieces, sceneSentence,
  sendSentence, sendToAll, sendToOne,
} from '../../lib/placeSession.js';
import { sharedLook, wallClockPlan, wallSentence } from '../../lib/placeSet.js';

function averageBrightness(pieces) {
  const known = pieces.filter(piece => piece.reachable && piece.brightness !== null);
  if (!known.length) return null;
  return known.reduce((sum, piece) => sum + piece.brightness, 0) / known.length;
}

function blinkSentence(piece, status) {
  if (status === 'changed') return `${piece.name} dipped and came back.`;
  if (status === 'skipped') return `${piece.name} is too dim to blink, so there is nothing to see.`;
  return `${piece.name} did not answer.`;
}

export function usePlaceSession({
  place, artworks, cards = [], connected = null, fetchImpl, scenes = null,
  secure = window.location.protocol === 'https:', permissions = globalThis.navigator?.permissions,
  // Looks for cards on this Wi-Fi. Injectable so a test can stand in for the network.
  search = searchPickerCards, blocked = directProbingBlocked(),
  // Remembers where a piece was found: (artworkId, { hostname?, address? }) => Promise. Best effort.
  onRemember = null,
  wallPlay = null,
}) {
  const sliderRef = useRef(null);
  const [readPieces, setPieces] = useState(null);
  const [finding, setFinding] = useState(true);
  const [sending, setSending] = useState(false);
  const [sentence, setSentence] = useState('');
  const [searching, setSearching] = useState(false);
  // Where a search found each piece while this panel has been open: cardId to hosts.
  const foundRef = useRef({});
  const [spread, setSpread] = useState(null);
  const [allLook, setAllLook] = useState('');
  const [slider, setSlider] = useState(null);
  // How changes arrive. Kept here only; nothing is saved.
  const [arrive, setArrive] = useState('all');
  const [rippleFrom, setRippleFrom] = useState('');
  const generation = useRef(0);
  const live = useRef(true);
  const [sceneItems, setSceneItems] = useState([]);
  const [sceneLoading, setSceneLoading] = useState(Boolean(scenes));
  const [sceneBusy, setSceneBusy] = useState(false);
  const scenesRef = useRef(scenes);
  scenesRef.current = scenes;
  // Always in the order of the place, also when a person has just changed it.
  const pieces = useMemo(() => readPieces && artworks.map(artwork => readPieces.find(piece => piece.artworkId === artwork.id)).filter(Boolean), [readPieces, artworks]);
  const piecesRef = useRef(null);
  piecesRef.current = pieces;
  const options = useMemo(() => ({ cards, connected, ...(fetchImpl ? { fetchImpl } : {}) }), [cards, connected, fetchImpl]);
  const optionsRef = useRef(options);
  optionsRef.current = { ...options, found: foundRef.current };
  // Locked: how the wall plays ('one' | 'same'). Null when the pieces play on their own.
  const wallPlayRef = useRef(wallPlay);
  wallPlayRef.current = wallPlay;
  const onRememberRef = useRef(onRemember);
  onRememberRef.current = onRemember;

  const find = async () => {
    const mine = ++generation.current;
    setFinding(true);
    setSentence('');
    // The browser's own question about the local network can sit on screen for
    // a while, so the wait is longer until the person has answered it.
    const asked = secure ? await localNetworkAnswer(permissions) : 'unknown';
    if (!live.current || mine !== generation.current) return;
    if (asked === 'prompt') setSentence(BROWSER_ASK_SENTENCE);
    const found = await findPlace(artworks, asked === 'prompt'
      ? { timeoutMs: PLACE_ASK_TIMEOUT_MS, ...optionsRef.current }
      : optionsRef.current);
    if (!live.current || mine !== generation.current) return;
    setPieces(found);
    found.forEach(piece => { void keepTime({ piece }); });
    setSlider(averageBrightness(found));
    setFinding(false);
    if (found.some(piece => piece.reachable)) setSentence('');
    else setSentence(nothingFoundSentence({ secure, answer: asked === 'prompt' ? await localNetworkAnswer(permissions) : asked }));
  };

  // One press: look for the cards on this Wi-Fi, keep the ones that are pieces
  // of this place (exact card id), and read each through the normal path, so a
  // card that reports another id is refused as always. Cards that are not
  // pieces of this place are dropped here and never written to or shown.
  const searchWifi = async () => {
    const before = piecesRef.current;
    if (!before || searching || finding || sending) return;
    setSearching(true);
    setSentence(SEARCHING_SENTENCE);
    const missing = artworks.filter(artwork => before.some(piece => piece.artworkId === artwork.id && !piece.reachable));
    let records = [];
    try {
      const answer = await search({
        sweep: true,
        accountCards: searchAccountRows(artworks, cards),
        ...(fetchImpl ? { fetchImpl } : {}),
      });
      records = Array.isArray(answer?.cards) ? answer.cards : [];
    } catch { records = []; }
    if (!live.current) return;
    const { matches } = matchFoundCards(missing, records);
    const read = await Promise.all(matches.map(async match => ({
      match,
      piece: await findPiece(match.artwork, { ...optionsRef.current, found: { [match.artwork.cardId]: match.hosts } }),
    })));
    if (!live.current) return;
    const got = read.filter(entry => entry.piece.reachable);
    const next = (piecesRef.current || before).map(piece => got.find(entry => entry.piece.artworkId === piece.artworkId)?.piece || piece);
    foundRef.current = { ...foundRef.current, ...Object.fromEntries(got.map(entry => [entry.piece.cardId, [entry.piece.host]])) };
    optionsRef.current = { ...optionsRef.current, found: foundRef.current };
    // The library learns where each piece was found, quietly. A failure changes nothing.
    for (const { match, piece } of got) {
      const body = rememberBody(match.record, piece.host);
      if (!onRememberRef.current || !Object.keys(body).length) continue;
      try { Promise.resolve(onRememberRef.current(piece.artworkId, body)).catch(() => {}); } catch { /* best effort */ }
    }
    setPieces(next);
    setSlider(averageBrightness(next));
    setSearching(false);
    setSentence(searchSentence(before, next, {
      secure, answer: secure && !next.some(piece => piece.reachable) ? await localNetworkAnswer(permissions) : 'unknown',
    }));
  };

  // The saved scenes: once when the panel opens, and again after a save or remove.
  const loadScenes = async () => {
    const api = scenesRef.current;
    if (!api) { setSceneLoading(false); return; }
    const result = await api.list(place.id);
    if (!live.current) return;
    if (result.ok) setSceneItems(result.value);
    setSceneLoading(false);
  };

  const stopRef = useRef(null);
  // Once, when the panel opens. Nothing else triggers a read.
  useEffect(() => {
    live.current = true;
    const stop = new AbortController();
    stopRef.current = stop;
    void find();
    void loadScenes();
    // Closing the panel stops a ripple that is still travelling.
    return () => { live.current = false; stop.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const choices = useMemo(() => (pieces ? lookChoices(pieces) : []), [pieces]);
  const reachable = pieces ? pieces.filter(piece => piece.reachable) : [];
  // Off while anything is lit; On only when every piece reached is dark.
  const allOff = reachable.length > 0 && reachable.every(piece => piece.blackout === true);

  // What a piece shows once the card confirmed one write, without reading it again.
  const applied = (piece, action) => {
    if (action.kind === 'look') {
      const wanted = piece.looks.find(look => look.name.trim().toLowerCase() === action.name.trim().toLowerCase());
      return wanted ? { ...piece, currentLookId: wanted.id, blackout: false } : piece;
    }
    if (action.kind === 'look-id') return { ...piece, currentLookId: action.lookId, blackout: false };
    if (action.kind === 'power') return { ...piece, blackout: !action.on };
    if (action.kind === 'brightness') return { ...piece, brightness: piece.ceiling === null ? action.value : Math.min(action.value, piece.ceiling) };
    if (action.kind === 'playlist') return { ...piece, playing: action.verb === 'play' };
    return piece;
  };

  // Shown at once, and read by what is sent next in the same press.
  const show = next => { piecesRef.current = next; setPieces(next); };
  const apply = (sentResults, action) => show(piecesRef.current.map(piece => {
    const result = sentResults.find(item => item.artworkId === piece.artworkId);
    return result?.status === 'changed' ? applied(piece, action) : piece;
  }));

  // The piece a ripple starts from: the one chosen, else the middle one.
  const startId = reachable.some(piece => piece.artworkId === rippleFrom) ? rippleFrom : (middlePiece(pieces || [])?.artworkId || '');
  const startRef = useRef(startId);
  startRef.current = startId;
  const rippling = !wallPlay && arrive === 'ripple' && reachable.length >= 2;
  const ripplingRef = useRef(rippling);
  ripplingRef.current = rippling;

  // Locked, the clock follows how the wall plays, and the sentence says what
  // today's cards really do. A mood can put a different look on each piece:
  // those start together, because there is nothing to pass along the wall.
  const wallInStep = async (now, how) => {
    if (now.filter(piece => piece.reachable).length < 2) return '';
    const play = sharedLook(now) ? how : 'same';
    const { results } = await sendClock(now, wallClockPlan(now, play), optionsRef.current);
    return wallSentence(results.filter(result => result.status !== 'not-found'), play);
  };

  // Cards that can take a shared time are handed one after a look or a mood,
  // because a new look starts each card's own clock again. In a ripple the
  // pieces further out get an earlier time, so the same look arrives later.
  // Today's cards do not have this, and then nothing is sent or said.
  const CLOCK_BASE_MS = 600000;
  const inStep = async () => {
    const now = piecesRef.current || [];
    if (wallPlayRef.current) return wallInStep(now, wallPlayRef.current);
    if (now.filter(piece => piece.reachable && piece.sharedClock).length < 2) return '';
    const ripple = ripplingRef.current;
    const plan = clockPlan(now, ripple
      ? { startArtworkId: startRef.current, stepMs: RIPPLE_STEP_MS, baseMs: CLOCK_BASE_MS }
      : { baseMs: CLOCK_BASE_MS });
    const { results } = await sendClock(now, plan, optionsRef.current);
    const reached = results.filter(result => result.status !== 'not-found');
    return clockSentence(reached, reached.length, { ripple });
  };

  const sendAll = async action => {
    if (sending || searching || !piecesRef.current) return;
    setSending(true);
    setSentence('');
    // Brightness is dragged, and Off should not travel, so both go out at once.
    const { results, spreadMs } = ripplingRef.current && action.kind !== 'brightness' && action.kind !== 'power'
      ? await sendRipple(piecesRef.current, () => action, { startArtworkId: startRef.current, signal: stopRef.current?.signal, ...optionsRef.current })
      : await sendToAll(piecesRef.current, action, optionsRef.current);
    if (!live.current) return;
    apply(results, action);
    const step = action.kind === 'look' ? await inStep() : '';
    if (!live.current) return;
    setSentence([sendSentence(results), step].filter(Boolean).join(' '));
    setSpread(Math.round(spreadMs));
    setSending(false);
  };

  const sendOne = async (piece, lookId) => {
    if (sending) return;
    const action = { kind: 'look-id', lookId };
    setSending(true);
    setSentence('');
    const result = await sendToOne(piece, action, optionsRef.current);
    if (!live.current) return;
    apply([result], action);
    setSentence(result.status === 'changed' ? `Changed on ${piece.name}.` : `${piece.name} did not answer.`);
    setSending(false);
  };

  const recall = async scene => {
    if (sending || searching || !piecesRef.current) return;
    setSending(true);
    setSentence('');
    const results = ripplingRef.current
      ? (await recallRipple(scene.payload, piecesRef.current, { startArtworkId: startRef.current, signal: stopRef.current?.signal, ...optionsRef.current })).results
      : await recallScene(scene.payload, piecesRef.current, optionsRef.current);
    if (!live.current) return;
    const next = piecesRef.current.map(piece => {
      const result = results.find(item => item.artworkId === piece.artworkId);
      return result ? result.actions.reduce(applied, piece) : piece;
    });
    show(next);
    setSlider(averageBrightness(next));
    const step = await inStep();
    if (!live.current) return;
    setSentence([sceneSentence(results, scene.name), step].filter(Boolean).join(' '));
    setSending(false);
  };

  // A piece is read again just before its dip, so what is put back is what it has now.
  const readAgain = piece => {
    const artwork = artworks.find(item => item.id === piece.artworkId);
    return artwork ? findPiece(artwork, { ...optionsRef.current, found: { ...foundRef.current, [piece.cardId]: [piece.host] } }) : null;
  };

  // A glow: each piece dips and comes back to the brightness it had.
  const glow = async () => {
    if (sending || searching || !piecesRef.current) return;
    setSending(true);
    setSentence('');
    const { results } = await sendGlow(piecesRef.current, { startArtworkId: startRef.current, signal: stopRef.current?.signal, refresh: readAgain, ...optionsRef.current });
    if (!live.current) return;
    setSentence(glowSentence(results));
    setSending(false);
  };

  // Another way for the wall to play, for the look it plays now.
  const playAs = async play => {
    wallPlayRef.current = play;
    if (sending || searching || !(piecesRef.current || []).some(piece => piece.reachable)) return;
    setSending(true);
    setSentence('');
    const step = await inStep();
    if (!live.current) return;
    setSentence(step);
    setSending(false);
  };

  // One piece dips and comes back, so a person can see which one it is.
  const blink = async piece => {
    if (sending || searching || !piece?.reachable) return;
    setSending(true);
    setSentence('');
    if (piece.blackout) { setSentence(`${piece.name} has its lights off, so there is nothing to see.`); setSending(false); return; }
    const { results } = await sendGlow([piece], { startArtworkId: piece.artworkId, signal: stopRef.current?.signal, refresh: readAgain, ...optionsRef.current });
    if (!live.current) return;
    setSentence(blinkSentence(piece, results[0]?.status));
    setSending(false);
  };

  const saveScene = async (name, existing) => {
    const api = scenesRef.current;
    if (!api || sceneBusy) return false;
    setSceneBusy(true);
    setSentence('');
    const payload = sceneFromPieces(piecesRef.current || []);
    const result = existing
      ? await api.update(place.id, existing.id, { payload })
      : await api.create(place.id, { name, payload });
    if (!live.current) return false;
    setSceneBusy(false);
    if (!result.ok) { setSentence(result.error?.message || 'The mood was not saved.'); return false; }
    setSentence(`${name} is saved.`);
    await loadScenes();
    return true;
  };

  const removeScene = async scene => {
    const api = scenesRef.current;
    if (!api || sceneBusy) return;
    setSceneBusy(true);
    const result = await api.remove(place.id, scene.id);
    if (!live.current) return;
    setSceneBusy(false);
    setSentence(result.ok ? `${scene.name} is removed.` : (result.error?.message || 'The mood was not removed.'));
    if (result.ok) await loadScenes();
  };

  // The slider applies on release: the browser's own change event, not input.
  const sendAllRef = useRef(sendAll);
  sendAllRef.current = sendAll;
  useEffect(() => {
    const element = sliderRef.current;
    if (!element) return undefined;
    const onChange = () => { void sendAllRef.current({ kind: 'brightness', value: Number(element.value) / 100 }); };
    element.addEventListener('change', onChange);
    return () => element.removeEventListener('change', onChange);
  }, [pieces === null, reachable.length > 0]);

  const nobody = pieces && !reachable.length;
  const missing = pieces?.filter(piece => !piece.reachable) || [];
  const canSearch = missing.length > 0 && !finding && !sending && !searching && !blocked;

  return {
    pieces, reachable, nobody, missing, choices, allOff, blocked,
    finding, sending, searching, sentence, spread,
    find, searchWifi, canSearch,
    sendAll, sendOne, playAs, blink, glow,
    allLook, setAllLook, slider, setSlider, sliderRef,
    arrive, setArrive, rippling, startId, setRippleFrom,
    sceneItems, sceneLoading, sceneBusy, recall, saveScene, removeScene,
  };
}

// One session with the pieces of a place: find them, send to them, and say what
// happened. Used by the "All together" panel and by the wall view, so both do the
// same thing the same way. It finds the pieces once when it opens, and again only
// when a person presses. It talks to the cards directly over the local network
// (lib/placeSession.js); nothing here runs on a timer, and the website is not
// involved. Contract: docs/artwork-refresh.md, section 2, and docs/place-set.md.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { directProbingBlocked, searchPickerCards } from '../../lib/cardPicker.js';
import { keepTime } from '../../lib/pieceDay.js';
import { clockPlan, clockSentence, sendClock } from '../../lib/placeClock.js';
import { RIPPLE_STEP_MS, glowSentence, middlePiece, recallRipple, sendGlow, sendRipple } from '../../lib/placeRipple.js';
import { SEARCHING_SENTENCE, matchFoundCards, rememberBody, searchAccountRows, searchSentence } from '../../lib/placeSearch.js';
import {
  BROWSER_ASK_SENTENCE, PLACE_ASK_TIMEOUT_MS, findPiece, findPlace, leavesWall, localNetworkAnswer, lookChoices, nothingFoundSentence, recallScene, sceneFromPieces, sceneSentence,
  sendSentence, sendToAll, sendToOne,
} from '../../lib/placeSession.js';
import { ALL_PIECES, pictureProblems, pieceOutline, sameWallPlace, sharedLook, wallClockPlan, wallPlaces, wallSentence } from '../../lib/placeSet.js';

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
  // How the pieces play together, 'one' | 'same' (lib/placeSet.js), and who a
  // press is for: 'all' or one piece's artwork id.
  wallPlay = 'one', target = ALL_PIECES,
  // The ids of the pieces that play together. Null means all of them. The others
  // are found and can be told something one by one, and are not part of "all".
  linked = null,
  // Reads the project a piece plays: (artwork) => Promise of a project or null. Asked
  // only when a press is about to put the pieces on one picture.
  readProject = null,
}) {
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
  const artworksRef = useRef(artworks);
  artworksRef.current = artworks;
  const linkedRef = useRef(linked);
  linkedRef.current = linked;
  // The pieces that play together, out of any list of pieces.
  const together = list => (list || []).filter(piece => !linkedRef.current || linkedRef.current.includes(piece.artworkId));
  const piecesRef = useRef(null);
  piecesRef.current = pieces;
  const options = useMemo(() => ({ cards, connected, ...(fetchImpl ? { fetchImpl } : {}) }), [cards, connected, fetchImpl]);
  const optionsRef = useRef(options);
  optionsRef.current = { ...options, found: foundRef.current };
  const wallPlayRef = useRef(wallPlay);
  wallPlayRef.current = wallPlay;
  const targetRef = useRef(target);
  targetRef.current = target;
  // What the slider shows: the chosen piece's brightness, or the middle of all.
  const levelOf = list => averageBrightness(targetRef.current === ALL_PIECES ? together(list) : list.filter(piece => piece.artworkId === targetRef.current));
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
    setSlider(levelOf(found));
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
    setSlider(levelOf(next));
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

  const linkedKey = linked ? linked.join('|') : '';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const choices = useMemo(() => (pieces ? lookChoices(together(pieces)) : []), [pieces, linkedKey]);
  // The pieces that play together and answered.
  const reachable = together(pieces).filter(piece => piece.reachable);
  // Off while anything is lit; On only when every piece reached is dark.
  const allOff = reachable.length > 0 && reachable.every(piece => piece.blackout === true);

  // What a piece shows once the card confirmed one write, without reading it again.
  // `alone`: it was told by itself, which takes it off the wall (placeSession.js).
  const applied = (piece, action, alone = false) => {
    if (alone && leavesWall(piece, action)) return applied({ ...piece, wall: null }, action);
    if (action.kind === 'wall') return { ...piece, wall: action.wall };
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
  const apply = (sentResults, action, alone = false) => show(piecesRef.current.map(piece => {
    const result = sentResults.find(item => item.artworkId === piece.artworkId);
    return result?.status === 'changed' ? applied(piece, action, alone) : piece;
  }));

  // The piece a ripple starts from: the one chosen, else the middle one.
  const startId = reachable.some(piece => piece.artworkId === rippleFrom) ? rippleFrom : (middlePiece(together(pieces))?.artworkId || '');
  const startRef = useRef(startId);
  startRef.current = startId;
  const rippling = target === ALL_PIECES && arrive === 'ripple' && reachable.length >= 2;
  const ripplingRef = useRef(rippling);
  ripplingRef.current = rippling;

  const tellWall = async (piece, wall) => {
    const result = await sendToOne(piece, { kind: 'wall', wall }, optionsRef.current);
    apply([result], { kind: 'wall', wall });
    return result;
  };
  // The pieces play by themselves again. Only a piece that is on a wall is told.
  const leaveWall = list => Promise.all(list.filter(piece => piece.reachable && piece.wall).map(piece => tellWall(piece, null)));

  // Each piece's own drawing, read once for each version of it.
  const outlinesRef = useRef(new Map());
  const readOutline = artwork => {
    const key = `${artwork.id}:${artwork.publishedRevision}`;
    if (!outlinesRef.current.has(key)) {
      outlinesRef.current.set(key, Promise.resolve(readProject?.(artwork)).then(pieceOutline).then(outline => {
        if (!outline) outlinesRef.current.delete(key);
        return outline;
      }, () => { outlinesRef.current.delete(key); return null; }));
    }
    return outlinesRef.current.get(key);
  };
  const placesOf = async now => wallPlaces(await Promise.all(now.map(async piece => {
    const artwork = artworksRef.current.find(item => item.id === piece.artworkId);
    return { id: piece.artworkId, ...(artwork ? await readOutline(artwork) : null) };
  })));

  // Tells each piece where it hangs, when every piece that was found can show its
  // part of one picture. When one cannot, none of them keeps a part.
  //   { picture, problems } for wallSentence
  const takeWall = async now => {
    const found = now.filter(piece => piece.reachable);
    const ready = found.every(piece => piece.wallPicture && piece.sharedClock && piece.placesReady);
    const places = ready ? await placesOf(now) : null;
    const problems = pictureProblems(now, places).filter(problem => ready || problem.why !== 'drawing');
    if (problems.length) {
      await leaveWall(now);
      return { picture: false, problems };
    }
    const results = await Promise.all(found
      .filter(piece => !sameWallPlace(piece.wall, places.get(piece.artworkId)))
      .map(piece => tellWall(piece, places.get(piece.artworkId))));
    const refused = results.filter(result => result.status !== 'changed');
    if (!refused.length) return { picture: true, problems: [] };
    await leaveWall(together(piecesRef.current));
    // A card that answers no holds another version of the piece than the one that was read.
    return { picture: false, problems: refused.filter(result => result.reason === 'http').map(result => ({ name: result.name, why: 'places' })) };
  };

  // The clock follows how the wall plays, and the sentence says what the cards
  // really do. A mood can put a different look on each piece: those start
  // together, because there is nothing to pass along the wall.
  const wallInStep = async now => {
    const several = now.filter(piece => piece.reachable).length >= 2;
    const play = sharedLook(now) ? wallPlayRef.current : 'same';
    const wall = several && play === 'one' ? await takeWall(now) : null;
    if (!wall) await leaveWall(now);
    if (!several) return '';
    // One picture needs one time on every piece; passing a look along needs a step between them.
    const { results } = await sendClock(now, wallClockPlan(now, wall?.picture ? 'same' : play), optionsRef.current);
    return wallSentence(results.filter(result => result.status !== 'not-found'), play, wall || {});
  };

  // Cards that can take a shared time are handed one after a look or a mood,
  // because a new look starts each card's own clock again. In a ripple the
  // pieces further out get an earlier time, so the same look arrives later.
  // A card older than 1.5.0 does not have this, and then nothing is sent or said.
  // `wall`: a press on the wall's own looks, which play the way the wall is set
  // to, unless a ripple is on.
  const CLOCK_BASE_MS = 600000;
  const inStep = async ({ wall = false } = {}) => {
    const now = together(piecesRef.current);
    const ripple = ripplingRef.current;
    if (wall && !ripple) return wallInStep(now);
    await leaveWall(now);
    if (now.filter(piece => piece.reachable && piece.sharedClock).length < 2) return '';
    const plan = clockPlan(now, ripple
      ? { startArtworkId: startRef.current, stepMs: RIPPLE_STEP_MS, baseMs: CLOCK_BASE_MS }
      : { baseMs: CLOCK_BASE_MS });
    const { results } = await sendClock(now, plan, optionsRef.current);
    const reached = results.filter(result => result.status !== 'not-found');
    return clockSentence(reached, reached.length, { ripple });
  };

  const sendAll = async (action, { wall = false } = {}) => {
    if (sending || searching || !piecesRef.current) return;
    setSending(true);
    setSentence('');
    // Brightness is dragged, and Off should not travel, so both go out at once.
    const travels = ripplingRef.current && action.kind !== 'brightness' && action.kind !== 'power';
    const { results, spreadMs } = travels
      ? await sendRipple(together(piecesRef.current), () => action, { startArtworkId: startRef.current, signal: stopRef.current?.signal, ...optionsRef.current })
      : await sendToAll(together(piecesRef.current), action, optionsRef.current);
    if (!live.current) return;
    apply(results, action, travels);
    const step = action.kind === 'look' ? await inStep({ wall }) : '';
    if (!live.current) return;
    setSentence([sendSentence(results), step].filter(Boolean).join(' '));
    setSpread(Math.round(spreadMs));
    setSending(false);
  };

  // One piece alone. The others are not told anything.
  const sendOne = async (piece, action) => {
    if (sending || searching || !piece) return;
    setSending(true);
    setSentence('');
    const result = await sendToOne(piece, action, optionsRef.current);
    if (!live.current) return;
    apply([result], action, true);
    setSentence(result.status === 'changed' ? `Changed on ${piece.name}.` : `${piece.name} did not answer.`);
    setSending(false);
  };

  const recall = async scene => {
    if (sending || searching || !piecesRef.current) return;
    setSending(true);
    setSentence('');
    const travels = ripplingRef.current;
    const results = travels
      ? (await recallRipple(scene.payload, together(piecesRef.current), { startArtworkId: startRef.current, signal: stopRef.current?.signal, ...optionsRef.current })).results
      : await recallScene(scene.payload, together(piecesRef.current), { ...optionsRef.current, keepWall: true });
    if (!live.current) return;
    const next = piecesRef.current.map(piece => {
      const result = results.find(item => item.artworkId === piece.artworkId);
      return result ? result.actions.reduce((now, action) => applied(now, action, travels), piece) : piece;
    });
    show(next);
    setSlider(levelOf(next));
    // A mood says nothing about the time when the cards cannot take one.
    const timed = together(piecesRef.current).filter(piece => piece.reachable && piece.sharedClock).length >= 2;
    const step = await inStep({ wall: timed });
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
    const { results } = await sendGlow(together(piecesRef.current), { startArtworkId: startRef.current, signal: stopRef.current?.signal, refresh: readAgain, ...optionsRef.current });
    if (!live.current) return;
    setSentence(glowSentence(results));
    setSending(false);
  };

  // Another way for the wall to play, for the look it plays now.
  const playAs = async play => {
    wallPlayRef.current = play;
    if (sending || searching || !together(piecesRef.current).some(piece => piece.reachable)) return;
    setSending(true);
    setSentence('');
    const step = await inStep({ wall: true });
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
    const payload = sceneFromPieces(together(piecesRef.current));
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

  // A press for whoever is chosen: every piece, or the one.
  const chosen = target === ALL_PIECES ? null : pieces?.find(piece => piece.artworkId === target) || null;
  const send = action => (target === ALL_PIECES ? sendAll(action, { wall: true }) : sendOne(chosen, action));

  // Choosing sends nothing. The slider then shows the chosen piece, and what was
  // said about the last press is gone.
  const choice = `${target}:${linkedKey}`;
  const choseRef = useRef(choice);
  useEffect(() => {
    if (choseRef.current === choice) return;
    choseRef.current = choice;
    const now = piecesRef.current || [];
    setSlider(levelOf(now));
    if (now.some(piece => piece.reachable)) setSentence('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choice]);

  // Pieces were linked, unlinked or put in another order. A piece that no longer
  // plays with the others comes off the wall, and the rest are fitted again.
  // Nothing is sent when no piece is on a wall.
  const hanging = `${linkedKey}:${artworks.map(artwork => artwork.id).join('|')}`;
  const hungRef = useRef(hanging);
  useEffect(() => {
    if (hungRef.current === hanging) return;
    hungRef.current = hanging;
    const held = (piecesRef.current || []).filter(piece => piece.reachable && piece.wall);
    if (!held.length) return;
    void (async () => {
      const mine = together(held);
      await leaveWall(held.filter(piece => !mine.includes(piece)));
      if (!mine.length || !live.current) return;
      const said = await wallInStep(together(piecesRef.current));
      if (live.current && said) setSentence(said);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hanging]);

  // The slider applies on release: the browser's own change event, not input.
  // A callback ref, because the slider comes and goes with the chosen piece.
  const sendRef = useRef(send);
  sendRef.current = send;
  const stopSlider = useRef(null);
  const sliderRef = useCallback(element => {
    const onChange = event => { void sendRef.current({ kind: 'brightness', value: Number(event.target.value) / 100 }); };
    stopSlider.current?.();
    stopSlider.current = null;
    if (!element) return;
    element.addEventListener('change', onChange);
    stopSlider.current = () => element.removeEventListener('change', onChange);
  }, []);

  const nobody = pieces && !pieces.some(piece => piece.reachable);
  const missing = pieces?.filter(piece => !piece.reachable) || [];
  const canSearch = missing.length > 0 && !finding && !sending && !searching && !blocked;

  // Nothing more to say about the last press. That no piece was found stays said.
  const hush = () => { if (pieces?.some(piece => piece.reachable)) setSentence(''); };

  return {
    hush,
    pieces, reachable, nobody, missing, choices, allOff, blocked,
    finding, sending, searching, sentence, spread,
    find, searchWifi, canSearch,
    chosen, send, sendAll, sendOne, playAs, blink, glow,
    allLook, setAllLook, slider, setSlider, sliderRef,
    arrive, setArrive, rippling, startId, setRippleFrom,
    sceneItems, sceneLoading, sceneBusy, recall, saveScene, removeScene,
  };
}

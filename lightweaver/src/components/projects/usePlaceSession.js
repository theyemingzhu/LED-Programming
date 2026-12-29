// One session with the pieces of a place: find them, send to them, and say what
// happened. Used by the "All together" panel and by the wall view, so both do the
// same thing the same way. It finds the pieces once when it opens, and again only
// when a person presses. It talks to the cards directly over the local network
// (lib/placeSession.js); nothing here runs on a timer, and the website is not
// involved. Contract: docs/artwork-refresh.md, section 2, and docs/place-set.md.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { directProbingBlocked, searchPickerCards } from '../../lib/cardPicker.js';
import { controllerLink, controllerListVersion, controllerRows, noteSeenCard, releaseCardControl, subscribeCardControllers } from '../../lib/cardController.js';
import { placeMemberAvailable } from '../../lib/placeController.js';
import { preparePlaceLook } from '../../lib/placeLook.js';
import { finishCardAction, noteCardAction } from '../../lib/cardActionTrail.js';
import { actionTarget, beginGroupLook, finishGroupLook } from '../../lib/editorTrail.js';
import { withInstalledLook } from '../../lib/installedLook.js';
import { clockPlan, clockSentence, sendClock } from '../../lib/placeClock.js';
import { RIPPLE_STEP_MS, glowSentence, middlePiece, recallRipple, sendGlow, sendRipple } from '../../lib/placeRipple.js';
import { SEARCHING_SENTENCE, matchFoundCards, rememberBody, searchAccountRows, searchSentence } from '../../lib/placeSearch.js';
import {
  BROWSER_ASK_SENTENCE, PLACE_ASK_TIMEOUT_MS, findPiece, findPlace, leavesWall, localNetworkAnswer, lookChoices, nothingFoundSentence, recallScene, sceneFromPieces, sceneSentence,
  controlBody, controlFailureSentence, currentPlacePieces, placeFeedback, placeMembershipKey, reservePlace, sceneActions, sceneMembers, sendSentence, sendToAll, sendToOne,
} from '../../lib/placeSession.js';
import { ALL_PIECES, pictureProblems, pieceOutline, sameWallPlace, sharedLook, wallClockPlan, wallPlaces, wallSentence } from '../../lib/placeSet.js';

function pendingJoinMessage(pieces) {
  const pending = pieces.filter(piece => piece.reason === 'wifi-pending');
  return pending.length ? `${pending.map(controlFailureSentence).join(' ')} Check again when the connection is ready.` : '';
}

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
  const acceptedRef = useRef(null);
  // A reply belongs to the selection that sent it, even if the user goes
  // Tree → Mandala → Tree while the first card is still answering.
  const linkedKey = linked ? linked.join('|') : '';
  const key = placeMembershipKey(artworks);
  const members = useMemo(() => ({ key }), [key]);
  const choice = useMemo(() => ({ target, linkedKey, members }), [target, linkedKey, members]);
  const [outcome, setOutcome] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const setSentence = (text, spread = null, required = false, controls) => setFeedback({ choice, text, spread, required, controls });
  // Stay in sync with the controller rows even when their disclosure is closed.
  useSyncExternalStore(subscribeCardControllers, controllerListVersion, controllerListVersion);
  const { report, sentence, spread } = placeFeedback(choice, feedback, outcome);
  const [searching, setSearching] = useState(false);
  // Where a search found each piece while this panel has been open: cardId to hosts.
  const foundRef = useRef({});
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
  const pieces = useMemo(() => readPieces && currentPlacePieces(artworks, readPieces), [readPieces, artworks]);
  const artworksRef = useRef(artworks);
  artworksRef.current = artworks;
  const linkedRef = useRef(linked);
  linkedRef.current = linked;
  // The pieces that play together, out of any list of pieces.
  const together = list => (list || []).filter(piece => !linkedRef.current || linkedRef.current.includes(piece.artworkId));
  const piecesRef = useRef(null);
  piecesRef.current = pieces;
  const options = useMemo(() => ({ cards, connected, guardControllers: true, prepareLook: preparePlaceLook, withLook: withInstalledLook, ...(fetchImpl ? { fetchImpl } : {}) }), [cards, connected, fetchImpl]);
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
    setOutcome(null);
    setFinding(true);
    setSentence('');
    setAllLook('');
    // The browser's own question about the local network can sit on screen for
    // a while, so the wait is longer until the person has answered it.
    const asked = secure ? await localNetworkAnswer(permissions) : 'unknown';
    if (!live.current || mine !== generation.current) return;
    if (asked === 'prompt') setSentence(BROWSER_ASK_SENTENCE);
    const found = await findPlace(artworks, asked === 'prompt'
      ? { timeoutMs: PLACE_ASK_TIMEOUT_MS, ...optionsRef.current }
      : optionsRef.current);
    if (!live.current || mine !== generation.current) return;
    found.forEach(noteSeenCard);
    setPieces(found);
    setSlider(levelOf(found));
    setFinding(false);
    const pending = pendingJoinMessage(found);
    if (pending || found.some(piece => piece.reachable)) setSentence(pending);
    else {
      const answer = asked === 'prompt' ? await localNetworkAnswer(permissions) : asked;
      if (live.current && mine === generation.current) setSentence(nothingFoundSentence({ secure, answer }));
    }
  };

  // One press: look for the cards on this Wi-Fi, keep the ones that are pieces
  // of this place (exact card id), and read each through the normal path, so a
  // card that reports another id is refused as always. Cards that are not
  // pieces of this place are dropped here and never written to or shown.
  const searchWifi = async () => {
    const before = piecesRef.current;
    if (!before || searching || finding || sending) return;
    const mine = ++generation.current;
    setOutcome(null);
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
    if (!live.current || mine !== generation.current) return;
    const { matches } = matchFoundCards(missing, records);
    const read = await Promise.all(matches.map(async match => ({
      match,
      piece: await findPiece(match.artwork, { ...optionsRef.current, found: { [match.artwork.cardId]: match.hosts } }),
    })));
    if (!live.current || mine !== generation.current) return;
    const got = read.filter(entry => entry.piece.reachable);
    for (const { piece } of read) noteSeenCard(piece);
    const next = (piecesRef.current || before).map(piece => read.find(entry => entry.piece.artworkId === piece.artworkId)?.piece || piece);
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
    const message = pendingJoinMessage(next) || searchSentence(before, next, {
      secure, answer: secure && !next.some(piece => piece.reachable) ? await localNetworkAnswer(permissions) : 'unknown',
    });
    if (live.current && mine === generation.current) setSentence(message);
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
  const assignment = useRef(null);
  useLayoutEffect(() => {
    const scope = new AbortController();
    assignment.current = scope.signal;
    return () => scope.abort();
  }, [members]);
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
      return wanted ? applied(piece, { kind: 'look-id', lookId: wanted.id }) : piece;
    }
    if (action.kind === 'look-id') return { ...piece, currentLookId: action.lookId, blackout: false, playing: false, stream: '', lookConflict: false };
    if (action.kind === 'power') return { ...piece, blackout: !action.on };
    if (action.kind === 'brightness') return { ...piece, brightness: piece.ceiling === null ? action.value : Math.min(action.value, piece.ceiling) };
    if (action.kind === 'playlist') return { ...piece, playing: action.verb === 'play' };
    return piece;
  };

  // Shown at once, and read by what is sent next in the same press.
  const show = next => { piecesRef.current = next; setPieces(next); };
  // After a failed write the old discovery no longer proves what is there.
  // Only an explicit fresh read can return that card to the controls. A card that
  // answered and would not take a place on the wall is still the card that was read.
  // `alone`: each piece was told by itself, which takes it off the wall.
  const apply = (results, action, alone = false) => {
    const next = piecesRef.current.map(piece => {
      const result = results.find(item => item.artworkId === piece.artworkId);
      if (result?.status === 'failed') {
        if (result.reportedLookId) return applied(piece, { kind: 'look-id', lookId: result.reportedLookId }, alone);
        if (result.reason === 'wall-refused' || result.reason?.startsWith('controller-')) return piece;
        return { ...piece, reachable: false, reason: result.reason };
      }
      if (result?.actions) return result.actions.reduce((now, done) => applied(now, done, alone), piece);
      return action && result?.status === 'changed' ? applied(piece, action, alone) : piece;
    });
    show(next);
    if (!action || choice !== choseRef.current || results.some(result => result.status === 'failed')) setSlider(levelOf(next));
  };
  const checkFailures = results => { if (results.some(result => result.status === 'failed')) apply(results); };

  // The piece a ripple starts from: the one chosen, else the middle one.
  const startId = reachable.some(piece => piece.artworkId === rippleFrom) ? rippleFrom : (middlePiece(together(pieces))?.artworkId || '');
  const startRef = useRef(startId);
  startRef.current = startId;
  const rippling = target === ALL_PIECES && arrive === 'ripple' && reachable.length >= 2;
  const ripplingRef = useRef(rippling);
  ripplingRef.current = rippling;

  const tellWall = async (piece, wall, permissions) => {
    const result = await sendToOne(piece, { kind: 'wall', wall }, permissions);
    if (live.current && permissions.current?.() !== false) apply([result], { kind: 'wall', wall });
    return result;
  };
  // The pieces play by themselves again. Only a piece that is on a wall is told.
  const leaveWall = (list, permissions) => Promise.all(list.filter(piece => piece.reachable && piece.wall).map(piece => tellWall(piece, null, permissions)));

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
  const takeWall = async (now, permissions) => {
    const found = now.filter(piece => piece.reachable);
    const ready = found.every(piece => piece.wallPicture && piece.sharedClock && piece.placesReady);
    const places = ready ? await placesOf(now) : null;
    const problems = pictureProblems(now, places).filter(problem => ready || problem.why !== 'drawing');
    if (problems.length) {
      await leaveWall(now, permissions);
      return { picture: false, problems };
    }
    const results = await Promise.all(found
      .filter(piece => !sameWallPlace(piece.wall, places.get(piece.artworkId)))
      .map(piece => tellWall(piece, places.get(piece.artworkId), permissions)));
    const refused = results.filter(result => result.status !== 'changed');
    if (!refused.length) return { picture: true, problems: [] };
    await leaveWall(piecesRef.current.filter(piece => found.some(item => item.artworkId === piece.artworkId)), permissions);
    // A card that answers no holds another version of the piece than the one that was read.
    return { picture: false, problems: refused.filter(result => result.reason === 'wall-refused').map(result => ({ name: result.name, why: 'places' })) };
  };

  // The clock follows how the wall plays, and the sentence says what the cards
  // really do. A mood can put a different look on each piece: those start
  // together, because there is nothing to pass along the wall.
  const wallInStep = async (now, permissions = optionsRef.current) => {
    const several = now.filter(piece => piece.reachable).length >= 2;
    const play = sharedLook(now) ? wallPlayRef.current : 'same';
    const wall = several && play === 'one' ? await takeWall(now, permissions) : null;
    if (!wall) await leaveWall(now, permissions);
    if (!several || permissions.current?.() === false) return '';
    // One picture needs one time on every piece; passing a look along needs a step between them.
    const { results } = await sendClock(now, wallClockPlan(now, wall?.picture ? 'same' : play), permissions);
    if (live.current && permissions.current?.() !== false) checkFailures(results);
    return wallSentence(results.filter(result => result.status !== 'not-found'), play, wall || {});
  };

  // Cards that can take a shared time are handed one after a look or a mood,
  // because a new look starts each card's own clock again. In a ripple the
  // pieces further out get an earlier time, so the same look arrives later.
  // A card older than 1.5.0 does not have this, and then nothing is sent or said.
  // `wall`: a press on the wall's own looks, which play the way the wall is set
  // to, unless a ripple is on.
  const CLOCK_BASE_MS = 600000;
  const inStep = async ({ wall = false, changed = null, permissions = optionsRef.current } = {}) => {
    const now = together(piecesRef.current).map(piece => (
      !changed || changed.some(result => result.artworkId === piece.artworkId && result.status === 'changed')
        ? piece : { ...piece, reachable: false }
    ));
    const ripple = ripplingRef.current;
    if (wall && !ripple) return wallInStep(now, permissions);
    await leaveWall(now, permissions);
    if (now.filter(piece => piece.reachable && piece.sharedClock).length < 2) return '';
    const plan = clockPlan(now, ripple
      ? { startArtworkId: startRef.current, stepMs: RIPPLE_STEP_MS, baseMs: CLOCK_BASE_MS }
      : { baseMs: CLOCK_BASE_MS });
    const { results } = await sendClock(now, plan, permissions);
    if (live.current && permissions.current?.() !== false) checkFailures(results);
    const reached = results.filter(result => result.status !== 'not-found');
    return clockSentence(reached, reached.length, { ripple });
  };

  const round = () => {
    const mine = generation.current;
    return { ...optionsRef.current, signal: stopRef.current?.signal, assignment: assignment.current,
      current: () => live.current && choice === choseRef.current && mine === generation.current };
  };
  // Rejoin is a new request for one released card. Never retry a look or
  // apply an earlier subset decision when the available pieces change.
  const onControl = async (piece, row) => {
    if (sending || finding || searching || row.busy || !piece.reachable || row.id !== piece.cardId
      || !piecesRef.current?.includes(piece) || (!row.owned && !row.rejoin)) return;
    const permissions = round();
    if (!permissions.current()) return;
    setSending(true);
    setAllLook('');
    setOutcome(null);
    setSentence(row.owned ? `Releasing ${piece.name}…` : `Checking ${piece.name}…`);
    try {
      let failure;
      if (row.owned) {
        const result = await releaseCardControl(controllerLink(row.id), { generation: row.generation });
        if (!result.ok) failure = result;
      } else if (piecesRef.current.some(other => other !== piece && other.cardId === row.id)) {
        failure = { reason: 'duplicate-card' };
      } else {
        const result = await reservePlace([piece], { ...permissions, rejoin: row.rejoin });
        if (result.stopped) failure = result.failures.get(piece.artworkId) || { reason: 'controller-changed' };
      }
      if (!permissions.current()) return;
      if (failure) {
        checkFailures([{ ...failure, status: 'failed', artworkId: piece.artworkId }]);
        setSentence(failure.message || controlFailureSentence({ ...failure, name: piece.name }));
        return;
      }
      const others = report?.blocked?.filter(item => item.artworkId !== piece.artworkId && item.status !== 'ready');
      const message = row.owned ? `Released ${piece.name}.` : `You control ${piece.name}. Choose a look to play.`;
      setSentence(others?.length ? `${message} ${sendSentence(others)}` : message);
    } finally {
      if (live.current) setSending(false);
    }
  };
  const prepare = async (list, ready, retry, subset, actionId) => {
    const permissions = round();
    const reservation = await reservePlace(list, {
      ...permissions, ready, excluded: subset,
    });
    if (!permissions.current()) {
      if (actionId) finishCardAction(actionId, 'cancelled', { code: 'superseded' });
      if (live.current) setSending(false);
      return null;
    }
    if (reservation.stopped) {
      if (actionId) {
        for (const piece of list) {
          if (reservation.failures.has(piece.artworkId)) noteCardAction(actionId, 'checking', { ...actionTarget(piece), code: 'not-ready' });
        }
        finishCardAction(actionId, 'blocked', { code: 'not-ready' });
      }
      const results = list.map(({ name, artworkId }) => ({ name, artworkId,
        ...(reservation.failures.get(artworkId) || { status: 'ready' }) }));
      checkFailures(results);
      setOutcome({ choice, controls: reservation.controls, blocked: results, summary: { discovered: reservation.discovered,
        available: reservation.available, accepted: 0, verified: 0 },
        retry: reservation.available && retry ? () => permissions.current() && retry(reservation.failures) : null });
      setSentence(sendSentence(results), null, results.some(result => result.reason === 'controller-required'), reservation.controls);
      setSending(false);
      return null;
    }
    return { ...permissions, reservation, actionId };
  };
  const sendAll = async (action, { wall = false, subset } = {}) => {
    if (sending || searching || !piecesRef.current) return;
    setSending(true);
    setSentence('');
    setOutcome(null);
    const list = together(piecesRef.current);
    const actionId = beginGroupLook(action);
    const permissions = await prepare(list, piece => Boolean(controlBody(piece, action)),
      available => sendAll(action, { wall, subset: available }), subset, actionId);
    if (!permissions) return;
    // Brightness is dragged, and Off should not travel, so both go out at once.
    const travels = ripplingRef.current && action.kind !== 'brightness' && action.kind !== 'power';
    const { results, spreadMs, summary } = travels
      ? await sendRipple(list, () => action, { startArtworkId: startRef.current, ...permissions })
      : await sendToAll(list, action, permissions);
    if (actionId) finishGroupLook(actionId, results, list, permissions.current());
    if (!permissions.current()) { if (live.current) setSending(false); return; }
    const changed = results.filter(item => item.status === 'changed');
    setOutcome({ choice, controls: permissions.reservation.controls, summary: summary || { discovered: list.filter(p => p.reachable).length,
      available: permissions.reservation.available, accepted: changed.length,
      verified: changed.filter(item => action.kind === 'look' && list.find(p => p.artworkId === item.artworkId)?.exact).length } });
    apply(results, action, travels);
    const step = action.kind === 'look' && changed.length ? await inStep({ wall, changed: results, permissions }) : '';
    if (!permissions.current()) { if (live.current) setSending(false); return; }
    setSentence([sendSentence(results), step].filter(Boolean).join(' '), Math.round(spreadMs), false, permissions.reservation.controls);
    setSending(false);
    acceptedRef.current?.(ALL_PIECES, action, results);
    return results;
  };

  // One piece alone. The others are not told anything.
  const sendOne = async (piece, action) => {
    if (sending || searching || !piece?.reachable) return;
    setSending(true);
    setSentence('');
    const permissions = round();
    const before = generation.current;
    const onLateReceipt = original => {
      const now = choseRef.current;
      if (!live.current || generation.current !== before || now.members !== choice.members
        || now.linkedKey !== choice.linkedKey || now.target === choice.target
        || original !== piece || !piecesRef.current?.includes(piece)) return false;
      show(piecesRef.current.map(item => item === piece ? applied(item, action, true) : item));
      return true;
    };
    const actionId = beginGroupLook(action);
    const result = await sendToOne(piece, action, { ...permissions, onLateReceipt, actionId });
    if (actionId) finishGroupLook(actionId, [result], [piece], permissions.current());
    if (!permissions.current()) { if (live.current) setSending(false); return; }
    apply([result], action, true);
    setSentence(result.status === 'changed' ? `Changed on ${piece.name}.` : controlFailureSentence(result),
      null, result.reason === 'controller-required');
    setSending(false);
    acceptedRef.current?.(piece.artworkId, action, [result]);
    return [result];
  };

  const recall = async (scene, subset) => {
    if (sending || searching || !piecesRef.current) return;
    setSending(true);
    setSentence('');
    setOutcome(null);
    const list = sceneMembers(scene.payload, piecesRef.current, linkedRef.current);
    const { plans, problems } = sceneActions(scene.payload, list);
    const permissions = await prepare(list, piece => {
      const missing = problems.find(problem => problem.artworkId === piece.artworkId && problem.kind === 'no-look');
      if (missing) return { status: 'skipped', lookName: missing.lookName };
      return plans.some(plan => plan.piece === piece && plan.actions.length);
    }, available => recall(scene, available), subset);
    if (!permissions) return;
    const travels = ripplingRef.current;
    const results = travels
      ? (await recallRipple(scene.payload, list, { startArtworkId: startRef.current, ...permissions })).results
      : await recallScene(scene.payload, list, { ...permissions, keepWall: true });
    if (!permissions.current()) { if (live.current) setSending(false); return; }
    apply(results, undefined, travels);
    // A mood says nothing about the time when the cards cannot take one.
    const timed = together(piecesRef.current).filter(piece => piece.reachable && piece.sharedClock).length >= 2;
    const step = await inStep({ wall: timed, changed: results, permissions });
    if (!permissions.current()) { if (live.current) setSending(false); return; }
    const changed = results.filter(item => item.status === 'changed');
    setOutcome({ choice, controls: permissions.reservation.controls, summary: { discovered: permissions.reservation.discovered,
      available: permissions.reservation.available, accepted: changed.length,
      verified: changed.filter(item => item.actions?.length && item.actions.every(action => action.kind === 'look-id')
        && list.find(piece => piece.artworkId === item.artworkId)?.exact).length } });
    setSentence([sceneSentence(results, scene.name), step].filter(Boolean).join(' '), null, false, permissions.reservation.controls);
    setSending(false);
    acceptedRef.current?.(ALL_PIECES, { kind: 'mood' }, results);
    return results;
  };

  // A piece is read again just before its dip, so what is put back is what it has now.
  const readAgain = piece => {
    const artwork = artworks.find(item => item.id === piece.artworkId);
    return artwork ? findPiece(artwork, { ...optionsRef.current, found: { ...foundRef.current, [piece.cardId]: [piece.host] } }) : null;
  };

  // A glow: each piece dips and comes back to the brightness it had.
  const glow = async subset => {
    if (sending || searching || !piecesRef.current) return;
    setSending(true);
    setSentence('');
    setOutcome(null);
    const list = together(piecesRef.current);
    const permissions = await prepare(list, () => true, available => glow(available), subset);
    if (!permissions) return;
    const { results } = await sendGlow(list, { startArtworkId: startRef.current, refresh: readAgain, ...permissions });
    if (!permissions.current()) { if (live.current) setSending(false); return; }
    checkFailures(results);
    setSentence(glowSentence(results));
    setSending(false);
  };

  // Another way for the wall to play, for the look it plays now.
  const playAs = async (play, subset) => {
    wallPlayRef.current = play;
    if (sending || searching || !together(piecesRef.current).some(piece => piece.reachable)) return;
    setSending(true);
    setSentence('');
    setOutcome(null);
    const list = together(piecesRef.current);
    const permissions = await prepare(list, () => true, available => playAs(play, available), subset);
    if (!permissions) return;
    const step = await inStep({ wall: true, permissions });
    if (!permissions.current()) { if (live.current) setSending(false); return; }
    const { controls, discovered, available } = permissions.reservation;
    setOutcome({ choice, controls, summary: { discovered, available, accepted: 0, verified: 0 } });
    setSentence(step, null, false, controls);
    setSending(false);
  };

  // One piece dips and comes back, so a person can see which one it is.
  const blink = async piece => {
    if (sending || searching || !piece?.reachable) return;
    setSending(true);
    setSentence('');
    if (piece.blackout) { setSentence(`${piece.name} has its lights off, so there is nothing to see.`); setSending(false); return; }
    const permissions = await prepare([piece], () => true);
    if (!permissions) return;
    const { results } = await sendGlow([piece], { startArtworkId: piece.artworkId, refresh: readAgain, ...permissions });
    if (!permissions.current()) { if (live.current) setSending(false); return; }
    checkFailures(results);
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
  const choseRef = useRef(choice);
  useLayoutEffect(() => {
    if (choseRef.current === choice) return;
    const reassigned = choseRef.current.members !== choice.members;
    choseRef.current = choice;
    const now = piecesRef.current || currentPlacePieces(artworks, []);
    if (reassigned) {
      // Retire the old read on commit. Changing back to the former card or
      // re-adding a removed piece cannot revive its address or play receipt.
      ++generation.current;
      setFinding(false);
      setSearching(false);
      setOutcome(null);
      show(now);
      const changed = now.filter(piece => piece.reason === 'assignment-changed');
      setSentence(changed.length ? changed.map(controlFailureSentence).join(' ') : 'The pieces in this group changed.');
    }
    setSlider(levelOf(now));
    setAllLook('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choice]);

  // Pieces were linked, unlinked or put in another order. A piece that no longer
  // plays with the others comes off the wall, and the rest are fitted again.
  // Nothing is sent when no piece is on a wall.
  const hanging = `${linkedKey}:${artworks.map(artwork => artwork.id).join('|')}`;
  const hungRef = useRef({ hanging, members });
  useEffect(() => {
    if (hungRef.current.hanging === hanging && hungRef.current.members === members) return;
    const reassigned = hungRef.current.members !== members;
    hungRef.current = { hanging, members };
    // Another card in the group needs Look again first; the next look fits the pieces.
    if (reassigned) return;
    const held = (piecesRef.current || []).filter(piece => piece.reachable && piece.wall);
    if (!held.length) return;
    void (async () => {
      const mine = together(held);
      const permissions = round();
      await leaveWall(held.filter(piece => !mine.includes(piece)), permissions);
      if (!mine.length || !permissions.current()) return;
      const said = await wallInStep(together(piecesRef.current), permissions);
      if (permissions.current() && said) setSentence(said);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hanging, members]);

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
  const rows = !report?.summary && reachable.length ? controllerRows() : [];

  // Nothing more to say about the last press. That no piece was found stays said.
  const hush = () => { if (pieces?.some(piece => piece.reachable)) setSentence(''); };

  return {
    hush, acceptedRef, members,
    controllerActions: { onControl, required: feedback?.choice === choice && feedback.required ? feedback : null },
    runAvailable: report?.retry,
    controlSummary: report?.summary || { discovered: reachable.length, accepted: 0, verified: 0,
      available: reachable.filter(piece => placeMemberAvailable(piece, rows)).length },
    pieces, reachable, nobody, missing, choices, allOff, blocked,
    finding, sending: sending || finding || searching, searching, sentence, spread,
    find, searchWifi, canSearch,
    chosen, send, sendAll, sendOne, playAs, blink, glow,
    allLook, setAllLook, slider, setSlider, sliderRef,
    arrive, setArrive, rippling, startId, setRippleFrom,
    sceneItems, sceneLoading, sceneBusy, recall, saveScene, removeScene,
  };
}

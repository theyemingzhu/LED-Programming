// The remote of a piece, for the person who lives with it: the piece drawn in
// its own shape and lit with the look that is playing, a grid of looks to
// choose from, and brightness and play/pause within a thumb's reach. Designed
// for a phone; works the same on a desktop.
//
// It talks to the card directly over the local network (lib/placeSession.js),
// the same way "All together" does. The page reads the piece when it opens, after
// each change, on the refresh button and when the tab becomes visible again.
// Nothing runs on a timer. Contract: docs/artwork-refresh.md, section 2.
//
// Beside the looks an owner has Make and Playlists. What they do there is kept
// apart from the maker's piece (lib/ownerSet.js) and reaches the card on a press.
// Contract: docs/owner-looks.md.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { getCardLinkState, isCardLinkConnected, subscribeCardLink } from '../../lib/cardLink.js';
import {
  BROWSER_ASK_SENTENCE, PLACE_ASK_TIMEOUT_MS, candidateHosts, findPiece, localNetworkAnswer, nothingFoundSentence, readCrashLog, sendToOne,
} from '../../lib/placeSession.js';
import { brownoutCount, dismissWeakPower, weakPowerDismissed, weakPowerMark } from '../../lib/darkPiece.js';
import { brightnessPercent, lookTiles, pieceShape, remoteStatusLine, sliderToBrightness } from '../../lib/pieceLooks.js';
import { IconPause, IconPlay, IconPower, IconRefresh } from '../card/CardIcons.jsx';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import { useProject } from '../../state/ProjectContext.jsx';
import { useReadOnlyArtwork } from '../../state/useReadOnlyArtwork.js';
import { notePieceReach } from '../../lib/pieceReach.js';
import { pieceHostFields } from '../../client/pieceHost.js';
import { clearWaitingLook, readWaitingLook } from '../../lib/guestPiece.js';
import { GUIDE_PATHS, guidePointer } from '../../lib/guidePointer.js';
import {
  GUIDE_FIND, GUIDE_FIRST_LIGHT, GUIDE_MORE, GUIDE_SAME_WIFI, GUIDE_WALKS, guideNewHome, markGuideSeen, readGuideSeen, walkStart,
} from '../../lib/ownerGuide.js';
import DarkHelp from './DarkHelp.jsx';
import { GuidePointer } from './GuidePointer.jsx';
import { GuideArt } from './guideArt.jsx';
import { NotFoundYet } from './NotFoundYet.jsx';
import { OwnerGuide } from './OwnerGuide.jsx';
import { nowLineFromStatus } from '../../client/playingModel.js';
import { EMPTY_OWNER_SET, OWNER_LIMITS, adoptCardPlaylist, changesLooks, keepMadeLook, madeCount, differenceWords, noteSent, ownerLooks, pieceDifference, resetLooks } from '../../lib/ownerSet.js';
import { drawLook, drawPattern, glowShapes } from '../../lib/ownerDraw.js';
import { ClientLoadError } from '../../client/clientProjectLoad.js';
import { dayStatusWords, timeWords } from '../../lib/dayLight.js';
import { canFollowDay, keepTime } from '../../lib/pieceDay.js';
import { heldPlaylist, pieceSentence, playPlaylist, putLooks, sendThroughPage } from '../../lib/ownerPiece.js';
import { readStartedAt, resumeOf, resumeSentence, saveResume, sendResume, sendStart, startedFresh } from '../../lib/pieceResume.js';
import { openPieceControls, openPieceWindow } from '../../lib/pieceWindow.js';
import { keepLastHeld, readLastHeld } from '../../lib/pieceLastHeld.js';
import { createStudioRouteStore, ownerGuideFromHash, ownerGuideHash, ownerHash, ownerItemFromHash, studioTabFromHash } from '../../lib/studioRoute.js';
import GlowTile from './GlowTile.jsx';
import OwnerAway from './OwnerAway.jsx';
import { LooksAdd, LooksEdit, LooksGrid, LooksHead } from './OwnerLooks.jsx';
import OwnerDay from './OwnerDay.jsx';
import BreatheStage from '../breathe/BreatheStage.jsx';
import { useBreatheChoices } from '../breathe/BreatheParts.jsx';
import { START_CHOICES, useBreathe } from '../breathe/useBreathe.js';
import OwnerBreathe from './OwnerBreathe.jsx';
import OwnerMake from './OwnerMake.jsx';
import OwnerPlaylists from './OwnerPlaylists.jsx';
import { Back, Gear } from './ownerParts.jsx';
import { pageIsSecure, probingBlocked } from './pieceBrowser.js';
import { useOwnerSet } from './useOwnerSet.js';
import './piece-remote.css';
import './owner-looks.css';

const route = createStudioRouteStore(window);
// The pointer steps this screen can show.
const POINTER_STEPS = ['look', 'brightness', ...Object.values(GUIDE_PATHS).flat()];
const TABS = [['', 'Looks'], ['make', 'Make'], ['playlists', 'Playlists'], ['breathe', 'Breathe']];
// Only on a card that can follow the day (docs/day-light.md).
const DAY_TAB = ['day', 'Day'];
const STEP_WORDS = {
  opening: 'Opening your piece', checking: 'Checking your piece', writing: 'Sending your looks', restarting: 'Your piece is restarting. About 15 seconds.',
  verifying: 'Making sure it worked', playing: 'Sending your playlist',
};

// The stage draws the shape with this look when the piece cannot say which one
// is playing; it is shown dimmed, so it only reads as the shape.
const SHAPE_ONLY_LOOK = 'ember';
const FALLBACK_HOST = 'lightweaver.local';
// After the Wi-Fi walk the piece and the phone are both just back on the home
// network, so one press looks a few times before it says anything.
const LOOKS_AFTER_WIFI = 3;
const BETWEEN_LOOKS_MS = 2500;
// Brightness is kept once a person has settled on it.
const KEEP_BRIGHTNESS_MS = 1000;

export default function PieceRemote({ secure = pageIsSecure(), permissions = globalThis.navigator?.permissions, blocked = probingBlocked() }) {
  const library = useCloudLibrary();
  const readOnly = useReadOnlyArtwork();
  const { strips, allStrips, serializeProject, compiledWiring } = useProject();
  const cardLink = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const connected = isCardLinkConnected(cardLink)
    ? { cardId: String(cardLink?.card?.id || cardLink?.readiness?.cardId || ''), host: cardLink?.host || '' }
    : null;
  const artwork = (library.artworks || []).find(item => item.id === readOnly?.artworkId) || null;

  // A look made on this piece before its owner signed in (GuestPiece.jsx). They have met the piece already.
  const [brought] = useState(() => readWaitingLook(artwork?.cardId));
  const [piece, setPiece] = useState(null);
  const [finding, setFinding] = useState(true);
  const [sending, setSending] = useState(false);
  const [sentence, setSentence] = useState('');
  // The browser's own question about reaching devices on the network has not been
  // asked yet: one drawn card first, then the real request.
  const [prePrompt, setPrePrompt] = useState(false);
  const [denied, setDenied] = useState(false);
  const allowedRef = useRef(false);
  // The first light of a first visit, and the guide cards opened from the player.
  const [firstLight, setFirstLight] = useState(() => (brought || readGuideSeen(library.session) ? 'done' : 'intro'));
  const [guideView, setGuideView] = useState('');
  // The first evening: a new piece is not on its owner's Wi-Fi yet. '' until the
  // person says it is ('yes') or has been through the steps ('walked').
  const [onWifi, setOnWifi] = useState('');
  const [looking, setLooking] = useState(false);
  // The address the piece's own page showed, typed by hand when its name is not found.
  const typedHost = useRef(brought?.host || '');
  // The path for a dark piece (DarkHelp.jsx). `help` is set once a person has
  // taken a step on it, so an answer from the card in between does not close it.
  const [help, setHelp] = useState('');
  const [helpInfo, setHelpInfo] = useState(null);
  const [weak, setWeak] = useState(null);
  // Lights this person just turned off here are not a surprise to explain.
  const [offHere, setOffHere] = useState(false);
  const [slider, setSlider] = useState(null);
  // The owner's own looks and playlists, and the tab the address names.
  const hash = useSyncExternalStore(route.subscribe, route.read);
  // Breathe streams light, which the piece's own page cannot carry for a blocked browser.
  const tabs = blocked ? TABS.filter(([id]) => id !== 'breathe') : TABS;
  const askedTab = studioTabFromHash(hash, 'piece');
  const tab = blocked && askedTab === 'breathe' ? '' : askedTab;
  const itemId = ownerItemFromHash(hash);
  const guide = ownerGuideFromHash(hash);
  const owner = useOwnerSet(artwork?.id || '', library);
  const { set, change } = owner;
  const [editing, setEditing] = useState(false);
  const [preview, setPreview] = useState(null);
  const [making, setMaking] = useState(null);
  const [trying, setTrying] = useState(false);
  // The hour being looked at on the Day tab.
  const [hour, setHour] = useState(null);
  const [breatheChoices, setBreatheChoices] = useBreatheChoices(START_CHOICES);
  const breathe = useBreathe(breatheChoices);
  const [putting, setPutting] = useState('');
  const [putNote, setPutNote] = useState('');
  const puttingRef = useRef(false);
  const screenRef = useRef(null);
  const sliderRef = useRef(null);
  const generation = useRef(0);
  const live = useRef(true);
  const lastLooks = useRef([]);
  const optionsRef = useRef(null);
  optionsRef.current = {
    cards: library.cards || [], connected: connected?.cardId ? connected : null,
    found: typedHost.current && artwork?.cardId ? { [artwork.cardId]: typedHost.current } : null,
  };
  const artworkRef = useRef(artwork);
  artworkRef.current = artwork;

  // Read the piece. `quiet` keeps the grid as it is while the answer is on its way.
  const find = useCallback(async ({ quiet = false } = {}) => {
    const current = artworkRef.current;
    if (!current) return null;
    const mine = ++generation.current;
    // An iPhone browser cannot reach a card from an https page: no search, no wait.
    if (blocked) { setPiece(null); setFinding(false); setSentence(''); return null; }
    if (!quiet) { setFinding(true); setSentence(''); }
    const asked = secure ? await localNetworkAnswer(permissions) : 'unknown';
    if (!live.current || mine !== generation.current) return null;
    if (asked === 'prompt' && !allowedRef.current) {
      setPrePrompt(true); setDenied(false); setPiece(null); setFinding(false); setSentence('');
      return null;
    }
    setPrePrompt(false);
    if (asked === 'denied') {
      // The browser will refuse every request: do not wait for it.
      setDenied(true); setPiece(null); setFinding(false); setSentence('');
      return null;
    }
    setDenied(false);
    if (asked === 'prompt' && !quiet) setSentence(BROWSER_ASK_SENTENCE);
    const found = await findPiece(current, asked === 'prompt'
      ? { timeoutMs: PLACE_ASK_TIMEOUT_MS, ...optionsRef.current }
      : optionsRef.current);
    if (!live.current || mine !== generation.current) return null;
    setPiece(found);
    notePieceReach(current.id, Boolean(found?.reachable));
    setFinding(false);
    if (found.reachable) {
      lastLooks.current = found.looks;
      setSlider(brightnessPercent(found));
      setSentence('');
    } else {
      setSentence(nothingFoundSentence({ secure, answer: asked === 'prompt' ? await localNetworkAnswer(permissions) : asked }));
    }
    return found;
  }, [secure, permissions, blocked]);

  // When the piece is known, and again only on a press or when the tab is shown.
  useEffect(() => {
    live.current = true;
    if (artwork?.id) void find();
    const onVisible = () => { if (document.visibilityState === 'visible' && artworkRef.current && !puttingRef.current) void find({ quiet: true }); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { live.current = false; document.removeEventListener('visibilitychange', onVisible); };
  }, [artwork?.id, find]);

  const reachable = Boolean(piece?.reachable);
  // A power cut can lose the clock. Only an existing controller restores it on open.
  const takeDay = useCallback(day => setPiece(current => (current ? { ...current, day } : current)), []);
  const dayHour = piece?.day ? `${piece.cardId}/${piece.bootId}/${piece.day.on}/${piece.day.known}/${piece.day.offset}` : '';
  const pieceRef = useRef(piece);
  pieceRef.current = piece;
  const clockRequest = useRef(null);
  const [settingTime, setSettingTime] = useState(false);
  const [timeError, setTimeError] = useState('');
  const setPieceTime = useCallback(async deliberate => {
    const target = pieceRef.current;
    const visit = generation.current;
    if (!target?.reachable || !target.day?.on || clockRequest.current || puttingRef.current) return;
    const task = new AbortController();
    const current = () => live.current && !document.hidden && !task.signal.aborted && visit === generation.current
      && pieceRef.current === target && artworkRef.current?.id === target.artworkId && artworkRef.current.cardId === target.cardId;
    if (!current()) return;
    clockRequest.current = task;
    setSettingTime(true);
    setTimeError('');
    try {
      const report = await keepTime({ piece: target, deliberate, current, signal: task.signal });
      if (report && current()) setPiece(shown => shown === target ? { ...shown, day: report } : shown);
    } catch (error) {
      if (current()) setTimeError(error.reason === 'controller-held'
        ? 'Another window has control. Release it there before setting the time.'
        : 'The time could not be confirmed. Let any save or test finish, then look again.');
    } finally {
      if (clockRequest.current === task) {
        clockRequest.current = null;
        if (live.current) setSettingTime(false);
      }
    }
  }, []);
  useEffect(() => {
    setTimeError('');
    setSettingTime(false);
    if (reachable && dayHour) void setPieceTime(false);
    return () => { clockRequest.current?.abort(); clockRequest.current = null; };
  }, [reachable, dayHour, artwork?.id, artwork?.cardId, setPieceTime]);
  const followsDay = reachable && canFollowDay(piece.capabilities);
  // This browser reaches the piece only through its own page (pieceWindow.js):
  // what the piece held when that page last carried a press.
  const [lastHeld, setLastHeld] = useState(null);
  useEffect(() => { setLastHeld(blocked && artwork?.id ? readLastHeld(artwork.id) : null); }, [blocked, artwork?.id]);
  // What the piece was last told to play is kept with the owner's looks, so it
  // carries on after its card was swapped or wiped (lib/pieceResume.js). Only a
  // press is kept, and the piece's own answer after it.
  const [resumed, setResumed] = useState(null); // { sentence, startFresh? }
  const keeping = useRef(null); // { timer, record }
  const keepPlaying = useCallback((now, { lookId = '', wait = 0 } = {}) => {
    const record = resumeOf(now, { lookId });
    if (!record) return;
    clearTimeout(keeping.current?.timer);
    keeping.current = { record, timer: setTimeout(() => { keeping.current = null; change(current => ({ ...current, resume: record })); }, wait) };
  }, [change]);
  const forgetPlaying = () => { clearTimeout(keeping.current?.timer); keeping.current = null; change(({ resume: _, ...rest }) => rest); };
  const libraryRef = useRef(library);
  libraryRef.current = library;
  // Leaving the page within that second does not lose the press.
  useEffect(() => () => {
    if (!keeping.current) return;
    clearTimeout(keeping.current.timer);
    void saveResume(libraryRef.current, artworkRef.current?.id, keeping.current.record);
    keeping.current = null;
  }, []);
  const nextPreview = useRef('');
  useEffect(() => { if (blocked) guidePointer.end(POINTER_STEPS); }, [blocked]);
  const send = async action => {
    if (sending || puttingRef.current || !piece?.reachable) return false;
    setSending(true);
    setResumed(null);
    const lookBefore = piece.looks.some(look => look.id === piece.currentLookId) ? piece.currentLookId : set.resume?.look;
    const result = await sendToOne(piece, action, optionsRef.current);
    if (!live.current) return false;
    setSending(false);
    if (result.status !== 'changed') {
      setSentence('Your piece did not answer. Try again.');
      return false;
    }
    setSentence('');
    if (action.kind === 'power') setOffHere(!action.on);
    setPiece(current => {
      if (!current) return current;
      // Choosing a look turns the card's lights on.
      if (action.kind === 'look-id') return { ...current, currentLookId: action.lookId, blackout: false };
      if (action.kind === 'power') return { ...current, blackout: !action.on };
      if (action.kind === 'brightness') return { ...current, brightness: current.ceiling === null ? action.value : Math.min(action.value, current.ceiling) };
      if (action.kind === 'playlist') return { ...current, playing: action.verb === 'play' };
      return current;
    });
    void find({ quiet: true }).then(found => keepPlaying(found?.reachable ? found : pieceRef.current, {
      lookId: lookBefore, wait: action.kind === 'brightness' ? KEEP_BRIGHTNESS_MS : 0,
    }));
    return true;
  };
  const sendRef = useRef(send);
  sendRef.current = send;

  // Brightness is sent on release (the browser's change event), not while dragging.
  useEffect(() => {
    const element = sliderRef.current;
    if (!element) return undefined;
    const onChange = () => { void sendRef.current({ kind: 'brightness', value: sliderToBrightness(element.value) }); };
    element.addEventListener('change', onChange);
    return () => element.removeEventListener('change', onChange);
  }, [reachable]);

  const shape = useMemo(() => pieceShape(allStrips), [allStrips]);
  const shapes = useMemo(() => glowShapes(allStrips), [allStrips]);
  const project = useMemo(() => serializeProject(), [serializeProject]);
  const capabilities = piece?.capabilities || lastHeld?.capabilities || null;
  const drawOf = useCallback(look => drawLook(look, { capabilities, held: (piece?.looks || lastHeld?.looks)?.find(item => item.id === look.id) }), [capabilities, piece?.looks, lastHeld?.looks]);
  const mine = changesLooks(set);
  // The looks on the piece; with changes of the owner's, the looks it should hold.
  const tiles = useMemo(() => {
    const held = lookTiles(reachable ? piece : { looks: lastLooks.current, currentLookId: '' });
    const looks = ownerLooks(project, set);
    if (blocked) {
      return looks.map(look => ({
        id: look.id, name: look.name, draw: drawOf(look), selected: false,
        waiting: look.from !== 'maker' && !lastHeld?.looks.some(item => item.id === look.id),
      }));
    }
    if (!mine) {
      const planned = new Map(looks.map(look => [look.id, look]));
      return held.map(tile => ({ ...tile, draw: planned.has(tile.id) ? drawOf(planned.get(tile.id)) : drawPattern(tile.drawId, capabilities) }));
    }
    const known = new Map(held.map(tile => [tile.id, tile]));
    return looks.map(look => ({
      id: look.id, name: look.name, draw: drawOf(look), selected: known.get(look.id)?.selected === true, waiting: !known.has(look.id),
    }));
  }, [piece, reachable, blocked, lastHeld, mine, project, set, drawOf, capabilities]);
  const difference = useMemo(() => (mine && reachable ? pieceDifference(ownerLooks(project, set), piece.looks) : null), [mine, reachable, project, set, piece?.looks]);
  // Whether there is anything to put back: worked out only where it is asked.
  const changed = mine || Boolean(set.playing) || (reachable && (editing || guide === 'original') && !pieceDifference(ownerLooks(project, EMPTY_OWNER_SET), piece.looks).same);
  // Another tab, another picture: what was being looked at ends with it.
  useEffect(() => { setPreview(null); setEditing(false); setPutNote(''); }, [tab]);
  // The look that waited for its owner becomes theirs, once, and is the one to look at.
  const broughtId = useRef('');
  useEffect(() => {
    if (!brought || broughtId.current || !owner.ready || !artwork?.cardId) return;
    clearWaitingLook(artwork.cardId);
    markGuideSeen(library.session);
    if (madeCount(set) >= OWNER_LIMITS.made) { broughtId.current = 'full'; setPutNote(`You have made ${OWNER_LIMITS.made} looks. Remove one to make another.`); return; }
    change(current => { const next = keepMadeLook(project, current, brought); broughtId.current = next.id; return next.set; });
    nextPreview.current = broughtId.current;
    const known = pieceHostFields(brought.host);
    if (known.address && known.address !== artwork.cardAddress) void library.reportArtwork(artwork.id, known);
    // Once, as soon as the owner's set can take it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [brought, owner.ready, artwork?.cardId]);
  // A look just made on this phone is the one to play next.
  useEffect(() => {
    const made = nextPreview.current && tiles.find(tile => tile.id === nextPreview.current);
    if (made && tab === '') { nextPreview.current = ''; setPreview(made); }
  }, [tiles, tab]);
  useEffect(() => { screenRef.current?.scrollTo?.(0, 0); }, [tab, itemId, editing]);
  const selected = tiles.find(tile => tile.selected) || null;
  const off = reachable && piece.blackout === true;
  const dayWords = !reachable || off || sentence ? '' : hour ? `At ${timeWords(hour.at)}` : dayStatusWords(piece.day);
  const status = dayWords || remoteStatusLine({ finding, piece, sentence });
  const dayNow = (reachable && piece.day?.on && piece.day.known && !piece.day.held ? piece.day : null);
  // One line: the playing Moment and its time left, or the Moment being stayed on. Time left appears when the
  // piece reading carries the card's playlist block (`piece.playlist`); without it the name alone is shown.
  const nowText = reachable ? nowLineFromStatus(
    piece.playlist || (piece.playing ? { configured: true, playing: true, patternId: piece.currentLookId } : null),
    id => tiles.find(tile => tile.id === id)?.name || '',
  ) : '';
  const stage = (tab === 'make' ? making : preview) || selected || tiles[0] || null;
  // What one press would play from a browser that cannot reach the piece itself.
  const awayLook = tab === '' && !editing ? tiles.find(tile => tile.id === preview?.id) || tiles[0] || null
    : tab === 'add' && preview ? ownerLooks(project, set).find(look => look.patternId && look.patternId === preview.patternId) || null : null;
  const ownPage = useMemo(() => {
    const host = candidateHosts(artwork, optionsRef.current)[0] || FALLBACK_HOST;
    return { href: `http://${host}/`, known: host !== FALLBACK_HOST };
  }, [artwork, library.cards]);
  const missing = !finding && !looking && !reachable && !prePrompt;

  // ---- a dark piece ----
  // The piece did not answer, or its lights were found turned off, or its card
  // says it keeps losing power: the path starts by itself. Each is one state of
  // what was just read, so nothing has to be put away when the piece answers.
  const silent = missing && !blocked && !denied;
  const firstVisit = firstLight === 'intro';
  // Nothing is wrong with a piece that has not met this Wi-Fi: the first visit says so before it asks anything.
  const newHome = (silent || (missing && blocked)) && !help && firstVisit && !onWifi;
  const notYet = silent && !help && onWifi === 'walked';
  const helpStart = help || (silent && !newHome && !notYet ? 'lit' : off && !offHere ? 'off' : weak && reachable ? 'weak' : '');
  const helping = Boolean(helpStart);
  const away = blocked && !helping && !newHome;
  // The steps, done: look for the piece, a few times, then say where it stands.
  const findAfterWifi = async () => {
    setGuideView(''); setHelp(''); setOnWifi('walked');
    if (blocked) return;
    setLooking(true);
    for (let tries = 1; tries <= LOOKS_AFTER_WIFI && live.current; tries += 1) {
      const found = await find();
      if (found?.reachable || !found || tries === LOOKS_AFTER_WIFI) break;
      await new Promise(resolve => { setTimeout(resolve, BETWEEN_LOOKS_MS); });
    }
    if (live.current) setLooking(false);
  };
  const lookAt = async host => {
    typedHost.current = host;
    optionsRef.current = { ...optionsRef.current, found: { [artwork.cardId]: host } };
    const found = await find();
    // The account remembers where it is, so this is typed once.
    if (found?.reachable) void library.reportArtwork(artwork.id, pieceHostFields(host));
  };
  // The piece answered while the steps were open: the steps are done.
  useEffect(() => { if (reachable) setGuideView(view => (view === 'wifi' ? '' : view)); }, [reachable]);
  useEffect(() => {
    if (!helping || helpInfo || !artwork?.id) return;
    library.readHelp(artwork.id).then(result => {
      if (live.current && result.ok) setHelpInfo(result.value);
    });
    // The piece decides a read. The library object changes with every refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [helping, artwork?.id]);
  useEffect(() => {
    if (!piece?.reachable || piece.lastCrashReason !== 'brownout') return;
    readCrashLog(piece).then(log => {
      const mark = weakPowerMark(log, piece.cardId);
      if (live.current && mark && !weakPowerDismissed(mark)) setWeak({ mark, brownouts: brownoutCount(log) });
    });
    // Once per start of the card.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [piece?.bootId, piece?.lastCrashReason]);
  // The guide on the list sends a dark piece here (#screen=piece&guide=dark): start its path once.
  useEffect(() => {
    if (guide !== 'dark' && guide !== 'part') return;
    setHelp(guide === 'dark' ? 'restart' : 'part');
    route.replace(ownerHash());
  }, [guide]);
  const notNow = () => { dismissWeakPower(weak?.mark); setWeak(null); setHelp(''); };
  const closeHelp = useCallback(() => setHelp(''), []);
  const sendHelp = async report => {
    const result = await library.sendHelp(artwork.id, report);
    if (result.ok) {
      setHelpInfo(current => ({ hasEmail: true, ...current, report: result.value }));
      if (weak) dismissWeakPower(weak.mark);
    }
    return result;
  };
  const cameBack = async () => {
    const result = await library.backOn(artwork.id);
    if (result.ok) setHelpInfo(current => ({ ...current, report: null }));
    void find({ quiet: true });
    return result.ok;
  };

  // The first light: play the piece's first look at once, never touching brightness.
  // Once it is playing, the guide counts as seen and a small card offers the rest.
  const firstLook = tiles.find(tile => !tile.waiting) || null;
  const turnOnLights = async () => {
    if (!firstLook) return;
    if (await send({ kind: 'look-id', lookId: firstLook.id })) {
      markGuideSeen(library.session);
      setFirstLight('played');
    }
  };
  // A picture guide lies over the tab it is about; the address says which is open.
  const walk = GUIDE_WALKS[guide] ? guide : '';
  const openWalk = id => {
    const at = ['make', 'playlists'].includes(id) ? id : id === 'add' && tab === 'add' ? 'add' : '';
    window.location.hash = ownerGuideHash(id, at, at === tab ? itemId : '');
  };
  const closeWalk = () => { window.location.hash = ownerHash(tab, itemId); };
  // Show me: the tab the step happens on, then the pointer on the control itself.
  const showStep = step => {
    const list = [itemId, set.playing].map(id => set.playlists.find(item => item.id === id)).find(Boolean) || set.playlists[0];
    const start = walkStart(walk, step.pointer, {
      hasList: Boolean(list?.entries.length), listsFull: set.playlists.length >= OWNER_LIMITS.playlists, hasNew: Boolean(difference && !difference.same), editing: editing && tab === '',
    });
    const to = start === 'add-pick' ? ['add']
      : start.startsWith('make-') && start !== 'make-put' ? ['make', tab === 'make' ? itemId : '']
        : start.startsWith('playlist-') ? ['playlists', start === 'playlist-start' ? '' : list.id] : [];
    if (start === 'add-open' || start === 'original-edit') setEditing(false);
    guidePointer.start(start);
    window.location.hash = ownerHash(...to);
  };
  const chooseTile = choice => {
    setGuideView('');
    if (choice === 'wifi') { setGuideView('wifi'); return; }
    if (choice === 'updates' && blocked) { setGuideView('computer'); return; }
    if (choice === 'look') { window.location.hash = ownerHash(); guidePointer.start('look'); return; }
    if (choice === 'dark') { setHelp('restart'); return; }
    if (choice === 'part') { setHelp('part'); return; }
    if (GUIDE_WALKS[choice]) { openWalk(choice); return; }
    if (choice === 'updates') { guidePointer.start('check'); window.location.hash = '#screen=card&section=overview'; return; }
    if (choice === 'together') { guidePointer.start('together'); window.location.hash = '#screen=pieces'; }
  };
  const guideChoices = [...(library.artworks || [])].filter(item => item?.cardId);
  const intro = !helping && reachable && firstLight === 'intro' && Boolean(firstLook);

  // ---- the owner's looks and playlists, onto the piece ----
  const onPiece = async (step, work) => {
    if (puttingRef.current || sending || !piece?.reachable) return;
    puttingRef.current = true;
    setPutting(step); setPutNote('');
    let note = '';
    try { await work(); } catch (cause) { note = pieceSentence(cause); }
    if (live.current) await find({ quiet: true });
    puttingRef.current = false;
    if (!live.current) return;
    setPutting(''); setPutNote(note);
    if (!note) setPreview(null);
  };
  // A playlist can only name looks the piece will hold.
  const playable = value => {
    const ids = new Set(ownerLooks(project, value).map(look => look.id));
    return { ...value, playlists: value.playlists.map(item => ({ ...item, entries: item.entries.filter(entry => ids.has(entry.lookId)) })) };
  };
  // A playlist changed on the card's own page is taken over before anything is written to the piece.
  const takeOver = async () => {
    const held = await heldPlaylist({ piece });
    return held && live.current ? change(current => adoptCardPlaylist(current, held)) : change(current => current);
  };
  // Read on opening the piece, on opening its playlists and on coming back to this page.
  const ready = owner.ready;
  const [seen, setSeen] = useState(0);
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') setSeen(count => count + 1); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);
  const takeOverRef = useRef(takeOver);
  takeOverRef.current = takeOver;
  const onPlaylists = tab === 'playlists';
  useEffect(() => { if (reachable && ready && !puttingRef.current) void takeOverRef.current(); }, [reachable, ready, onPlaylists, seen]);
  // The card restarted at its own brightness, on its first look. The look is back
  // already when the piece held it before; the rest of what was remembered follows.
  const carryOn = async (record, { skipLook = false, say = false } = {}) => {
    const found = record && await findPiece(artwork, optionsRef.current);
    if (!found?.reachable) return;
    const done = await sendResume(found, record, { skipLook, options: optionsRef.current });
    if (!done || !live.current) return;
    if (!record.on) setOffHere(true);
    if (say || done.missing) setResumed({ sentence: resumeSentence(artwork.name, done), startFresh: () => sendStart(done, { options: optionsRef.current }) });
  };
  const put = (edit = current => current, from = piece) => onPiece('checking', async () => {
    const fresh = makerSent;
    await takeOver();
    const { resumed, sent } = await putLooks({ piece: from, project, set: playable(change(edit)), onStep: step => { if (live.current) setPutting(step); } });
    void library.reportArtwork(artwork.id, { installedRevision: readOnly.revision });
    if (sent) change(current => noteSent(current, sent));
    if (!resumed && from.playing) throw new ClientLoadError('not-playing', 'Your looks are on the piece. Press Play once more to start it.');
    // `from` names another look when the press was for that one.
    // Otherwise it goes on as it was just now, also when that was chosen on the piece;
    // what was kept counts only for a look the piece did not hold until this save.
    const kept = keeping.current?.record || change(current => current).resume;
    if (!kept) return;
    const asked = from !== piece && { on: true, look: from.playing ? kept.look : from.currentLookId, mode: from.playing ? 'playlist' : 'look' };
    const was = piece.looks.some(look => look.id === kept.look) && resumeOf(piece, { lookId: kept.look }) || kept;
    const record = asked ? { ...was, ...asked } : was;
    await carryOn(record, { skipLook: from.playing === true, say: fresh });
    if (asked) keepPlaying({ ...piece, looks: [{ id: record.look }], currentLookId: record.look, brightness: record.brightness, playing: from.playing, blackout: false });
  });
  // The same, from a browser that has to go through the piece's own page. The
  // page is opened by the press itself and closes when the work is done.
  const sendAway = async ({ edit = current => current, look = null, list = null } = {}) => {
    if (puttingRef.current) return;
    puttingRef.current = true;
    const page = openPieceWindow([...candidateHosts(artwork, optionsRef.current), FALLBACK_HOST]
      .filter((host, index, all) => all.indexOf(host) === index), { current: () => live.current });
    setPutting('opening'); setPutNote('');
    let note = '';
    try {
      const { host, fetch: fetchImpl, connect } = await page.ready;
      const onStep = step => { if (live.current) setPutting(step); };
      onStep('checking');
      const found = await findPiece(artwork, { found: { [artwork.cardId]: host }, fetchImpl, timeoutMs: 7000 });
      if (!found.reachable) throw new Error(found.reason === 'wrong-card' ? 'A different card answered. Your piece has not been changed.' : 'no answer');
      const onCard = await heldPlaylist({ piece: found, connect });
      if (onCard) change(current => adoptCardPlaylist(current, onCard));
      const next = playable(change(edit));
      const { sent, saved } = await sendThroughPage({
        piece: found, project, set: next, lookId: look?.id || '', playlist: list && next.playlists.find(item => item.id === list.id),
        newVersion: Number.isInteger(artwork.installedRevision) && Number(readOnly?.revision) > artwork.installedRevision,
        onStep, connect,
      });
      if (sent) change(current => noteSent(current, sent));
      if (saved) void library.reportArtwork(artwork.id, { installedRevision: readOnly.revision });
      // Brightness is set on the piece's own page here, so what was kept of it stays.
      const told = look?.id || next.playlists.find(item => item.id === list?.id)?.entries[0]?.lookId;
      if (told) keepPlaying({ ...found, looks: [{ id: told }], currentLookId: told, playing: Boolean(list), blackout: false, brightness: next.resume?.brightness ?? found.brightness });
      markGuideSeen(library.session);
      const now = { looks: ownerLooks(project, next).map(({ id, name }) => ({ id, name })), capabilities: found.capabilities };
      keepLastHeld(artwork.id, now);
      if (live.current) setLastHeld(now);
      note = look || list ? `${(look || list).name} is playing on ${artwork.name}.` : `${artwork.name} has your looks.`;
    } catch (cause) { note = pieceSentence(cause); }
    await page.close();
    puttingRef.current = false;
    if (!live.current) return;
    setPutting(''); setPutNote(note);
  };
  const play = list => {
    if (blocked) return sendAway({ edit: current => ({ ...current, playing: list.id }), list });
    const choose = current => ({ ...current, playing: list.id });
    const missingLook = mine && list.entries.some(entry => !piece.looks.some(look => look.id === entry.lookId));
    if (missingLook) return put(choose, { ...piece, playing: true });
    return onPiece('playing', async () => {
      await takeOver();
      const sent = await playPlaylist({ piece, playlist: playable(change(choose)).playlists.find(item => item.id === list.id) });
      change(current => noteSent(current, sent));
      keepPlaying({ ...piece, playing: true, blackout: false }, { lookId: list.entries[0]?.lookId });
    });
  };
  // The maker sent a version after the one this piece holds. A piece nobody has reported on says nothing.
  const makerSent = reachable && Number.isInteger(artwork?.installedRevision) && Number(readOnly?.revision) > artwork.installedRevision;
  const arrived = () => {
    const edit = current => ({ ...resetLooks(project, current), playing: null });
    setEditing(false);
    void (blocked ? sendAway({ edit }) : put(edit));
  };
  const busy = sending || settingTime || Boolean(putting);

  // This piece started again after the last press here and sits on its first look:
  // its card was swapped, wiped or written where nobody could put things back. Once
  // for each start of the card, and only from what the account keeps.
  const carriedOn = useRef('');
  useEffect(() => {
    const record = set.resume;
    if (!reachable || !owner.read || !record || firstLight === 'intro' || puttingRef.current || keeping.current || carriedOn.current === piece.bootId) return;
    carriedOn.current = piece.bootId;
    const from = piece;
    void readStartedAt(from).then(async startedAt => {
      if (!live.current || pieceRef.current?.bootId !== from.bootId || puttingRef.current || !startedFresh(record, pieceRef.current, startedAt)) return;
      setSending(true);
      try { await carryOn(record, { say: true }); } finally { if (live.current) setSending(false); }
      if (live.current) void find({ quiet: true });
    });
    // Once for each start of the card.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reachable, piece?.bootId, owner.read, firstLight]);
  const startFresh = async () => {
    const start = resumed?.startFresh;
    if (!start || busy) return;
    setSending(true);
    setResumed({ sentence: `${artwork.name} starts fresh` });
    forgetPlaying();
    setOffHere(false);
    await start();
    if (!live.current) return;
    setSending(false);
    void find({ quiet: true });
  };

  const open = away || (reachable && !intro && !helping);
  const breathing = open && tab === 'breathe';

  if (!artwork) {
    return (
      <main className="screen piece-remote" data-testid="piece-remote" aria-label="Your piece">
        <header className="piece-remote-head">
          <a className="piece-icon" href="#screen=pieces" aria-label="Back to your pieces" title="Your pieces"><Back /></a>
          <h1>Your piece</h1>
        </header>
        <p className="piece-remote-empty" data-testid="piece-status">Choose a piece from Your pieces first.</p>
      </main>
    );
  }

  const home = guideNewHome(artwork.name);
  const percentNow = slider === null ? 0 : slider;
  return (
    <main ref={screenRef} className="screen piece-remote" data-testid="piece-remote" aria-label={artwork.name} data-found={reachable ? 'yes' : 'no'}>
      <header className="piece-remote-head">
        <a className="piece-icon" href="#screen=pieces" aria-label="Back to your pieces" title="Your pieces"><Back /></a>
        <h1>{artwork.name}</h1>
        {!away && <button type="button" className="piece-icon" aria-label="Look again" title="Look again"
          disabled={finding || busy} onClick={() => void find()}><IconRefresh size={18} /></button>}
        <a className="piece-icon" href="#screen=card&section=overview" data-testid="piece-settings"
          aria-label="Settings and updates" title="Settings and updates"><Gear /></a>
      </header>

      {!helping && <section className="piece-remote-stage" data-testid="piece-stage" aria-label={`${artwork.name}, as it looks now`}>
        {shapes.stage.length > 0 && breathing ? <BreatheStage points={shapes.stage} frameRef={breathe.frameRef} /> : shapes.stage.length > 0
          ? <GlowTile look={stage?.draw || drawPattern(SHAPE_ONLY_LOOK)} points={shapes.stage} live={Boolean(stage) && (!missing || away) && !(off && stage === selected)}
            dim={!stage || (missing && !away) || (off && stage === selected)} margin={0.14} light={hour || (stage && stage === selected ? dayNow : null)} className="piece-stage-glow" />
          : <span className="piece-stage-empty" aria-hidden="true" />}
        {(!missing || away) && !prePrompt && (
          <div className="piece-stage-words">
            {open && breathing && <p className="piece-stage-name" data-testid="piece-stage-name"><strong>Breathe</strong>{trying && <span className="owner-live">On your piece</span>}</p>}
            {open && stage && !breathing && (
              <p className="piece-stage-name" data-testid="piece-stage-name">
                <strong>{stage.name}</strong>
                {trying || (stage.selected && !off) ? <span className="owner-live">{trying ? 'On your piece' : 'Playing'}</span> : !off && <span>Preview</span>}
              </p>
            )}
            {!away && <p className="piece-remote-status" role="status" data-testid="piece-status">
              <span>{off ? `${status} · Lights off` : status}</span>
              {nowText && <span data-testid="piece-now">{` · ${nowText}`}</span>}
            </p>}
          </div>
        )}
      </section>}

      {open && !away && followsDay && piece.day?.on && !piece.day.known && (
        <div className="owner-head owner-actions">
          <button type="button" className="btn" data-testid="piece-set-time"
            title="Set this piece’s clock using the time on this device." data-tooltip="Set this piece’s clock using the time on this device."
            disabled={busy || finding} onClick={() => void setPieceTime(true)}>Set time from this device</button>
          {timeError && <p className="owner-note" role="alert" data-testid="piece-time-error">{timeError}</p>}
        </div>
      )}

      {open && (
        <nav className="owner-tabs" aria-label="Your piece">
          {(followsDay ? [...tabs.slice(0, 3), DAY_TAB, ...tabs.slice(3)] : tabs).map(([id, label]) => (
            <a key={label} href={ownerHash(id)} data-testid={`owner-tab-${id || 'looks'}`} aria-current={(tab === 'add' ? '' : tab) === id ? 'page' : undefined}>{label}</a>
          ))}
        </nav>
      )}

      {helping && (
        <DarkHelp key={helpStart} name={artwork.name} plug={artwork.plugNote || ''} shape={shape}
          answered={blocked || denied || prePrompt ? null : finding && !piece ? null : reachable} checking={finding} start={helpStart}
          report={helpInfo?.report || null} asksEmail={helpInfo ? !helpInfo.hasEmail : false} brownouts={weak?.brownouts || 0}
          lookLabel={blocked ? `Open ${artwork.name}` : 'Choose a look'} onEngage={() => setHelp(current => current || helpStart)}
          onFind={find} onNewWifi={() => setGuideView('wifi')} onTurnOn={() => send({ kind: 'power', on: true })}
          onChooseLook={() => {
            if (blocked) {
              if (!openPieceControls(ownPage.href)) window.open(ownPage.href, '_blank', 'noopener');
            } else if (!reachable) void find();
            closeHelp();
          }}
          onSend={sendHelp} onBackOn={cameBack} onNotNow={notNow} onClose={closeHelp}
          onDone={() => { if (reachable) closeHelp(); else window.location.hash = '#screen=pieces'; }} />
      )}

      {prePrompt && (
        <section className="guide-card guide-inline piece-card" data-testid="piece-find" data-state="find">
          <div className="guide-card-art"><GuideArt id={GUIDE_FIND.art} /></div>
          <div className="guide-card-copy">
            <h2>{GUIDE_FIND.headline}</h2>
            <p>{GUIDE_FIND.line}</p>
          </div>
          <div className="guide-card-actions">
            <button type="button" className="btn primary" data-testid="piece-find-primary"
              onClick={() => { allowedRef.current = true; void find(); }}>{GUIDE_FIND.button}</button>
          </div>
        </section>
      )}

      {newHome && (
        <section className="guide-card guide-inline piece-card" role="status" data-testid="piece-new-home">
          <div className="guide-card-art"><GuideArt id={home.art} /></div>
          <div className="guide-card-copy"><h2>{home.headline}</h2><p>{home.line}</p></div>
          <div className="guide-card-actions">
            <button type="button" className="btn primary" data-testid="piece-new-home-steps" onClick={() => setGuideView('wifi')}>{home.button}</button>
            <button type="button" className="btn" data-testid="piece-on-wifi" onClick={() => { setOnWifi('yes'); if (!blocked) void find(); }}>{home.quiet}</button>
          </div>
        </section>
      )}

      {notYet && (
        <NotFoundYet tried={typedHost.current} checking={finding} onLook={() => void findAfterWifi()} onSteps={() => setGuideView('wifi')}
          onAddress={host => void lookAt(host)} onDark={() => setHelp('restart')} />
      )}

      {denied && missing && !blocked && !helping && (
        <section className="guide-card guide-inline piece-card" role="status" data-testid="piece-status" data-blocked="no"
          data-state="denied">
          <div className="guide-card-art"><GuideArt id={GUIDE_SAME_WIFI.art} /></div>
          <div className="guide-card-copy">
            <h2>{GUIDE_SAME_WIFI.headline}</h2>
            <p>{GUIDE_SAME_WIFI.lineDenied}</p>
          </div>
          <div className="guide-card-actions">
            <button type="button" className="btn primary" data-testid="piece-try-again" onClick={() => { allowedRef.current = true; void find(); }}>{GUIDE_SAME_WIFI.button}</button>
            <button type="button" className="guide-quiet" data-testid="piece-new-wifi" onClick={() => setGuideView('wifi')}>{GUIDE_SAME_WIFI.quiet}</button>
            <button type="button" className="guide-quiet" data-testid="piece-is-dark" onClick={() => setHelp('restart')}>Is it dark?</button>
          </div>
        </section>
      )}

      {intro && (
        <section className="piece-first-light" data-testid="piece-first-light-card">
          <button type="button" className="btn primary piece-hero" data-testid="piece-first-light" disabled={sending}
            onClick={() => void turnOnLights()}>{GUIDE_FIRST_LIGHT.button}</button>
        </section>
      )}

      {open && tab === '' && <LooksHead count={tiles.length} editing={editing} canEdit={owner.ready} onEdit={() => setEditing(!editing)} />}
      {tiles.length > 0 && !intro && (open ? tab === '' && !editing : !helping || helpStart === 'off' && !help) && (
        <LooksGrid tiles={away ? tiles.map(tile => ({ ...tile, selected: tile.id === awayLook?.id })) : tiles} points={shapes.tile} disabled={(!reachable && !away) || busy} off={off}
          onChoose={tile => {
            if (away || tile.waiting) { setPutNote(''); setPreview(tile); return; }
            setPreview(null);
            if (!tile.selected || off) void send({ kind: 'look-id', lookId: tile.id });
          }} />
      )}
      {open && tab === '' && editing && (
        <LooksEdit {...{ project, set, change, drawOf, busy }} canReset={changed} points={shapes.tile} onArrived={arrived} />
      )}
      {open && tab === 'add' && (
        <LooksAdd {...{ project, set, change, capabilities }} points={shapes.tile} previewing={preview?.patternId || ''} onPreview={setPreview} />
      )}
      {open && tab === 'make' && owner.ready && (
        <OwnerMake {...{ project, set, change, itemId, busy, away }} piece={piece || lastHeld} name={artwork.name} points={shapes.tile} onStage={setMaking} onTrying={setTrying}
          onKept={id => { nextPreview.current = away ? id : ''; window.location.hash = ownerHash(); }} />
      )}
      {breathing && (
        <OwnerBreathe {...{ breathe, piece, project, compiledWiring, strips, busy }} name={artwork.name} choices={breatheChoices} onChoices={setBreatheChoices} onTrying={setTrying} />
      )}
      {open && tab === 'playlists' && owner.ready && (
        <OwnerPlaylists {...{ project, set, change, drawOf, itemId, busy }} points={shapes.tile} playingId={piece?.playing ? set.playing : null}
          pieceName={artwork.name} onPlay={list => void play(list)} />
      )}

      {open && tab === 'day' && followsDay && (
        <OwnerDay key={piece.cardId} {...{ piece, busy }} name={artwork.name} onReport={takeDay} onStage={setHour} />
      )}

      {open && !away && !editing && tab !== 'day' && (
        <div className="piece-help">
          {tab === ''
            ? <button type="button" className="guide-quiet" data-testid="piece-guide" onClick={() => setGuideView('menu')}>Guide</button>
            : tab !== 'breathe' && <button type="button" className="guide-quiet" data-testid="piece-show-how" onClick={() => openWalk(tab)}>Show me how</button>}
          {tab === '' && !off && <button type="button" className="guide-quiet" data-testid="piece-is-dark" onClick={() => setHelp('restart')}>Is it dark?</button>}
        </div>
      )}

      {away && (
        <OwnerAway name={artwork.name} step={putting ? STEP_WORDS[putting] || STEP_WORDS.checking : ''} note={putNote}
          look={awayLook}
          sends={tab === '' || tab === 'add'} pageHref={ownPage.href} looks={tab === '' && !editing}
          onPage={() => markGuideSeen(library.session)} onNewWifi={() => setGuideView('wifi')} onDark={() => setHelp('restart')}
          onSend={look => void sendAway({ look })} />
      )}

      {reachable && !intro && (!helping || helpStart === 'off' && !help) && (
      <div className="owner-foot">
      {/* Above the dock, so the first evening's way on is never under it. */}
      {firstLight === 'played' && open && tab === '' && !editing && (
        <div className="piece-more" data-testid="piece-more">
          <button type="button" className="btn" data-testid="piece-more-button" onClick={() => { setFirstLight('done'); setGuideView('menu'); }}>{GUIDE_MORE.button}</button>
          <button type="button" className="guide-quiet" data-testid="piece-more-close" onClick={() => setFirstLight('done')}>Not now</button>
        </div>
      )}
      {open && resumed && !putting && (
        <div className="owner-put" role="status" data-testid="piece-resumed">
          <p>{resumed.sentence}</p>
          {resumed.startFresh && <button type="button" className="guide-quiet" data-testid="piece-start-fresh" disabled={busy} onClick={() => void startFresh()}>Start fresh instead</button>}
        </div>
      )}
      {open && (putting || putNote || (['', 'add'].includes(tab) && (makerSent || (difference && !difference.same)))) && (
        <div className="owner-put" role="status" data-testid="owner-put" data-busy={putting ? 'yes' : undefined}>
          <p>{putting ? STEP_WORDS[putting] || STEP_WORDS.checking : putNote || (makerSent ? 'The maker sent something new.' : differenceWords(difference))}</p>
          {!putting && (makerSent || (difference && !difference.same)) && (
            <button type="button" className="btn primary" data-testid="owner-put-button" disabled={busy}
              onClick={() => void (preview?.id && preview.id === broughtId.current ? put(undefined, { ...piece, playing: false, currentLookId: preview.id }) : put())}>{putNote ? 'Try again' : `Put on ${artwork.name}`}</button>
          )}
        </div>
      )}
      <div className="piece-remote-dock" role="group" aria-label="Brightness, power and playing">
        <input ref={sliderRef} type="range" className="lw piece-brightness" min="0" max="100" step="1"
          data-testid="piece-brightness" aria-label="Brightness" disabled={!reachable || busy || slider === null}
          value={percentNow} style={{ '--fill': `${percentNow}%` }} onChange={event => setSlider(Number(event.target.value))} />
        <output className="piece-brightness-value" aria-hidden="true">{slider === null ? '' : `${percentNow}%`}</output>
        <button type="button" className="piece-icon piece-playpause" data-testid="piece-power"
          aria-label={off ? 'Turn lights on' : 'Turn lights off'} title={off ? 'Turn lights on' : 'Turn lights off'}
          aria-pressed={off} disabled={busy} onClick={() => void send({ kind: 'power', on: off })}>
          <IconPower size={20} />
        </button>
        <button type="button" className="piece-icon piece-playpause" data-testid="piece-playpause"
          aria-label={piece?.playing ? 'Stay' : 'Carry on'} title={piece?.playing ? 'Stay' : 'Carry on'}
          disabled={!reachable || busy}
          onClick={() => void send({ kind: 'playlist', verb: piece?.playing ? 'pause' : 'play' })}>
          {piece?.playing ? <IconPause size={20} /> : <IconPlay size={20} />}
        </button>
      </div>
      </div>
      )}
      {walk && open && owner.ready && (
        <OwnerGuide view={walk} current={artwork} points={shapes.tile} unchanged={walk === 'original' && !changed} onClose={closeWalk} onShow={showStep} />
      )}
      {guideView && <OwnerGuide view={guideView} pieces={guideChoices} blocked={blocked} current={artwork} points={shapes.tile} cardId={artwork.cardId || ''}
        finish={{ label: blocked ? 'Done' : `Find ${artwork.name}`, run: () => void findAfterWifi() }} onClose={() => setGuideView('')} onChoose={chooseTile} />}
      {/* The guide's pointer: on the looks, then on brightness. This browser cannot reach a piece: that page has its one button already. */}
      <GuidePointer steps={POINTER_STEPS} enabled={reachable && !blocked} />
    </main>
  );
}

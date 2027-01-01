// The cards the bottom bar shows, kept once for the bar, the top bar and Save to
// card, so all three name the same card. Contract: docs/cards-bar.md.
//
// Studio is linked to one card. The other cards on the bar are only read: a
// plain look at each, every half minute, while this page is in front and the
// browser already lets it reach the home network. Nothing here connects,
// pairs or writes, and it never raises the browser's permission question.
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { currentCardSwitch, subscribeCardSwitch } from '../lib/cardSwitch.js';
import { getCardLinkState } from '../lib/cardLink.js';
import { noteCardConnection, noteSeenCard, selectCardController } from '../lib/cardController.js';
import { useProject } from '../state/ProjectContext.jsx';
import { useOptionalCloudLibrary } from '../state/CloudLibraryContext.jsx';
import { usePlaceLinks } from '../components/projects/usePlaceLinks.js';
import { cardTabNames } from '../lib/cardDisplayName.js';
import { cardHomeNameVersion, deriveCardHomeName, subscribeCardHomeName } from '../lib/cardHomeName.js';
import { canPushDirectlyToCard } from '../lib/cardConnection.js';
import { readPersistedCardIdentity } from '../lib/cardIdentity.js';
import { isCardTransportConnected } from '../lib/cardConnectionFlow.js';
import { mergeAccountCards, pickerCardFromStatus, readCardPickerRecords } from '../lib/cardPicker.js';
import { wifiJoinPending } from '../lib/wifiJoinPending.js';
import { numberCards } from '../lib/cardNumbers.js';
import { applyCardTabPoll, cardTabHosts as hostsOf, cardTabRecords, createCardReadTurns, createCardTabStartup, deriveCardTabs, editedCardId, linkedCardGroups, scheduleFirstCardLook, startupTabKey, switchTargetKey, withSearchHost } from '../lib/cardTabs.js';
import { localNetworkAnswer } from '../lib/localNetworkPermission.js';
import { PLACE_TIMEOUT_MS, readCardTab, pieceFromReads } from '../lib/placeSession.js';
import { listProjectLibraryRecords } from '../lib/projectStorage.js';

export const CARD_LOOK_MS = 30000;
const PROBLEM_STATES = new Set(['wrong-card', 'target-mismatch', 'update-rolled-back', 'update-required', 'attention-required']);
const BUSY_STATES = new Set(['connecting', 'confirming', 'recovering', 'reconnecting', 'verifying', 'updating', 'update-recovering']);
const EMPTY = Object.freeze([]);

const CardTabsContext = createContext(null);
export const useCardTabs = () => useContext(CardTabsContext);

// A native modal makes the underlying screen and its open popovers inert for
// keyboard and pointer input while the link and the open design are changing.
function OpeningCard({ label }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog className="ct-opening" ref={ref} aria-label={label} onCancel={event => event.preventDefault()}>
      <span role="status" data-testid="card-opening">{label}</span>
    </dialog>
  );
}

const tabAnswer = piece => ({
  reachable: piece?.reachable === true, reason: piece?.reason, piece: piece?.reachable ? piece : null,
  ...(piece?.lookupAttempted && !piece.reachable && { failedLookup: piece }),
});

function startupSource(id) {
  const link = getCardLinkState();
  if (currentCardSwitch() || link.state !== 'connected-direct' || link.card?.id !== id
    || (link.expectedCard?.id && link.expectedCard.id !== id) || wifiJoinPending(link.readiness?.wifi)) return '';
  const target = switchTargetKey(link);
  return target && JSON.stringify([target, link.host, link.expectedCard?.pickerSelectionId]);
}

function directPiece(link) {
  if (!switchTargetKey(link) || link.state !== 'connected-direct' || link.transport !== 'direct'
    || link.missedPings || link.handoffCorrelation || link.readiness.ok === false
    || link.readiness.safeMode || link.readiness.provisionalSetup || link.readiness.wiringProbation?.active
    || (link.expectedCard?.id && link.expectedCard.id !== link.card.id)) return null;
  return pieceFromReads({ cardId: link.card.id }, link.host, link.readiness);
}

function sameInstallation(before, after) {
  return before?.reachable && before.exact && after?.reachable && after.exact
    && before.cardId && before.host && before.bootId && before.buildId && before.projectId && before.projectFingerprint && before.projectHead
    && Number.isSafeInteger(before.projectRevision) && before.projectRevision >= 0
    && ['cardId', 'host', 'bootId', 'buildId', 'projectId', 'projectRevision', 'projectFingerprint', 'projectHead']
      .every(field => before[field] === after[field]);
}

// A missed patterns reply still leaves a usable tab, but cannot replace
// the scheduled check. Older cards omit identity fields on that reply.
function completePoll(before, { piece, status, patterns }, station) {
  return sameInstallation(before, piece) && station?.exactWrites && station.id === piece.cardId
    && status.cardId === piece.cardId && status.bootId === piece.bootId
    && (status.ok === undefined || status.ok === true) && (status.errorCode === undefined || status.errorCode === 0)
    && status.knownGoodProject === true && status.commandReady === true && status.outputReady === true
    && !status.safeMode && !status.provisionalSetup && !status.wiringProbation?.active && !status.hasCandidate
    && (patterns?.ok === undefined || patterns.ok === true)
    && patterns?.currentId === (status.currentLookId || status.currentPatternId) && !piece.lookConflict
    && piece.looks.some(look => look.id === patterns.currentId)
    && ['cardId', 'bootId', 'projectId', 'projectRevision', 'projectFingerprint', 'projectHead']
      .every(field => patterns[field] === undefined || patterns[field] === piece[field]);
}

function useOtherCards(cards, liveId, searchRows, selectedId) {
  const turns = useMemo(createCardReadTurns, []);
  const [startup] = useState(() => createCardTabStartup(liveId ? '' : selectedId));
  const firstLook = useRef(null);
  const checkFirstNow = useCallback((press, tab) => {
    firstLook.current?.advance(press, tab, getCardLinkState(), document.visibilityState === 'visible');
  }, []);
  const followUp = useRef(null);
  const [answers, setAnswers] = useState({});
  const [checking, setChecking] = useState(true);
  const latestAnswers = useRef({});
  useEffect(() => {
    // Only display committed poll results. A setup at a new address can
    // supersede an outstanding poll, even when the physical ID is the same.
    for (const [cardId, answer] of Object.entries(answers)) {
      if (!answer.cached && answer !== latestAnswers.current[cardId]) {
        noteSeenCard(answer.piece || answer.failedLookup || { cardId, reachable: false });
      }
    }
    latestAnswers.current = answers;
  }, [answers]);
  const cardsRef = useRef([]);
  cardsRef.current = cards.map(record => {
    // Keep the exact object for applyCardTabPoll, even with a new route.
    const card = answers[record.id]?.joined || record;
    return { card, hosts: hostsOf(withSearchHost(card, searchRows)) };
  });
  const liveRef = useRef(liveId);
  liveRef.current = liveId;
  const round = useRef(0);
  // The setup page already met this exact empty card on Wi-Fi. Keep
  // that observation here, separate from the pairing and saved designs.
  const reportJoined = useCallback((row, status) => {
    if (!row?.noProject || !row.exactWrites || !row.host || row.id !== status?.cardId
      || !status.bootId || row.id === liveRef.current || wifiJoinPending(status.wifi)) return;
    const piece = pieceFromReads({ id: row.id, cardId: row.id }, row.host, status);
    if (!piece.reachable || piece.projectId) return;
    const joined = { ...row, hostname: '', label: cardsRef.current.find(({ card }) => card.id === row.id)?.card.label || row.label };
    setAnswers(now => ({ ...now, [row.id]: { ...tabAnswer(piece), joined } }));
  }, []);
  const look = useCallback(async first => {
    clearTimeout(followUp.current);
    const mine = ++round.current;
    const missedTwice = startup.begin(liveRef.current);
    const source = missedTwice && liveRef.current && startupSource(liveRef.current);
    const late = [];
    const others = cardsRef.current.filter(({ card, hosts }) => card.id !== liveRef.current && hosts.length);
    // The switch may have already scheduled the same poll when the link
    // changed. A timer for startup, another selection or a later list
    // change is independent, even if the same card is selected again.
    const scheduled = firstLook.current;
    const from = first?.opening && first.opening === scheduled?.opening && !scheduled.reset && scheduled.round === mine - 1
      && !missedTwice && first.opening.cardId === liveRef.current && document.visibilityState === 'visible'
      && sameInstallation(first.target, directPiece(getCardLinkState())) && directPiece(first.previous);
    const selected = from && from.cardId !== liveRef.current && others.some(row => row.card.id === from.cardId)
      && others.length === cardsRef.current.filter(row => row.card.id !== liveRef.current).length
      && startupSource(liveRef.current);
    if (!others.length || document.visibilityState === 'hidden'
      || (!canPushDirectlyToCard() && await localNetworkAnswer() !== 'granted')) {
      if (mine === round.current) setChecking(false);
      return;
    }
    if (mine !== round.current) return;
    const check = ({ card, hosts }, retryKey) => turns.check(async () => {
      const current = () => mine === round.current && card.id !== liveRef.current
        && (!retryKey || (document.visibilityState === 'visible' && source === startupSource(liveRef.current)
          && cardsRef.current.some(row => startupTabKey(row.card, row.hosts) === retryKey)));
      if (!current() || document.visibilityState === 'hidden') return;
      if (retryKey && !canPushDirectlyToCard() && (await localNetworkAnswer() !== 'granted' || !current())) return;
      const checkedAt = Date.now();
      const last = latestAnswers.current[card.id];
      const age = checkedAt - last?.poll?.checkedAt;
      const prior = selected && (card.id === from.cardId ? from : age >= 0 && age < CARD_LOOK_MS && !last.cached
        && last.poll.bootId === last.piece?.bootId && last.piece);
      const result = await readCardTab({ id: card.id, name: card.id, cardId: card.id }, { found: { [card.id]: hosts } });
      const { piece, status, noStatusReply } = result;
      if (!current()) return;
      if (!retryKey && first === true && missedTwice?.(card, hosts, noStatusReply)) {
        late.push({ card, hosts, key: startupTabKey(card, hosts) });
      }
      const station = piece.reachable && piece.exact && piece.bootId ? pickerCardFromStatus(piece.host, status) : null;
      const poll = { checkedAt, bootId: piece.bootId, station, missed: !piece.reachable };
      setAnswers(now => applyCardTabPoll(now, card, { ...tabAnswer(piece), poll }));
      // A second address may still be answering behind the first result.
      return prior && hosts.length === 1 && hosts[0] === piece.host && completePoll(prior, result, station);
    });
    const checked = await Promise.all(others.map(row => check(row)));
    if (mine !== round.current) return;
    if (selected && scheduled === firstLook.current && document.visibilityState === 'visible' && first.current()
      && selected === startupSource(liveRef.current) && sameInstallation(first.target, directPiece(getCardLinkState()))
      && checked.every(Boolean)
      && others.every(({ card, hosts }) => cardsRef.current.some(row => row.card === card
        && JSON.stringify(row.hosts) === JSON.stringify(hosts)))) scheduled.cancel();
    setChecking(false);
    // This is an observation only. Finish the first check (and any waiting
    // press) normally and leave the regular half-minute interval in place.
    if (source && late.length) followUp.current = setTimeout(() => {
      if (mine !== round.current) return;
      for (const row of late) void check(row, row.key);
    }, PLACE_TIMEOUT_MS);
  }, [startup, turns]);
  // Asked again when the list or the linked card changes: the card just left is
  // the one a person looks at next.
  const key = `${liveId}|${cards.map(card => `${card.id}@${hostsOf(withSearchHost(card, searchRows)).join(',')}`).join('|')}`;
  // Install the timer and listener with the visible tabs so a foreground
  // event at first paint can cancel the new list's scheduled lookup.
  useLayoutEffect(() => {
    setChecking(true);
    const first = scheduleFirstCardLook(look);
    const opening = currentCardSwitch();
    firstLook.current = { ...first, round: round.current, reset: opening && firstLook.current?.opening === opening,
      opening: opening?.cardId === liveRef.current ? opening : null };
    let timer = setInterval(look, CARD_LOOK_MS);
    const onFront = () => {
      if (document.visibilityState !== 'visible') return;
      // A foreground check replaces the next scheduled check. Keep the
      // immediate fresh read, even if an older answer is still on its way.
      first.cancel();
      clearInterval(timer);
      timer = setInterval(look, CARD_LOOK_MS);
      void look();
    };
    document.addEventListener('visibilitychange', onFront);
    return () => { round.current += 1; first.cancel(); clearTimeout(followUp.current); clearInterval(timer); document.removeEventListener('visibilitychange', onFront); };
  }, [key, look]);
  // The card Studio was linked to a moment ago has not gone anywhere.
  const before = useRef({ id: '', connected: false });
  const left = useCallback((id, connected, readiness, host) => {
    const was = before.current;
    if (was.id && was.connected && was.id !== id) {
      // Keep the actual project and boot through the first background poll.
      const piece = was.readiness ? pieceFromReads({ id: was.id, cardId: was.id }, was.host, was.readiness) : null;
      setAnswers(now => ({ ...now, [was.id]: piece ? { ...tabAnswer(piece), cached: true } : { reachable: true, piece, cached: true } }));
    }
    before.current = { id, connected, readiness, host };
  }, []);
  return { answers, checking, look, checkFirstNow, left, reportJoined, runSweepBatch: turns.batch };
}

export function CardTabsProvider({ link, lifecycle, blackout = false, enabled = true, children }) {
  const opening = useSyncExternalStore(subscribeCardSwitch, currentCardSwitch, currentCardSwitch);
  const { projectId, projectName, cardBinding, projectReplacementPending } = useProject();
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
  const readiness = link?.readiness?.cardId === liveId ? link.readiness : null;
  const wifiPending = wifiJoinPending(readiness?.wifi);
  const connected = isCardTransportConnected(link) && !wifiPending;
  useLayoutEffect(() => {
    selectCardController(connected && enabled && !opening ? link : null);
    if (enabled && !opening) noteCardConnection(link);
  }, [connected, enabled, opening, link]);
  useLayoutEffect(() => () => selectCardController(null), []);

  const [searchRows, setSearchRows] = useState(EMPTY);
  const records = useMemo(() => (enabled ? cardTabRecords(mergeAccountCards(readCardPickerRecords(), accountCards), artworks) : EMPTY),
    // `names`, `version` and the link's id stand for changes in this browser's own storage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enabled, accountCards, artworks, liveId, connected, names, version]);
  const { answers, checking, look, checkFirstNow, left, reportJoined, runSweepBatch } = useOtherCards(records, connected ? liveId : '', searchRows, liveId);
  // Carry the previous card's checked name into its tab before the first
  // paint after a switch. The next Wi-Fi answer replaces this observation.
  useLayoutEffect(() => { left(liveId, connected, readiness, link?.host); }, [left, liveId, connected, readiness, link?.host]);

  const recent = cloud?.recentBrowserProjects;
  const memory = useMemo(() => ({ cloudProjects, artworks, accountCards, browserRecords: recent || listProjectLibraryRecords() }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cloudProjects, artworks, accountCards, recent, projectId, projectName, liveId, version]);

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
  const verifiedCard = Boolean(connected && link.card?.id === liveId && readiness?.bootId
    && readiness.bootId === link.validatedBootId);
  const verified = verifiedCard && (!readiness.piece?.id || readiness.piece.id === heldId);
  const restarting = Boolean(!connected && liveId && link?.card?.id === liveId
    && (!link.expectedCard?.id || link.expectedCard.id === liveId)
    && link.state === 'revalidating' && ['card-restarting', 'card-restarted'].includes(link.reason)
    && link.plannedRestartUntil > Date.now());
  const { ownName: liveName = '', cardNameCleared: liveNameCleared = false } = verifiedCard ? deriveCardHomeName({ link }) : {};

  const tabs = useMemo(() => {
    const ids = records.map(record => record.id);
    // The account's own order first, so two browsers of one person agree.
    const met = [...accountCards].sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || ''))).map(row => row.cardId);
    const all = [...met, ...ids, liveId].filter(Boolean);
    const numbers = numberCards(all);
    const { words, nameFor } = cardTabNames({ records, accountCards, liveId, liveName, liveNameCleared, answers });
    return deriveCardTabs({
      records, answers, searchRows, checking, numbers, words, memory,
      groups: linkedCardGroups(JSON.parse(linkKey), artworks),
      live: liveId ? { id: liveId, dot, wifiPending, verified, restarting, status: connected ? 'Connected' : dot === 'busy' ? 'Connecting' : 'Not connected', ...(heldId === undefined ? {} : { projectId: heldId, projectName: heldName }) } : null,
      nameFor,
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [records, answers, searchRows, checking, accountCards, artworks, memory, liveId, liveName, liveNameCleared, connected, wifiPending, dot, heldId, heldName, verified, restarting, linkKey, names]);

  const remoteId = cloud?.activeRemoteProject?.id || '';
  const editedId = useMemo(() => editedCardId({
    project: { id: projectId, cardBinding }, tabs, liveId: connected ? liveId : '', memory, remoteId,
  }), [projectId, cardBinding, tabs, connected, liveId, memory, remoteId]);

  const value = useMemo(() => {
    const edited = tabs.find(tab => tab.id === editedId) || null;
    return { tabs, edited, liveId, connected, switchingCard: Boolean(opening), look, checkFirstNow, refresh, reportJoined, setSearchRows, runSweepBatch, artworks, linkOf: placeLinks.linkOf, saveLink: placeLinks.save };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabs, editedId, liveId, connected, opening, look, checkFirstNow, refresh, reportJoined, runSweepBatch, artworks, linkKey, placeLinks.save]);
  return (
    <CardTabsContext.Provider value={value}>
      {children}
      {opening && !projectReplacementPending && <OpeningCard label={opening.label} />}
    </CardTabsContext.Provider>
  );
}

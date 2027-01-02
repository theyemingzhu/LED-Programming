// The cards on the bottom bar. One tab is one card; the bright one with the
// pencil holds the layout being edited. A press on another tab switches to it,
// like a tab in a browser; nothing is written to a card. A press on the edited
// tab, the small arrow, or a right-click opens that card's menu.
// Contract: docs/cards-bar.md.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { isCardTransportConnected } from '../../lib/cardConnectionFlow.js';
import { cardIdAtHand, getCardLinkState } from '../../lib/cardLink.js';
import { currentCardSwitch } from '../../lib/cardSwitch.js';
import { beginCardAction, finishCardAction, noteCardAction } from '../../lib/cardActionTrail.js';
import { cardFooterNeedsSave } from '../../lib/cardLifecycle.js';
import { checkingJoinedPieceId, subscribePieceSetup } from '../../lib/pieceSetup.js';
import { cardTabWidth, checkedCardTab, fitCardTabs, switchTargetKey, visibleEditedCardId, waitForCardTab } from '../../lib/cardTabs.js';
import { useProject } from '../../state/ProjectContext.jsx';
import { ControllerMenu } from './ControllerMenu.jsx';
import { controllerMenuScope, controllerRows, hasControllerRows, subscribeCardControllers } from '../../lib/cardController.js';
import { CHIP_FRESH_MS, chipFirmware } from '../../lib/cardChipFirmware.js';
import { useLiveStreamFollowing, useLiveStreamOwner } from '../layout/hooks/useLiveFrameStream.js';
import { CARD_LOOK_MS, useCardTabs } from '../../v3/CardTabsContext.jsx';
import { linkToCard, useFoundCard } from '../../v3/useFoundCard.js';
import { useLiveCardMenu } from '../../v3/useLiveCardMenu.js';
import { CardStatusControl } from './CardStatusControl.jsx';
import { CardTabMenu } from './CardTabMenu.jsx';
import { useDismiss, usePlaceAbove } from './useBarPopover.js';
import './card-tabs.css';

const PENCIL = <svg className="ct-pencil" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 13l.7-2.900 7.200-7.200 2.200 2.200-7.200 7.200zM9.600 4.200l2.200 2.200"/></svg>;
const LINKED = <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6.800 9.200l2.400-2.400M7.400 4.800l1.400-1.400a2.700 2.700 0 0 1 3.800 3.800L11.200 8.600M8.600 11.200l-1.400 1.400a2.700 2.700 0 0 1-3.800-3.800l1.400-1.400"/></svg>;
const PLUS = <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.500v9M3.500 8h9"/></svg>;
const ARROW = <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.500 10L8 6.500 11.500 10"/></svg>;
export const OPEN_CARD_MENU = 'lw-open-card-menu';

/** What the connected card says in one word, and whether it asks for a press of its own. */
export function liveCardStatus({ lifecycle, surface, savePending = false, connectionOnly = false, restoring = false, blackout = false }) {
  const writesNow = !connectionOnly && !lifecycle?.installedControlsReady && ['length-mismatch', 'content-mismatch'].includes(lifecycle?.state);
  const needsSave = !connectionOnly && (cardFooterNeedsSave(lifecycle) || writesNow || savePending);
  const looking = restoring && lifecycle?.state === 'disconnected';
  const word = savePending && !connectionOnly ? 'Saving to card' : looking ? 'Connecting'
    : connectionOnly && cardFooterNeedsSave(lifecycle) ? 'Connected' : lifecycle?.label || 'Not connected';
  const lightsOff = word === 'Connected' && blackout;
  // Everything else is a press with a name of its own, shown beside the tab.
  const quiet = !needsSave && !lightsOff && ['card-control', 'connection-center'].includes(surface);
  return { word, quiet };
}

function CardTab({ tab, live, edited, editingNote, streaming, open, installed, badge, action, switches, switching, onPress, onMenu, tabRef }) {
  const connected = tab.dot === 'on' || tab.dot === 'problem';
  const word = (action || live?.quiet) && !tab.wifiPending && !tab.restarting ? live.word : tab.status;
  // The paired card on its way back, before the link itself says so.
  const connecting = tab.dot === 'off' && live?.quiet && live.word === 'Connecting';
  // The tab is announced as the card, what is on it, and whether it answers.
  const name = [tab.displayName, tab.linkedOnly ? `Linked to ${tab.piece}` : tab.piece, word].filter(Boolean).join(' · ');
  const pieceStatus = tab.linkedOnly ? ` Linked to ${tab.piece}. Studio has not verified what it plays.`
    : tab.piece ? ` ${tab.piece} is on it.` : tab.empty ? ' Nothing is on it yet.' : '';
  const editStatus = edited ? editingNote : switches && tab.piece ? `Press to edit ${tab.piece}.` : '';
  const status = tab.isLive && live?.quiet ? { 'data-lifecycle-state': live.state, 'data-needs-save': 'false' } : null;
  const chip = tab.isLive && (connected || live?.tooOld);
  const testId = chip ? 'card-project-chip' : status ? 'card-link-status' : 'card-tab';
  return (
    <span className={`ct-tab${edited ? ' is-edited' : ''}${open ? ' is-open' : ''}`} data-card={tab.id} data-dot={switching || connecting ? 'busy' : tab.dot} data-edited={edited || undefined}
      onContextMenu={event => { event.preventDefault(); onMenu(); }}>
      <button ref={tabRef} type="button" className="ct-main" data-testid={testId} {...(chip ? null : status)}
        data-needs-you={live?.needsYou || undefined} data-following={streaming || undefined}
        aria-label={name} aria-current={edited ? 'true' : undefined} aria-busy={switching || undefined} {...(switches ? null : { 'aria-haspopup': 'dialog', 'aria-expanded': open })}
        title={`${tab.displayName}: ${word}.${pieceStatus}${editStatus ? ` ${editStatus}` : ''}`}
        onClick={onPress}>
        {chip && status
          ? <span className="ct-status" role="img" aria-label={name} data-testid="card-link-status" {...status}><i className="ct-dot" aria-hidden="true" /><span className="sr-only">{word}</span></span>
          : <><i className="ct-dot" aria-hidden="true" /><span className="sr-only">{word}</span></>}
        <span className="ct-tab-copy">
          <span className={action ? 'ct-name card-status-name' : 'ct-name'}>{tab.displayName}</span>
          {tab.piece && <span className="ct-piece">{tab.piece}</span>}
          {tab.restarting && <span className="ct-piece" aria-hidden="true">Restarting…</span>}
          {streaming && <span className="ct-live">Following</span>}
          {edited && PENCIL}
        </span>
        {installed && <span className="ct-firmware" data-testid="card-chip-firmware"
          title={['Firmware', installed.version, installed.build && 'build ' + installed.build].filter(Boolean).join(' ')}>
          {installed.version && <span>v{installed.version}</span>}
          {installed.build && <span>{installed.version ? ' · ' : 'Build '}{installed.build}</span>}
        </span>}
      </button>
      {badge}
      {action}
      {switches && <button type="button" className="ct-arrow" data-testid="card-tab-menu" aria-label={`${tab.displayName} menu`} title={`${tab.displayName} menu`} aria-haspopup="dialog" aria-expanded={open} onClick={onMenu}>{ARROW}</button>}
    </span>
  );
}

function MoreCards({ tabs, onPick, edited, away }) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef(null);
  const popRef = useRef(null);
  const close = useCallback(refocus => { setOpen(false); if (refocus) anchorRef.current?.focus(); }, []);
  const place = usePlaceAbove(anchorRef, open);
  useDismiss({ open, popRef, anchorRef, onClose: close });
  return (
    <>
      <button ref={anchorRef} type="button" className="ct-more" data-testid="card-tabs-more" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(value => !value)}>{tabs.length} more</button>
      {open && createPortal(
        <div ref={popRef} className="card-summary ct-list" role="dialog" aria-label="More cards" style={place || undefined}>
          {tabs.map(tab => (
            <button key={tab.id} type="button" data-dot={tab.dot} title={[tab.displayName, tab.piece].filter(Boolean).join(' · ')} onClick={() => { close(false); onPick(tab.id); }}>
              <i className="ct-dot" aria-hidden="true" /><strong>{tab.displayName}</strong>
              <span>{away.has(tab.id) ? 'Not connected here' : tab.piece}</span>
              {edited === tab.id && PENCIL}<span className="sr-only">{tab.status}</span>
            </button>
          ))}
        </div>, document.body)}
    </>
  );
}

// Beside the tabs, for what is not there yet. The connected card stays as it is.
function AddMenu({ onFindCard, onNewLayout }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const anchorRef = useRef(null);
  const popRef = useRef(null);
  const close = useCallback(refocus => { setOpen(false); if (refocus) anchorRef.current?.focus(); }, []);
  const place = usePlaceAbove(anchorRef, open);
  useDismiss({ open, popRef, anchorRef, onClose: close });
  useEffect(() => { if (open) popRef.current?.querySelector('button')?.focus(); }, [open]);
  const go = then => { close(true); then(); };
  const start = async () => {
    setBusy(true);
    let result;
    try { result = await onNewLayout(); } catch { result = { ok: false }; }
    setBusy(false);
    if (result?.ok || result?.reason === 'cancelled') close(false);
    else setMessage(result?.message || 'The new layout did not start. Nothing was changed.');
  };
  return (
    <>
      <button ref={anchorRef} type="button" className="ct-add" data-testid="card-tabs-add" aria-label="Add new" title="Add new" aria-haspopup="dialog" aria-expanded={open} onClick={() => { setMessage(''); setOpen(value => !value); }}>{PLUS}</button>
      {open && createPortal(
        <div ref={popRef} className="card-summary ct-list ct-adds" role="dialog" aria-label="Add new" style={place || undefined}>
          <button type="button" data-testid="card-tabs-find" onClick={() => go(onFindCard)}><span><strong>Connect a new card</strong>On this Wi-Fi or on a USB cable</span></button>
          <button type="button" data-testid="card-tabs-new-layout" disabled={busy} onClick={start}><span><strong>{busy ? 'Saving the open one…' : 'New layout'}</strong>The open one is saved first</span></button>
          {message && <p className="cs-message" role="status">{message}</p>}
        </div>, document.body)}
    </>
  );
}

export function CardTabs({
  link, lifecycle, session, surface, dialogOpen = false, onOpenCardControl, atFirmwareVerification, savePending, connectionOnly,
  restoring, blackout, onRecoverLights, recoveryPending,
  firmwareStatus, firmwareRelease = null, firmwareBadge, onReviewFirmware, summary = {}, onFindCard, actions = {},
}) {
  const { tabs, edited, liveId, connected, switchingCard, look, checkFirstNow } = useCardTabs();
  const streamOwner = useLiveStreamOwner();
  const following = useLiveStreamFollowing(connected && streamOwner && !switchingCard ? liveId : '');
  const [openId, setOpenId] = useState('');
  const [fromBar, setFromBar] = useState(false);
  const [firstStep, setFirstStep] = useState('');
  const anchors = useRef(new Map());
  const anchorRef = useRef(null);
  const boxRef = useRef(null);
  const [width, setWidth] = useState(Infinity);
  const menuId = useId();
  const { openPiece, newLayout } = useFoundCard();
  const { readProjectLifecycle, isProjectLifecycleMarkerCurrent } = useProject();
  const [switchingId, setSwitchingId] = useState('');
  const [waiting, setWaiting] = useState(null);
  const [notice, setNotice] = useState('');
  const status = liveCardStatus({ lifecycle, surface, savePending, connectionOnly, restoring, blackout });
  const liveMenu = useLiveCardMenu({ link, firmwareStatus, summary, open: Boolean(openId) && openId === liveId });
  const openCard = useCallback((id, step = '') => {
    setFromBar(anchors.current.has(id));
    anchorRef.current = anchors.current.get(id) || boxRef.current;
    setFirstStep(step); setNotice(''); setOpenId(id);
  }, []);
  const close = useCallback((refocus = false) => { setOpenId(''); if (refocus) anchorRef.current?.focus(); }, []);

  // Save to card asks here before it puts a layout on a card that plays another one.
  useEffect(() => {
    const onAsk = event => openCard(event.detail.cardId, event.detail.step);
    window.addEventListener(OPEN_CARD_MENU, onAsk);
    return () => window.removeEventListener(OPEN_CARD_MENU, onAsk);
  }, [openCard]);

  // The Card screens open the connected card's menu by themselves for an update.
  const { shouldAutoOpen, markAutoOpened, mayStay } = liveMenu;
  const [autoOpened, setAutoOpened] = useState(false);
  useEffect(() => {
    if (!shouldAutoOpen || openId) return;
    markAutoOpened();
    setAutoOpened(true);
    openCard(liveId);
  }, [shouldAutoOpen, openId, markAutoOpened, openCard, liveId]);
  useEffect(() => {
    if (!autoOpened) return;
    if (!openId) setAutoOpened(false);
    else if (!mayStay) close(false);
  }, [autoOpened, openId, mayStay, close]);

  useLayoutEffect(() => {
    const node = boxRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const live = tabs.find(tab => tab.isLive);
  const joiningId = useSyncExternalStore(subscribePieceSetup, checkingJoinedPieceId, checkingJoinedPieceId);
  const checkingWifi = joiningId && surface === 'setup' && lifecycle?.state === 'disconnected'
    && !connected && !savePending && !switchingCard && (!liveId || liveId === joiningId);
  const seen = useSyncExternalStore(subscribeCardControllers, hasControllerRows, hasControllerRows);
  const controlTarget = connected && !switchingCard && live && link.card?.id === live.id
    && link.readiness?.cardId === live.id && link.readiness.bootId && !link.requiresStableRevalidation;
  const showController = controlTarget || (seen && !switchingCard);
  const pencil = visibleEditedCardId(edited?.id, connected ? liveId : '', globalThis.location?.hash);
  // The pencil identifies a target by project ID. Only the live session can
  // confirm that the open copy matches the one installed on that card.
  const editingNote = !edited || session.draft.relationship === 'none' ? ''
    : !edited.isLive || !connected || !session.capabilities.draftEdit ? 'You are editing a draft in Studio.'
    : session.draft.partial ? 'You are editing a partial copy.' : 'You are editing it.';
  const controllerWidth = !showController && !seen ? 0 : width < 540 ? 28 : 84;
  // This is presentation only: the regular checks continue for every card.
  // A remembered account alone isn't a reason to hide a first or pending reply.
  const away = new Set(tabs.filter(tab => connected && tab.record?.fromAccount === true
    && tab.poll?.missed && tab.dot === 'off' && !tab.answer && tab.group == null && !tab.linkedOnly
    && !tab.isLive && !tab.firstCheck && !tab.wifiPending && !tab.restarting
    && ![liveId, edited?.id, fromBar && openId, joiningId, switchingId, waiting?.id].includes(tab.id)).map(tab => tab.id));
  const candidates = tabs.filter(tab => !away.has(tab.id));
  const room = width - controllerWidth - (onFindCard ? 30 : 0) - (status.quiet ? 0 : 130) - (away.size ? 64 : 0);
  // Share the remaining space before any project titles arrive. A late
  // answer must not move the other tabs, Control or Add under a finger.
  const baseWidth = candidates.reduce((total, tab) => total + cardTabWidth(tab), 0);
  const titleSpace = Math.min(144, Math.max(0, room - baseWidth) / Math.max(1, candidates.length));
  const tabWidth = tab => cardTabWidth(tab, titleSpace);
  const { shown } = fitCardTabs(candidates, {
    width: room, compact: width < 480, tabWidth, moreWidth: away.size ? 0 : 64,
    keep: [edited?.id, liveId], connectedId: connected ? liveId : '',
  });
  const hidden = tabs.filter(tab => !shown.includes(tab));
  const tightPair = width < 480 && shown.length === 2 && (hidden.length > 0 || room < 232);
  // A card opened from "N more" has no tab of its own to hang the menu on.
  const open = tabs.find(tab => tab.id === openId);
  // Expire displayed readings even if the next ordinary status poll hasn't
  // answered. This timer never requests a reading or starts a connection.
  const [, age] = useState(0);
  const now = Date.now();
  const readings = seen ? controllerRows() : [];
  const ages = [...readings.map(row => row.ageMs), ...tabs.map(tab => now - tab.poll?.checkedAt)];
  const oldest = Math.max(...ages.filter(ms => ms >= 0 && ms <= CHIP_FRESH_MS));
  useEffect(() => {
    if (!Number.isFinite(oldest)) return;
    const timer = setTimeout(() => age(value => value + 1), CHIP_FRESH_MS - oldest + 1);
    return () => clearTimeout(timer);
  }, [oldest]);
  const firmwareFor = (tab, row = readings.find(item => item.id === tab.id)) => {
    const info = chipFirmware(tab, link, firmwareRelease, Date.now(), row);
    if (!info?.update) return info;
    const update = Boolean(onReviewFirmware && !savePending && !switchingCard && !switchingId && !waiting
      && firmwareStatus?.state !== 'pending' && (tab.isLive ? firmwareStatus?.actionable : actions.manage));
    return { ...info, update };
  };
  const reviewing = useRef(null);
  useLayoutEffect(() => () => reviewing.current?.abort(), []);
  const reviewFirmware = async tab => {
    const expected = firmwareFor(tab, controllerRows().find(row => row.id === tab.id));
    if (!expected?.update || reviewing.current || currentCardSwitch()) return;
    close(false);
    const action = new AbortController();
    reviewing.current = action;
    const cancel = () => action.abort();
    const route = window.location.hash;
    const events = ['pointerdown', 'keydown', 'hashchange', 'visibilitychange'];
    for (const event of events) window.addEventListener(event, cancel, true);
    let failure = 'The card changed or stopped answering. Check the card before reviewing its update.';
    try {
      // The normal picker checks the physical ID and the observed installation
      // before selecting it. Keep the open project and never request control.
      const result = tab.isLive ? { ok: true } : await linkToCard(tab.record, {
        signal: action.signal, expectedProject: tab.answer,
      }).catch(() => null);
      if (action.signal.aborted || currentCardSwitch() || window.location.hash !== route) return;
      const current = getCardLinkState();
      const row = controllerRows().find(item => item.id === tab.id);
      const checked = chipFirmware({ ...tab, isLive: true }, current, firmwareRelease, Date.now(), row);
      if (result?.ok && checked?.update && checked.bootId === expected.bootId && checked.buildId === expected.buildId
        && checked.build === expected.build && checked.version === expected.version
        && (tab.isLive ? link.host === current.host && switchTargetKey(link) === switchTargetKey(current) : current.host === tab.answer.host)) {
        onReviewFirmware(tab.id);
        return;
      }
      if (result?.message) failure = result.message;
    } finally {
      for (const event of events) window.removeEventListener(event, cancel, true);
      reviewing.current = null;
    }
    openCard(tab.id);
    setNotice(failure);
  };
  const badge = tab => tab.isLive
    ? firmwareBadge?.({ allowUpdate: firmwareFor(tab)?.update, onReview: () => reviewFirmware(tab) })
    : firmwareFor(tab)?.update && <button type="button" className="ct-update" data-testid="card-tab-update"
      aria-label={`Update ready for ${tab.displayName}`} title={`Review update for ${tab.displayName}`}
      onClick={() => reviewFirmware(tab)}>Update</button>;

  const openMenu = tab => {
    if (openId === tab.id) { close(false); return; }
    setAutoOpened(false);
    openCard(tab.id);
    if (tab.wifiPending) void look();
  };
  // Only a card that answers and holds a layout can be switched to in one press.
  // The connected one too, when something else is open, like a new layout; a
  // layout that only the card holds is a choice, and its menu asks.
  const switches = tab => Boolean(actions.manage) && edited?.id !== tab.id && tab.dot === 'on' && Boolean(tab.piece) && !tab.empty
    && (!tab.isLive || (connected && Boolean(tab.saved?.item)));
  const canWait = tab => tab.firstCheck && actions.manage && connected && !switchingCard && edited?.id !== tab.id;
  // The press closure still describes the previous editor. Settle the
  // diagnostic from the committed session without delaying the switch.
  const reporting = useRef(null);
  const [opened, setOpened] = useState(null);
  const cancelReport = useCallback(() => {
    if (reporting.current) finishCardAction(reporting.current, 'cancelled', { code: 'superseded' });
    reporting.current = null;
  }, []);
  useLayoutEffect(() => cancelReport, [cancelReport]);
  const beginSwitch = tab => {
    cancelReport();
    reporting.current = beginCardAction('switch', { screen: 'cards', cardId: tab.id });
    return reporting.current;
  };
  useEffect(() => {
    if (!opened || reporting.current !== opened.actionId) return;
    const current = opened.target === switchTargetKey(getCardLinkState()) && isProjectLifecycleMarkerCurrent(opened.marker);
    const ready = opened.target === switchTargetKey(link) && session.observation.freshness === 'current';
    const matches = ready && session.capabilities.draftEdit;
    // An exact layout can acquire its reverified installation in the
    // shell's first effect. Allow that commit once, even without a poll.
    if (current && !matches && !opened.checked) {
      setOpened({ ...opened, checked: true });
      return;
    }
    reporting.current = null;
    if (current && matches) opened.confirm();
    if (!current || !ready) finishCardAction(opened.actionId, 'cancelled', { code: 'superseded' });
    else finishCardAction(opened.actionId, matches ? 'ok' : 'draft', {
      ...opened.details, ...(!matches && opened.tabView), code: matches ? 'opened' : session.draft.relationship === 'differs' ? 'mismatch' : 'unverified',
    });
    setOpened(null);
  }, [opened, link, session, isProjectLifecycleMarkerCurrent]);
  const press = async (tab, waitingId) => {
    if (switchingId) return;
    const choice = canWait(tab) && waitForCardTab(tab, getCardLinkState());
    if (choice) {
      close(false);
      const actionId = beginSwitch(tab);
      noteCardAction(actionId, 'waiting', { cardId: tab.id });
      setWaiting({ ...choice, actionId });
      checkFirstNow(choice, tab);
      return;
    }
    if (!switches(tab)) { openMenu(tab); return; }
    const actionId = waitingId ?? beginSwitch(tab);
    close(false);
    setSwitchingId(tab.id);
    let failure = '';
    let switched;
    try {
      const tabView = {};
      const pending = openPiece(tab.record, { preferInstalled: true, tabView });
      const opening = currentCardSwitch();
      const result = await pending;
      const now = getCardLinkState();
      const reading = now.readiness;
      const target = switchTargetKey(now);
      if (result?.ok && reporting.current === actionId && now.card?.id === tab.id && target) {
        const { generation, editedRevision } = readProjectLifecycle();
        const marker = { generation, revision: editedRevision };
        // Start the normal poll immediately. Only a verified editor commit
        // may let its answer stand in for the still-pending first poll.
        let confirmed = false;
        if (!waitingId && opening?.cardId === tab.id && tab.poll && !tab.poll.missed && tab.poll.bootId === tab.answer?.bootId) {
          switched = { opening, previous: link, target: tab.answer, current: () => confirmed
            && isProjectLifecycleMarkerCurrent(marker) && target === switchTargetKey(getCardLinkState())
            && Date.now() >= tab.poll.checkedAt && Date.now() - tab.poll.checkedAt < CARD_LOOK_MS };
        }
        setOpened({ actionId, target, marker, tabView, confirm: () => { confirmed = true; },
          details: { bootId: reading.bootId, projectId: reading.projectId, revision: reading.projectRevision, transport: now.transport } });
      } else if (result?.ok || result?.reason === 'cancelled') {
        finishCardAction(actionId, 'cancelled', { code: 'superseded' });
      } else finishCardAction(actionId, 'failed', { code: result?.reason === 'card-project-mismatch' ? 'mismatch' : 'unavailable' });
      if (!result?.ok) failure = result?.message || `${tab.piece} did not open. Nothing was changed.`;
    } catch (error) {
      finishCardAction(actionId, 'failed', { code: 'unavailable' });
      failure = error?.message || `${tab.piece} did not open. Nothing was changed.`;
    }
    setSwitchingId('');
    void look(switched);
    // Its menu says what went wrong and what can be done about it.
    if (failure) { openCard(tab.id); setNotice(failure); }
  };
  // The next gesture owns the screen. Never let a late poll steal it from
  // the menu, a different tab, or a different page.
  useLayoutEffect(() => {
    if (!waiting) return;
    const cancel = () => {
      finishCardAction(waiting.actionId, 'cancelled', { code: 'superseded' });
      setWaiting(null);
    };
    const events = ['pointerdown', 'keydown', 'hashchange', 'visibilitychange'];
    const timer = setTimeout(cancel, Math.max(0, waiting.until - performance.now()));
    events.forEach(name => window.addEventListener(name, cancel, true));
    return () => {
      clearTimeout(timer);
      events.forEach(name => window.removeEventListener(name, cancel, true));
    };
  }, [waiting]);
  useLayoutEffect(() => {
    if (!waiting) return;
    const tab = tabs.find(item => item.id === waiting.id);
    const next = !connected || !actions.manage || switchingCard || switchingId || openId || edited?.id === waiting.id
      ? 'cancel' : checkedCardTab(waiting, tab, getCardLinkState());
    if (next === 'wait') return;
    setWaiting(null);
    if (next === 'switch' && switches(tab)) void press(tab, waiting.actionId);
    else if (next !== 'cancel') {
      finishCardAction(waiting.actionId, 'blocked', { code: 'not-ready' });
      openCard(tab.id);
    } else finishCardAction(waiting.actionId, 'cancelled', { code: 'superseded' });
  });
  // One physical card, one tab. Keep its name as the menu button and put
  // setup/recovery alongside it only when that card actually answered.
  const setup = surface === 'setup' && lifecycle?.state === 'setup-required' && link?.cardBlank
    && live && cardIdAtHand(link) === live.id;
  const recovery = surface === 'review-recovery' && lifecycle?.state === 'attention-required'
    && link?.validatedBootId && link.validatedBootId === link.readiness?.bootId;
  const inlineCard = (setup || recovery) && lifecycle.exactCard && connected && !switchingCard && !savePending
    && live && link.card?.id === live.id && link.readiness?.cardId === live.id && shown.includes(live);
  const control = (
    <CardStatusControl
      inlineCardName={inlineCard ? live.displayName : ''}
      link={link} lifecycle={lifecycle} onOpen={onOpenCardControl} open={dialogOpen} surface={surface}
      atFirmwareVerification={atFirmwareVerification} savePending={savePending} connectionOnly={connectionOnly}
      restoringConnection={restoring} blackout={blackout} onRecoverLights={onRecoverLights} recoveryPending={recoveryPending}
    />
  );

  return (
    <div className="ct-bar" data-several={tabs.length > 1 ? 'true' : undefined} ref={boxRef} role="group" aria-label="Your cards" data-testid="card-tabs" data-tight-pair={tightPair || undefined}>
      {!live && !tabs.length && status.quiet && (
        <span className="ct-tab" data-dot={restoring ? 'busy' : 'off'}>
          <button type="button" className="ct-main" data-testid="card-link-status" data-lifecycle-state={lifecycle?.state || ''} data-needs-save="false"
            aria-label={`Connect Lightweaver · ${status.word}`} aria-haspopup="dialog" aria-expanded={dialogOpen} title="Connect a card" onClick={() => onOpenCardControl?.()}>
            <i className="ct-dot" aria-hidden="true" /><span className="sr-only">{status.word}</span><span className="ct-name">Connect a card</span>
          </button>
        </span>
      )}
      {shown.map(tab => (
        <span key={tab.id} className="ct-slot" style={{ '--ct-slot-width': `${tabWidth(tab) + (inlineCard && tab.isLive ? 130 : 0)}px` }}
          data-linked={tab.group === null ? undefined : ''} data-start={tab.groupStart || undefined} data-end={tab.groupEnd || undefined}>
          {tab.groupStart && <span className="ct-linked" title="These cards play together" role="img" aria-label="Linked cards">{LINKED}</span>}
          <CardTab tab={checkingWifi && tab.id === joiningId ? { ...tab, dot: 'busy', status: 'Checking Wi-Fi' } : tab}
            edited={pencil === tab.id} editingNote={editingNote} open={openId === tab.id} streaming={tab.isLive && following}
            action={inlineCard && tab.isLive ? control : null}
            live={tab.isLive ? { ...status, state: lifecycle?.state || '', tooOld: summary.tooOld, needsYou: liveMenu.needsYou } : null}
            installed={firmwareFor(tab)} badge={badge(tab)}
            switches={switches(tab) || canWait(tab)} switching={switchingId === tab.id || waiting?.id === tab.id} onPress={() => press(tab)} onMenu={() => openMenu(tab)}
            tabRef={node => { if (node) anchors.current.set(tab.id, node); else anchors.current.delete(tab.id); }} />
        </span>
      ))}
      {hidden.length > 0 && <MoreCards tabs={hidden} away={away} edited={pencil} onPick={id => press(tabs.find(tab => tab.id === id))} />}
      {!live && firmwareBadge?.({})}
      {!status.quiet && !inlineCard && (checkingWifi
        ? <span className="sb-firmware" data-testid="card-link-status" role="status">Checking Wi-Fi…</span>
        : control)}
      {showController && <ControllerMenu key={controlTarget ? controllerMenuScope(link) : 'list'}
        link={controlTarget ? link : null} name={live?.displayName} compact={width < 540} saving={savePending} tabs={tabs}
        firmwareFor={firmwareFor} onReviewFirmware={reviewFirmware} />}
      {!showController && seen && <span aria-hidden="true" style={{ flex: `0 0 ${controllerWidth - 4}px` }} />}
      {onFindCard && <AddMenu onFindCard={onFindCard} onNewLayout={newLayout} />}
      {/* A state that asks for a press announces itself (CardStatusControl). */}
      {status.quiet && <span className="card-status-announcement" role="status" aria-live="polite">{status.word}</span>}
      {open && createPortal(
        <CardTabMenu key={open.id + firstStep + notice} firstStep={firstStep} notice={notice} id={menuId} tab={open} editingNote={editingNote} anchorRef={anchorRef} onClose={close} live={open.isLive ? liveMenu : null}
          statusWord={open.isLive && status.quiet && !open.wifiPending ? status.word : open.status} surface={surface} onSurface={onOpenCardControl}
          autoOpened={autoOpened} installedFirmware={firmwareFor(open)} onReviewFirmware={reviewFirmware}
          releaseBuild={firmwareRelease?.buildNumber || firmwareStatus?.releaseBuildNumber || null} actions={actions} connected={open.isLive ? isCardTransportConnected(link) : open.dot === 'on'} />,
        document.body)}
    </div>
  );
}

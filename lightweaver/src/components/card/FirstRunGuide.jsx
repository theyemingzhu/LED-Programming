// "Start here": three drawn steps from a card in a box to lights playing.
// Shown on Card Home only while this browser holds the untouched starter
// project and it has not been put away. Every step is a door to an action that
// exists elsewhere (Connection Center, the card project link, the card's own
// look control); nothing here gates anything. Wording and the step model live
// in lib/firstRunGuide.js, the drawings in startHereArt.jsx.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { getCardLinkState, isCardLinkConnected, subscribeCardLink } from '../../lib/cardLink.js';
import {
  START_SIGN_IN, START_SUCCESS, deriveFirstRunGuide, markFirstRunGuideActive, markFirstRunGuideDone,
  readFirstRunGuideActive, readFirstRunGuideDone,
} from '../../lib/firstRunGuide.js';
import { getCardPatternFingerprint } from '../../lib/cardPatternBank.js';
import { deriveCardLifecycle } from '../../lib/cardLifecycle.js';
import { deriveCardSessionView } from '../../lib/cardSessionView.js';
import { readCardPatternsFromCard, readCardZonesFromCard } from '../../lib/cardLiveControl.js';
import { firstRunLookKey, playFirstRunLook } from '../../lib/firstRunLook.js';
import {
  applyCustomerControlAcknowledgement, beginCustomerControl, createCardCustomerControls, normalizeCardCustomerControls,
} from '../../lib/cardCustomerControls.js';
import { retryWhileTransient } from '../../lib/cardTransientFailure.js';
import { useCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import { useProject } from '../../state/ProjectContext.jsx';
import { useCardProjectLink } from '../../v3/useCardProjectLink.js';
import { useFoundCard } from '../../v3/useFoundCard.js';
import { StartHereArt } from './startHereArt.jsx';
import './start-here.css';
import './first-visit-groups.css';

const stepName = { card: 'Card', project: 'Project', lights: 'Lights' };

const MAX_TILES = 4;
// A local-only distribution has no account service behind its login URL.
const hasLibraryLogin = import.meta.env.VITE_LIGHTWEAVER_LOCAL_ONLY !== '1';
const SETUP_ROUTE = '#screen=card&section=setup';

function useLibrarySafely() {
  try { return useCloudLibrary(); } catch { return null; }
}

// A swatch from the look's own palette. The colours are the pattern's data.
function swatchStyle(id) {
  const palette = getCardPatternFingerprint(id).palette.filter(Boolean);
  if (!palette.length) return undefined;
  const stops = palette.length === 1 ? [palette[0], palette[0]] : palette;
  return { background: `linear-gradient(135deg, ${stops.join(', ')})` };
}

// The looks the card offers, read the way the card control drawer reads them,
// and the one way Studio plays one: the owner's live control write.
function useCardLooks({ enabled, link, host }) {
  const [controls, setControls] = useState(null);
  const [error, setError] = useState('');
  const [playing, setPlaying] = useState('');
  const [reload, setReload] = useState(0);
  const generation = useRef(0);
  const pending = useRef(null);
  const cardId = link?.card?.id || '';
  const transport = link?.transport;
  const key = JSON.stringify([firstRunLookKey(link), host, reload]);

  useLayoutEffect(() => {
    pending.current = null;
    setPlaying('');
    setControls(null);
    setError('');
    return () => { generation.current++; };
  }, [enabled, key]);

  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    const mine = ++generation.current;
    retryWhileTransient(() => Promise.all([
      readCardZonesFromCard({ host, transport, expectedCardId: cardId, timeoutMs: 1800 }),
      readCardPatternsFromCard({ host, transport, expectedCardId: cardId, timeoutMs: 1800 }),
    ]), { attempts: 3, delayMs: 400 }).then(([zones, patterns]) => {
      if (!live || mine !== generation.current) return;
      setControls(createCardCustomerControls(normalizeCardCustomerControls(zones, patterns)));
    }).catch(failure => {
      if (live && mine === generation.current) setError(failure?.message || 'Studio could not read the card’s looks.');
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, key]);

  // Never touches brightness: only the look (and, for a card sitting dark, the blackout flag).
  const play = useCallback(async patternId => {
    if (!enabled || !controls?.view || pending.current) return false;
    const patch = { patternId, ...(controls.view.blackout ? { blackout: false } : {}) };
    const optimistic = beginCustomerControl(controls, patch);
    const mine = generation.current;
    pending.current = optimistic;
    const current = () => generation.current === mine && pending.current === optimistic;
    setError('');
    setPlaying(patternId);
    setControls(optimistic);
    try {
      const response = await playFirstRunLook({ link, host, optimistic, current });
      if (!current()) return false;
      const settled = applyCustomerControlAcknowledgement(optimistic, optimistic.command.id, response);
      setControls(settled);
      if (settled.failure) setError('The card did not confirm the look. Check the card again.');
      return !settled.failure;
    } catch (failure) {
      if (!current()) return false;
      setControls(applyCustomerControlAcknowledgement(optimistic, optimistic.command.id, failure));
      setError(failure?.reason === 'controller-held' ? 'Another window has control. Release control there first.'
        : failure?.reason === 'controller-busy' ? 'A save or test is in progress. Let it finish first.'
        : 'The card did not confirm the look. Check the card again.');
      return false;
    } finally {
      if (current()) { pending.current = null; setPlaying(''); }
    }
  }, [controls, enabled, host, link]);

  return { view: controls?.view || null, error, playing, play, retry: () => setReload(count => count + 1) };
}

const NETWORK_LINE = 'If your browser asks, choose Allow to reach the card on your local network.';

function wifiRetryLine(station) {
  return `Check ${station.cardId} at ${station.host} without reopening USB.`;
}

// Find can turn into Choose USB port while Enter is still down. Only a
// separate press may open the chooser for another device.
function ignoreHeldEnter(event) {
  if (event.key === 'Enter' && event.repeat) event.preventDefault();
}

function WifiRetryButton({ onClick }) {
  return (
    <button type="button" className="btn primary" aria-describedby="first-card-socket" data-testid="first-run-wifi-retry" onClick={onClick}>
      Try Wi-Fi again
    </button>
  );
}

function Step({ step, deviceRef, children, networkQuestion, wifiCheck }) {
  return (
    <li className="sh-step" data-testid={`first-run-${step.id}`} data-done={step.done ? 'true' : 'false'} data-current={step.current ? 'true' : 'false'}>
      <div className="sh-art-wrap"><StartHereArt id={step.art} /></div>
      <div className="sh-copy">
        <h3>{step.done && <span className="sh-tick" aria-hidden="true">✓</span>}{deviceRef ? 'Lightweaver card' : step.headline}</h3>
        {!step.done && <p id={wifiCheck?.station ? 'first-card-socket' : undefined} aria-live="polite">
          {networkQuestion ? NETWORK_LINE : wifiCheck?.station ? wifiRetryLine(wifiCheck.station) : step.line}
        </p>}
        {wifiCheck?.problem && <p id="first-card-problem" role="alert" data-testid="first-run-usb-problem">{wifiCheck.problem.message}</p>}
      </div>
      {wifiCheck?.station && <WifiRetryButton onClick={wifiCheck.retry} />}
      {!step.done && (deviceRef ? (
        <div className="sh-device">
          {children}
          <span ref={deviceRef} />
        </div>
      ) : children)}
    </li>
  );
}

// Before a card or a project exists, only the first step needs to mount.
export function FirstCardIntro({ canUseUsb, onFindCard, onInspect, retryStation, onRetryWifi, finding, networkQuestion, onCancelFind, onShowControls, problem, choosePort, children }) {
  const [step] = deriveFirstRunGuide({ starterPending: true }).steps;
  const firstButton = useRef(null);
  const explanation = useRef(null);
  const offerInspection = Boolean(onInspect && !finding);
  const offerWifi = Boolean(retryStation && onRetryWifi && !finding && !offerInspection);
  useLayoutEffect(() => {
    // A held Enter on Find must never start a bootloader inspection.
    // Read the result first, then Tab reaches the new explicit action.
    if ((offerInspection || offerWifi) && document.activeElement === firstButton.current) explanation.current?.focus();
  }, [offerInspection, offerWifi]);
  useLayoutEffect(() => {
    if (document.activeElement === document.body) firstButton.current?.focus({ preventScroll: true });
  }, []);
  return (
    <section className="sh-intro" data-testid="first-run-guide" aria-labelledby="first-card-title"
      onKeyDown={event => {
        if (finding && event.key === 'Escape') { event.stopPropagation(); onCancelFind?.(); }
      }}>
      <div className="sh-intro-plug" data-testid="first-run-card" data-current="true">
        {!canUseUsb || offerWifi || networkQuestion ? (
          <svg viewBox="0 0 24 24" className="sh-intro-wifi" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
            <path d="M2 8a15 15 0 0 1 20 0M5 11a11 11 0 0 1 14 0M8 14a6 6 0 0 1 8 0" />
            <circle cx="12" cy="18" r="1.5" fill="currentColor" stroke="none" />
          </svg>
        ) : <StartHereArt id={step.art} />}
        <div>
          <h1 id="first-card-title">{step.headline}</h1>
          {(canUseUsb || networkQuestion || offerWifi) && (
            <p id="first-card-socket" aria-live="polite">{networkQuestion ? NETWORK_LINE
              : offerWifi ? wifiRetryLine(retryStation) : step.line}</p>
          )}
        </div>
      </div>
      {problem && !finding && <p ref={explanation} tabIndex={-1} className="sh-intro-problem" id="first-card-problem" role="alert" data-testid="first-run-usb-problem">{problem.message}</p>}
      {offerInspection && (
        <button type="button" className="btn primary" aria-describedby="first-card-problem first-card-socket" onClick={onInspect}>
          Inspect card over USB
        </button>
      )}
      {offerWifi && <WifiRetryButton onClick={onRetryWifi} />}
      <button type="button" className={offerInspection || offerWifi ? 'btn' : 'btn primary'} ref={firstButton} data-testid="first-run-card-door"
        onKeyDown={ignoreHeldEnter}
        aria-describedby={problem && !finding ? 'first-card-problem first-card-socket' : 'first-card-socket'}
        aria-disabled={finding || undefined} aria-busy={finding || undefined}
        onClick={finding ? undefined : onFindCard}>
        {finding ? 'Checking the card…' : !canUseUsb ? 'Connect over Wi-Fi' : choosePort ? 'Choose USB port' : step.door}
      </button>
      {!canUseUsb && !networkQuestion && !offerWifi && (
        <p className="sh-usb-help" id="first-card-socket">Need USB? Use Chrome or Edge on a computer.</p>
      )}
      {children}
      <button type="button" className="sh-intro-more" onClick={finding ? onCancelFind : onShowControls}>
        {finding ? 'Stop looking' : 'Show all card controls'}
      </button>
    </section>
  );
}

export function FirstVisitChoices({ choices, cards, onFindCard, dismiss, onIssue }) {
  const { openPiece } = useFoundCard();
  const [checking, setChecking] = useState('');
  const choose = async tab => {
    if (cards.switchingCard || checking === tab.id) return;
    setChecking(tab.id);
    onIssue('');
    const failed = `${tab.piece} did not open on ${tab.displayName}.`;
    try {
      // Use the tab's ordinary selection, modal, fresh read and rollback.
      const result = await openPiece(tab.record);
      if (!result?.ok) onIssue(`${failed} ${result?.message || 'Check the card and try again.'}`);
    } catch {
      onIssue(`${failed} Check the card and try again.`);
    } finally {
      // A stale green button must not immediately retry the failed card.
      // Other verified cards stay available during the background refresh.
      try { await cards.look(); } finally { setChecking(id => id === tab.id ? '' : id); }
    }
  };
  return (
    <section className="first-run-guide sh-guide sh-wifi" data-testid="first-run-guide" aria-labelledby="first-wifi-title">
      <div className="sh-copy" data-testid="first-run-card" data-current="true">
        <h2 id="first-wifi-title">Available on Wi-Fi</h2>
        <p>No card selected. Choose a piece to open.</p>
      </div>
      <div className="sh-wifi-choices">
        {choices.map(tab => (
          <button key={tab.id} type="button" className="btn primary" disabled={cards.switchingCard || checking === tab.id}
            aria-busy={checking === tab.id || undefined} onClick={() => void choose(tab)}>
            Open {tab.piece} on {tab.displayName}
          </button>
        ))}
        <button type="button" className="btn" data-testid="first-run-card-door" disabled={cards.switchingCard} onClick={onFindCard}>Find another card</button>
      </div>
      <button type="button" className="btn btn-ghost sh-dismiss" data-testid="first-run-guide-dismiss" onClick={dismiss}>Not now</button>
    </section>
  );
}

function GuideBody({ deviceRef, onFindCard, finding, networkQuestion, wifiCheck, onCancelFind, onCardStep, connected, cardLink, cardHost, cardLifecycle }) {
  const storeLink = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const liveLink = cardLink || storeLink;
  const library = useLibrarySafely();
  const { starterPending } = useProject();
  const { link, run } = useCardProjectLink();
  const [done, setDone] = useState(() => readFirstRunGuideDone());
  const [busy, setBusy] = useState(false);
  const [litCard, setLitCard] = useState('');
  const lightsOn = Boolean(litCard && litCard === firstRunLookKey(liveLink));

  // A blank card answers too (isCardLinkConnected leaves it out: it has no project to command).
  const answering = connected === true || isCardLinkConnected(liveLink || storeLink)
    || ['connected-direct', 'connected-bridge'].includes(liveLink?.state);
  const lifecycle = cardLifecycle || deriveCardLifecycle({ link: liveLink || {} });
  const canPlay = answering && Boolean(deriveCardSessionView({ link: liveLink || {}, lifecycle }).capabilities.installedControl);
  const host = cardHost || liveLink?.host || '';
  const looks = useCardLooks({ enabled: canPlay && !lightsOn, link: liveLink, host });

  const blank = link?.state === 'blank' || (answering && liveLink?.cardBlank === true);
  const projectDoor = link?.primary ? 'open' : blank ? 'setup' : 'none';
  const guide = deriveFirstRunGuide({
    starterPending: starterPending === true || readFirstRunGuideActive(),
    signedIn: library?.session?.status === 'authenticated',
    cardAnswering: answering,
    projectState: link?.state === 'matches' ? 'matches' : blank ? 'blank' : link ? 'other' : '',
    projectDoor,
    canPlay,
    lightsOn,
    done,
  });

  // Only highlight manual setup when the one-press connection is absent.
  // Derive this here so it follows dismissal even with storage disabled.
  const showingFind = guide.visible && guide.currentId === 'card' && Boolean(onFindCard);
  const check = showingFind && !finding ? wifiCheck : null;
  useLayoutEffect(() => {
    if (!showingFind || !onCardStep) return;
    onCardStep(true);
    return () => onCardStep(false);
  }, [showingFind, onCardStep]);
  if (!guide.visible) return null;

  const dismiss = () => { onCancelFind?.(); markFirstRunGuideDone(); setDone(true); };
  const goTo = hash => () => { markFirstRunGuideDone(); setDone(true); window.location.hash = hash; };
  const openProject = async () => {
    if (busy) return;
    // Opening the project ends the starter state; keep the guide for its last step.
    markFirstRunGuideActive();
    if (blank && !link?.primary) { window.location.hash = SETUP_ROUTE; return; }
    if (!link?.primary) return;
    setBusy(true);
    try { await run(link.primary.id); } finally { setBusy(false); }
  };
  const turnOn = async id => { if (await looks.play(id)) setLitCard(firstRunLookKey(liveLink)); };

  const doors = { card: onFindCard || null, project: blank || link?.primary ? openProject : null };
  const labelFor = step => (step.id === 'project' && link?.primary?.id?.startsWith('sign-in') ? START_SIGN_IN.door : step.door);

  if (lightsOn) {
    return (
      <section className="first-run-guide sh-guide sh-success" data-testid="first-run-guide" aria-label="Start here">
        <div className="sh-success-body" data-testid="first-run-success" role="status">
          <div className="sh-art-wrap"><StartHereArt id="done" /></div>
          <h2>{START_SUCCESS.headline}</h2>
          <div className="sh-success-doors">
            <button type="button" className="btn btn-ghost" data-testid="first-run-layout" onClick={goTo('#screen=layout')}>{START_SUCCESS.layoutDoor}</button>
            <button type="button" className="btn btn-ghost" data-testid="first-run-looks" onClick={goTo('#screen=pattern')}>{START_SUCCESS.looksDoor}</button>
            <button type="button" className="btn primary" data-testid="first-run-done" onClick={dismiss}>{START_SUCCESS.doneDoor}</button>
          </div>
        </div>
      </section>
    );
  }

  const view = looks.view;
  const tiles = (view?.patterns || []).slice(0, MAX_TILES);

  return (
    <section className="first-run-guide sh-guide" data-testid="first-run-guide" aria-label="Start here">
      <div className="sh-head">
        <h2>Start here</h2>
        <ol className="sh-progress" aria-label="Progress">
          {guide.steps.map(step => (
            <li key={step.id} data-done={step.done ? 'true' : 'false'} data-current={step.current ? 'true' : 'false'} aria-current={step.current ? 'step' : undefined}
              aria-label={`Step ${step.number}, ${stepName[step.id]}${step.done ? ', done' : ''}`}>
              <span>{step.done ? '✓' : step.number}</span>{stepName[step.id]}
            </li>
          ))}
        </ol>
      </div>
      <ol className="sh-steps" data-current={guide.currentId}>
        {guide.steps.map(step => (
          <Step key={step.id} step={step} deviceRef={showingFind && step.id === 'card' ? deviceRef : null} networkQuestion={step.id === 'card' && networkQuestion} wifiCheck={step.id === 'card' ? check : null}>
            {step.id === 'lights' && canPlay && looks.error && <p className="sh-wait" role="alert">{looks.error}</p>}
            {step.id === 'lights' ? (
              canPlay ? (
                tiles.length ? (
                  <ul className="sh-looks" aria-label="Looks">
                    {tiles.map(tile => (
                      <li key={tile.id}>
                        <button type="button" className="sh-look" data-testid={`first-run-look-${tile.id}`} disabled={Boolean(looks.playing)}
                          aria-busy={looks.playing === tile.id} onClick={() => turnOn(tile.id)}>
                          <span className="sh-swatch" aria-hidden="true" style={swatchStyle(tile.id)} />
                          <span className="sh-look-name">{tile.label}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : looks.error ? (
                  <button type="button" className="btn" data-testid="first-run-lights-door" onClick={looks.retry}>Try again</button>
                ) : <p className="sh-wait" role="status">Reading the looks…</p>
              ) : null
            ) : doors[step.id] ? (
              <button type="button" className={`btn${step.current && !check?.station ? ' primary' : ''}`} data-testid={`first-run-${step.id}-door`}
                disabled={busy || !step.current} aria-disabled={finding || undefined}
                onKeyDown={step.id === 'card' ? ignoreHeldEnter : undefined}
                aria-describedby={step.id === 'card' && check?.problem ? 'first-card-problem' : undefined}
                aria-busy={step.id === 'card' && finding || undefined} onClick={finding ? undefined : doors[step.id]}>
                {step.id === 'card' && finding ? 'Checking…' : step.id === 'card' && check?.choosePort ? 'Choose USB port' : labelFor(step)}
              </button>
            ) : null}
          </Step>
        ))}
      </ol>
      <button type="button" className="btn btn-ghost sh-dismiss" data-testid="first-run-guide-dismiss" onClick={dismiss}>Not now</button>
      {hasLibraryLogin && guide.showSignIn && library?.signIn && !link?.primary?.id?.startsWith('sign-in') && (
        <p className="sh-signin">
          <span>{START_SIGN_IN.line}</span>
          <button type="button" className="btn btn-ghost" data-testid="first-run-sign-in-door" onClick={() => library.signIn()}>{START_SIGN_IN.door}</button>
        </p>
      )}
    </section>
  );
}

export function FirstRunGuide({ deviceRef, onFindCard = null, finding = false, networkQuestion = false, wifiCheck, onCancelFind, onCardStep, connected = undefined, cardLink = null, cardHost = '', cardLifecycle = null }) {
  const { starterPending } = useProject();
  // Opening the card's project ends the starter state; the session flag keeps
  // the guide for its last step. Outside both, or once put away, nothing mounts.
  if (readFirstRunGuideDone()) return null;
  if (starterPending !== true && !readFirstRunGuideActive()) return null;
  return <GuideBody deviceRef={deviceRef} onFindCard={onFindCard} finding={finding} networkQuestion={networkQuestion} wifiCheck={wifiCheck} onCancelFind={onCancelFind} onCardStep={onCardStep} connected={connected} cardLink={cardLink} cardHost={cardHost} cardLifecycle={cardLifecycle} />;
}

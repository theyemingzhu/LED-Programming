import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  canOpenPickerCard,
  directProbingBlocked,
  forgetPickerCard,
  openPickerCard,
  mergeAccountCards,
  normalizePickerAddress,
  orderedPickerCards,
  pickerCardName,
  readCardPickerRecords,
  rememberPickerCard,
  renamePickerCard,
  searchPickerCards,
  syncAccountLabels,
  typedPickerTarget,
} from '../../lib/cardPicker.js';
import { usePickerConnection } from '../../v3/useFoundCard.js';
import { useCardTabs } from '../../v3/CardTabsContext.jsx';
import { checkedPickerRoutes, startPickerRequest, wifiChoiceFor } from '../../lib/cardPickerRoutes.js';
import { getCardLinkState, subscribeCardLink } from '../../lib/cardLink.js';
import {
  cardKnownToTakeName, cardNameWriteRoute, cardRenameNotice, writeCardName, writeCardNameViaBridge,
} from '../../lib/cardName.js';
import { cardElement, giveCardElements } from '../../lib/cardElements.js';
import { deriveCardHomeName } from '../../lib/cardHomeName.js';
import { reportsEmptyCardName, supportsCardName } from '../../lib/cardNameRules.js';
import { useOptionalCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import './card-picker.css';

// One rule for every name on this screen: the card's own name, else this
// browser's label or the account's, else the card's element.
const cardName = pickerCardName;

function shortId(card, cards) {
  let length = 6;
  while (length < card.id.length && cards.some(other => other.id !== card.id
    && other.id.endsWith(card.id.slice(-length)))) {
    length += 1;
  }
  return card.id.slice(-length).toUpperCase();
}

function projectName(card) {
  if (card.noProject) return 'No project installed';
  const held = !card.projectReplaced && card.name && card.name !== 'Lightweaver' ? card.name : '';
  return card.projectTitle || held || card.projectId || 'Project name unavailable';
}

function lastSeenDate(value) {
  const time = Date.parse(value || '');
  if (!Number.isFinite(time)) return '';
  try { return new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); }
  catch { return ''; }
}

const NO_ACCOUNT_CARDS = [];

export function CardPicker({ activeCardId = '', defaultCard = null, activeProject = null, unavailable = false, onFound, onConnected }) {
  const [cards, setCards] = useState(readCardPickerRecords);
  const [address, setAddress] = useState('');
  const [pending, setPending] = useState('');
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState('');
  const [verified, setVerified] = useState('');
  const [reachable, setReachable] = useState(() => new Map());
  const [searched, setSearched] = useState(false);
  const [edit, setEdit] = useState(null);
  const request = useRef(null);
  const previousOrder = useRef([]);
  const renameTrigger = useRef(null);
  const cloud = useOptionalCloudLibrary();
  const selectCard = usePickerConnection();
  const tabs = useCardTabs()?.tabs;
  const link = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const accountCards = cloud?.cards || NO_ACCOUNT_CARDS;

  useEffect(() => { syncAccountLabels(accountCards); }, [accountCards]);

  useEffect(() => () => request.current?.abort(), []);

  // Address notices, unlike connection or rename results, describe only
  // the exact entry submitted. A late answer must not repopulate them.
  const cancelAddress = useCallback(() => {
    const task = request.current;
    if (task?.label === 'address') {
      request.current = null;
      task.abort();
      setPending('');
    }
    setMessage(previous => typeof previous === 'object' ? '' : previous);
  }, []);
  useLayoutEffect(() => {
    if (request.current?.label === 'address') cancelAddress();
  }, [activeCardId, unavailable, cancelAddress]);
  useEffect(() => {
    const hide = () => { if (document.hidden && request.current?.label === 'address') cancelAddress(); };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, [cancelAddress]);

  const busy = Boolean(pending) || unavailable;
  const defaultRecord = defaultCard?.id ? cards.find(card => card.id === defaultCard.id) : null;
  const defaultWithProject = { ...defaultCard, ...defaultRecord };
  if (activeProject) {
    const titleMatches = activeProject.projectId && activeProject.projectId === defaultRecord?.projectId
      && activeProject.projectFingerprint && activeProject.projectFingerprint === defaultRecord.projectFingerprint
      && activeProject.projectRevision === defaultRecord.projectRevision;
    Object.assign(defaultWithProject, activeProject, {
      projectTitle: titleMatches ? defaultRecord.projectTitle : '',
      // The remembered name belongs to the project this card held before.
      projectReplaced: Boolean(activeProject.projectId) && activeProject.projectId !== defaultRecord?.projectId,
    });
  }
  const mergedCards = mergeAccountCards(defaultCard?.id
    ? [...cards.filter(card => card.id !== defaultCard.id), defaultWithProject]
    : cards, accountCards);
  // The connected card's own name comes from its live status, not from what was
  // remembered the last time it was probed.
  const liveReadiness = activeCardId && link?.card?.id === activeCardId && link.readiness?.cardId === activeCardId
    ? link.readiness : null;
  const liveName = supportsCardName(liveReadiness) ? deriveCardHomeName({ link }) : null;
  const currentCards = mergedCards.map(card => {
    if (card.id === activeCardId) {
      return liveName?.ownName || liveName?.cardNameCleared ? { ...card, cardName: liveName.ownName } : card;
    }
    // A new picker check wins over an earlier observation from the tab bar.
    if (!card.cardName || reachable.has(card.id)) return card;
    const answer = tabs?.find(tab => tab.id === card.id)?.answer;
    return reportsEmptyCardName(answer, card.id, answer?.bootId) ? { ...card, cardName: '' } : card;
  });
  giveCardElements(currentCards);
  const ordered = orderedPickerCards(currentCards, activeCardId, previousOrder.current);
  useLayoutEffect(() => { previousOrder.current = ordered.map(card => card.id); });
  const responder = message?.found && (ordered.find(card => card.id === message.found.id) || message.found);

  function noteCard(card) {
    rememberPickerCard(card);
    setCards(previous => {
      const existing = previous.find(other => other.id === card.id);
      return [...previous.filter(other => other.id !== card.id), {
        ...card,
        label: existing ? existing.label : card.label,
      }];
    });
    setReachable(previous => checkedPickerRoutes(previous, card.host, card.id));
  }

  async function run(label, work, choice) {
    if (unavailable) return;
    const controller = startPickerRequest(request, label, choice);
    if (!controller) return;
    setPending(label);
    setMessage('');
    setFailure('');
    try {
      await work(controller.signal);
    } catch {
      if (!controller.signal.aborted) {
        const error = 'The card check could not finish. Try again.';
        if (label === 'address') setMessage({ error });
        else setFailure(error);
      }
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setPending('');
    }
  }

  function search(event, entered = null) {
    event.preventDefault();
    if (busy) return;
    const { host } = typedPickerTarget(entered);
    if (entered !== null && !host) {
      setFailure('');
      setMessage({ error: 'Enter a card ID, its last 4 characters, a private IP address or a .local name.' });
      return;
    }

    return run(host ? 'address' : 'search', async signal => {
      if (!host || reachable.get(verified)?.includes(host)) setVerified('');
      if (!host) setReachable(new Map());
      const result = await searchPickerCards({
        hosts: host ? [entered] : [],
        sweep: !host,
        typedAddress: Boolean(host),
        firstFind: !host && !activeCardId && !defaultCard,
        onPermission: state => {
          if (!signal.aborted) setMessage(state === 'prompt'
            ? { text: 'Waiting for local network access. Choose Allow in your browser.' } : '');
        },
        accountCards,
        signal,
        onCard: (card, check) => {
          if (signal.aborted) return;
          noteCard(check ? { ...card, checked: { ...check, scan: signal } } : card);
          onFound?.();
        },
      });
      if (signal.aborted) return;
      if (!host) setSearched(true);
      const count = result.cards.length;
      if (host && !count) setReachable(previous => checkedPickerRoutes(previous, host));
      if (result.reason === 'network-denied') {
        setMessage({ error: 'Local network access is blocked. Allow it in your browser, then try again.' });
      } else if (result.reason === 'network-prompt-timeout') {
        setMessage({ error: 'Still waiting for local network access. Choose Allow in your browser, then try again.' });
      } else if (result.reason === 'default-not-found') {
        setMessage('No cards replied. Studio only knew lightweaver.local. Enter a card ID, its last 4 characters or an address, then choose Check address.');
      } else if (host) {
        if (result.reason === 'wrong-card') {
          setMessage({ error: 'A different card answered. Check the full card ID and try again.' });
        } else {
          setMessage(count ? { found: result.cards[0] }
            : { text: 'No card replied at this address. Check local network access and the address.' });
        }
      } else {
        setMessage(count
          ? `${count} ${count === 1 ? 'card' : 'cards'} found.`
          : 'No cards replied. Check local network access. Enter a card ID, its last 4 characters, an IP address or a .local name.');
      }
    });
  }

  function choose(card) {
    const wifiChoice = wifiChoiceFor(card, reachable);
    if (busy && !(pending === 'search' && wifiChoice)) return;
    return run(card.id, async signal => {
      setVerified('');
      const host = reachable.get(card.id)?.[0] || normalizePickerAddress(card.host || card.address || card.hostname);
      const result = await selectCard({ ...card, host, wifiChoice }, {
        connect: !card.wifiPending && (card.exactWrites || card.fromAccount === true), explicitReconnect: true, signal,
      });
      if (signal.aborted) return;
      if (result.card) noteCard(result.card);
      if (result.connected) {
        onConnected?.(result.authority);
        setMessage(`Connected to ${cardName(card)}.`);
      } else if (result.ok) {
        setVerified(card.id);
        const activeCard = currentCards.find(row => row.id === activeCardId);
        if (activeCard) setMessage(`Controls remain connected to ${cardName(activeCard)}.`);
      } else {
        if (['wrong-card', 'direct-unavailable', 'wifi-no-reply', 'identity-missing', 'firmware-incompatible', 'card-project-mismatch'].includes(result.reason)) {
          setReachable(previous => checkedPickerRoutes(previous, host, '', card.id));
        }
        const messages = {
          'wifi-no-reply': cardName(card) + ' did not answer the connection check. Find cards again or check its current address.',
          'card-project-mismatch': 'The card restarted or its project changed. Find cards again before connecting.',
          'wrong-card': 'A different card answered at this address. Find cards again.',
          'wifi-pending': 'This card is still joining Wi-Fi. Check again when it finishes.',
          'card-busy': 'Finish the active card operation or setup before switching cards.',
          'exact-writes-unavailable': 'This card needs firmware with verified write support before switching.',
          'storage-unavailable': 'This browser could not save the selected card.',
          'connection-superseded': 'The card connection changed during verification. Try again.',
        };
        setFailure(messages[result.reason] || result.message || 'Could not verify this card. Find cards again or check its current address.');
      }
    }, wifiChoice);
  }

  // Direct probing cannot work in Safari or on a phone, and may fail anywhere
  // else. The card's own page can still be opened, so the owner gets that door.
  const probingBlocked = directProbingBlocked();
  const searchFailed = searched && reachable.size === 0;

  // The popup opens here, inside the click, before anything awaits.
  function openCard(card) {
    if (busy) return;
    const name = cardName(card);
    const started = openPickerCard(card);
    if (!started.ok) {
      setMessage('');
      setFailure(started.reason === 'popup-blocked'
        ? 'The browser blocked the card page. Allow pop-ups for this site, then try again.'
        : 'This card has no address to open yet. Enter its address above.');
      return;
    }
    setFailure('');
    setVerified('');
    setMessage(`Opening ${name}. Keep its page open.`);
    started.verified.then(result => {
      if (result.ok) {
        setVerified(card.id);
        setMessage(`${name} answered through its own page.`);
      } else if (result.reason === 'wrong-card') {
        setMessage('');
        setFailure('A different card answered at this address. Open the card from its own page.');
      } else {
        setMessage('');
        setFailure(`${name} did not answer through its page. Check that it is on this Wi-Fi.`);
      }
    });
  }

  function finishEdit() {
    setEdit(null);
    requestAnimationFrame(() => renameTrigger.current?.focus());
  }

  // The connected card takes the name itself when its firmware can hold one and
  // the link is direct (the write path every card write uses), or the link is
  // the card-page bridge and the card advertises the bridge write. A card on
  // older firmware, a bridge link to a card without it, or a card that is not
  // connected keeps the name in this browser and the account only.
  function cardNameRoute(card) {
    return cardNameWriteRoute({ link, card, activeCardId });
  }
  const cardCanTakeName = card => cardNameRoute(card) !== '';

  async function saveName(card) {
    const label = edit.label.trim();
    if (!renamePickerCard(card.id, label, { allowUnrecorded: card.fromAccount === true })) {
      setFailure('This browser could not save the card name.');
      return;
    }
    let cardNameOnCard = card.cardName || '';
    let cardFailure = '';
    const route = cardNameRoute(card);
    const attempted = route !== '';
    if (attempted) {
      try {
        cardNameOnCard = (route === 'bridge'
          ? await writeCardNameViaBridge({
            host: link.host, name: label, cardId: link.card.id, bootId: link.validatedBootId,
          })
          : await writeCardName({ host: link.host, name: label })).cardName;
      } catch (error) {
        cardFailure = error?.reason === 'too-long' || error?.reason === 'not-printable'
          ? error.message
          : 'The name is saved here, but the card itself could not take it. Try again while it is connected.';
      }
    }
    const named = { ...card, label, cardName: cardNameOnCard };
    // Awaited so the line below can say the account really holds the name.
    const accountRow = await cloud?.renameCard?.(named, cardNameOnCard || label);
    if (!card.fromAccount) {
      rememberPickerCard(named);
      setCards(previous => [...previous.filter(other => other.id !== card.id), named]);
    }
    setFailure(cardFailure);
    setMessage(cardRenameNotice({
      name: label,
      wroteToCard: attempted && !cardFailure,
      writeFailed: Boolean(cardFailure),
      takesNameLater: cardKnownToTakeName({ link, card }),
      accountSaved: Boolean(accountRow),
    }));
    finishEdit();
  }

  function forget(card) {
    forgetPickerCard(card.id);
    cloud?.forgetCard?.(card.id);
    setCards(previous => previous.filter(other => other.id !== card.id));
    setReachable(previous => { const routes = new Map(previous); routes.delete(card.id); return routes; });
    setEdit(null);
    setFailure('');
  }

  return (
    <section className="card-connection-details card-picker" aria-label="Lightweaver cards">
      <div className="card-picker__toolbar">
        <button type="button" className="btn" aria-disabled={busy || undefined} onClick={search}>
          {pending === 'search' ? 'Finding cards…' : 'Find cards'}
        </button>
        <form onSubmit={event => search(event, address.trim())}>
          <label className="sr-only" htmlFor="card-picker-address">Card address</label>
          <div>
            <input
              id="card-picker-address"
              placeholder="Card ID, last 4, IP or .local"
              value={address}
              onChange={event => { cancelAddress(); setAddress(event.target.value); }}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              required
            />
            <button type="submit" className="btn" aria-disabled={busy || undefined}>
              {pending === 'address' ? 'Checking…' : 'Check address'}
            </button>
          </div>
        </form>
      </div>

      {message && !message.error && <p className="card-picker__message" role="status">{responder
        ? <>Card found at this address. <bdi style={{ overflowWrap: 'anywhere' }}>{cardName(responder)}</bdi> · <bdi>{responder.id}</bdi></>
        : message.text || message}</p>}
      {pending === 'address' && <button type="button" className="btn" onClick={cancelAddress}>Cancel check</button>}
      {(failure || message.error) && <p className="card-picker__message card-connection-failure" role="alert">{failure || message.error}</p>}

      {ordered.length > 0 && (
        <ul className="card-picker__list" aria-label="Found and remembered cards">
          {ordered.map(card => {
            const name = cardName(card);
            const suffix = shortId(card, ordered);
            // Two cards somebody gave one name are told apart by their elements.
            const sameName = ordered.some(other => other.id !== card.id && cardName(other).toLowerCase() === name.toLowerCase());
            const connected = card.id === activeCardId;
            const live = connected || reachable.has(card.id);
            const lastSeenProject = card.lastSeenAt && (!live || (connected && !activeProject && !reachable.has(card.id)));
            const actionLabel = card.wifiPending ? 'Check again' : card.exactWrites || card.fromAccount ? 'Connect' : 'Verify';
            const seenOn = lastSeenDate(card.lastSeenAt);
            // The link can move before the requested project finishes opening.
            const status = card.wifiPending ? 'Still joining Wi-Fi' : connected
              ? (pending === card.id ? 'Connecting…' : 'Connected')
              : verified === card.id
                ? (card.exactWrites ? 'Verified · ready to connect' : 'Verified · controls unavailable')
                : card.incompatible
                  ? 'Firmware update needed'
                  : live ? 'Reachable'
                    : searched ? 'Not reachable'
                      : card.fromAccount ? `On your account${seenOn ? ` · last seen ${seenOn}` : ''}`
                        : 'Remembered';

            return (
              <li key={card.id} data-card-id={card.id}>
                <div className="card-picker__row">
                  <div className="card-picker__facts">
                    <strong title={name}>{name}</strong>
                    <span title={projectName(card)}>{lastSeenProject ? 'Last seen: ' : ''}{projectName(card)}</span>
                    <span title={card.id}>{sameName ? `${cardElement(card.id)} · ` : ''}{status}</span>
                  </div>
                  <div className="card-picker__actions">
                    {!connected && !card.incompatible && (
                      <button
                        type="button"
                        className="btn"
                        aria-label={`${actionLabel} ${name} (${suffix})`}
                        aria-disabled={unavailable || (pending && !(pending === 'search' && wifiChoiceFor(card, reachable))) || undefined}
                        onClick={() => choose(card)}
                      >
                        {pending === card.id ? (actionLabel === 'Connect' ? 'Connecting…' : 'Verifying…') : actionLabel}
                      </button>
                    )}
                    {!connected && !card.incompatible && canOpenPickerCard(card, { blocked: probingBlocked, searchFailed }) && (
                      <button
                        type="button"
                        className="btn"
                        data-testid="card-picker-open"
                        aria-label={`Open ${name} (${suffix})`}
                        aria-disabled={busy || undefined}
                        onClick={() => openCard(card)}
                      >Open this card</button>
                    )}
                    <button
                      type="button"
                      className="btn"
                      aria-label={`Rename ${name} (${suffix})`}
                      disabled={busy}
                      onClick={event => {
                        renameTrigger.current = event.currentTarget;
                        setEdit({ id: card.id, label: card.cardName || card.label || '' });
                      }}
                    >Rename</button>
                  </div>
                </div>
                {edit?.id === card.id && (
                  <form
                    onSubmit={event => { event.preventDefault(); void run('name', () => saveName(card)); }}
                    onKeyDown={event => {
                      if (event.key !== 'Escape') return;
                      event.stopPropagation();
                      finishEdit();
                    }}
                  >
                    <label htmlFor="card-picker-name">Card name <span className="card-picker__local-name">{cardCanTakeName(card) ? '(saved on the card)' : cloud?.session?.status === 'authenticated' ? '(your account)' : '(this browser)'}</span></label>
                    <div>
                      <input
                        id="card-picker-name"
                        autoFocus
                        value={edit.label}
                        maxLength={cardCanTakeName(card) ? 32 : 80}
                        placeholder={card.name || 'Lightweaver'}
                        onChange={event => setEdit({ id: card.id, label: event.target.value })}
                      />
                    <button type="submit" className="btn" disabled={busy}>Save name</button>
                      <button type="button" className="btn" onClick={finishEdit}>Cancel</button>
                      {!connected && card.id !== defaultCard?.id && (
                        <button type="button" className="btn" disabled={busy} onClick={() => forget(card)}>Forget card</button>
                      )}
                    </div>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

import React from 'react';
import { ProjectPreview } from '../projects/ProjectPreview.jsx';
import { CardLoadingStatus } from './CardLoadingStatus.jsx';
import { FoundCard } from './FoundCard.jsx';
import { UsbCard } from './UsbCard.jsx';
import { NewCardLink } from './NewCard.jsx';
import { giveCardWords } from '../../lib/cardWords.js';
import './find-card.css';

/** Where Studio looked and what it met there, so neither place is left unsaid. */
function whereItLooked(find, cards, canUseUsb) {
  const onUsb = cards.filter(card => card.usb).length;
  const onWifi = cards.length - onUsb + (find.connected ? 1 : 0);
  const count = number => `${number} ${number === 1 ? 'card' : 'cards'}`;
  const wifi = onWifi ? `${count(onWifi)} on Wi-Fi` : find.busy ? 'Looking on Wi-Fi' : find.cut ? 'Wi-Fi search stopped' : 'No card found on Wi-Fi';
  if (!canUseUsb) return `${wifi}.`;
  const usb = onUsb ? `${count(onUsb)} on a USB cable`
    : { reading: 'Reading the USB cable', silent: 'The card on the USB cable did not answer' }[find.cableState] || 'USB cable not checked yet';
  return `${wifi}. ${usb}.`;
}

/** The search and its answer, on one screen, always with one thing to do next. */
export function FindCardPanel({ find, label, buttonRef, pair = false, onLook, onStop, onOptions, onOpenHere = null, canUseUsb = false, stopLabel = 'Stop and open connection options', quiet = false }) {
  const { busy, pairing, found, chosen, targetPiece } = find;
  const cards = chosen && !found.some(card => card.id === chosen.card.id) ? [chosen.card] : found;
  giveCardWords(cards.map(card => card.id));
  const target = targetPiece?.name || '';
  const working = Boolean(chosen?.busy);
  const ended = find.ended && !busy && !working;
  // The first card found need not be the wanted one, so the way to the next
  // one is there at once, not only after the search gives up.
  const others = cards.length > 0 && !pairing;
  // The browser lets a site see a USB device only after the person picks it once.
  const offerUsb = canUseUsb && !pairing && (busy || ended || find.connected) && !cards.some(card => card.usb);
  const looking = busy && !(others && !find.listing);
  return (
    <div className="find-card">
      {busy && !pairing && !cards.length && targetPiece?.summary && (
        <div className="find-card-target"><ProjectPreview summary={targetPiece.summary} /><strong>Looking for {target}</strong></div>
      )}
      <CardLoadingStatus className="lw-setup-progress">
        {!busy ? '' : cards.length && target && !find.listing ? `Still looking for ${target}.` : (find.message || 'Looking for your card…')}
      </CardLoadingStatus>
      {busy && find.slow && !cards.length && (
        <p role="status" data-testid="setup-find-slow">No card has answered yet. Check that the piece has power and that this device is on the same Wi-Fi. Studio keeps looking.</p>
      )}
      {ended && cards.length > 0 && !chosen && !find.message && target && !cards.some(card => card.id === find.targetId) && (
        <p role="status">{target} did not answer. {cards.length === 1 ? 'This card did.' : 'These cards did.'}</p>
      )}
      {cards.map(card => card.usb ? <UsbCard key={card.id} card={card} find={find} /> : <FoundCard key={card.id} card={card} find={find} onUpdate={onOptions} />)}
      {find.usbNote && <p role="status" data-testid="find-usb-note">{find.usbNote}</p>}
      {ended && !cards.length && find.message && (
        <p className="card-connection-failure" role="status" data-testid="setup-pair-failure">{find.message}</p>
      )}
      {ended && cards.length > 0 && !chosen && find.message && <p role="status" data-testid="find-card-no-other">{find.message}</p>}
      {!working && (
        <div className="find-card-actions">
          <button type="button" ref={buttonRef} className={quiet || busy || cards.length ? 'btn' : 'btn primary'} data-testid="setup-connect-card"
            aria-disabled={looking || undefined} onClick={looking ? undefined : () => onLook({ pair, others })}>
            {looking ? (pairing ? 'Connecting…' : 'Looking…') : others ? 'Look for another card' : ended ? 'Look again' : label}
          </button>
          {busy && !pairing && <button type="button" className="btn" onClick={onStop}>{stopLabel}</button>}
          {offerUsb && (
            <button type="button" className="btn" data-testid="find-usb-card" aria-disabled={find.usbBusy || undefined} onClick={find.usbBusy ? undefined : find.lookOnUsb}>
              {find.usbBusy ? 'Reading the cable…' : 'It is on a USB cable'}
            </button>
          )}
          {find.usbReload && <button type="button" className="btn primary" data-testid="find-usb-reload" onClick={() => window.location.reload()}>Reload the page</button>}
          {ended && find.pageHost && (
            <button type="button" className="btn" data-testid="setup-open-card-page" onClick={() => onLook({ cardPage: true })}>Open the card’s own page</button>
          )}
          {ended && find.localHandoff && onOpenHere && (
            <button type="button" className="btn" data-testid="setup-open-card-here" title="Studio keeps your open project in this browser. Use Back to return to it." onClick={() => onOpenHere(find.localHandoff)}>Open this card in this tab</button>
          )}
          {ended && (
            <button type="button" className="btn" data-testid="setup-connect-manual" onClick={onOptions}>
              Card connection options
            </button>
          )}
        </div>
      )}
      {!pairing && !working && (busy || ended || cards.length > 0 || find.connected) && (
        <p className="find-card-where" data-testid="find-card-where">{whereItLooked(find, cards, canUseUsb)}</p>
      )}
      {canUseUsb && !pairing && !working && find.cableState === 'silent' && <p><NewCardLink /></p>}
    </div>
  );
}

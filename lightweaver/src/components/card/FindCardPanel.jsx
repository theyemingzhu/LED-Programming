import React from 'react';
import { ProjectPreview } from '../projects/ProjectPreview.jsx';
import { CardLoadingStatus } from './CardLoadingStatus.jsx';
import { FoundCard } from './FoundCard.jsx';
import { UsbCard } from './UsbCard.jsx';
import { NewCardLink } from './NewCard.jsx';
import { giveCardElements } from '../../lib/cardElements.js';
import { missingSearchTarget, whereItLooked, wifiScanPending } from '../../lib/cardSearchStatus.js';
import './find-card.css';

/** The search and its answer, on one screen, always with one thing to do next. */
export function FindCardPanel({ find, label, buttonRef, pair = false, onLook, onStop, onOptions, onOpenHere = null, canUseUsb = false, stopLabel = 'Stop and open connection options', quiet = false, settingsHasNewCardLink = false }) {
  const { busy, pairing, found, chosen, targetPiece } = find;
  const cards = chosen && !found.some(card => card.id === chosen.card.id) ? [chosen.card] : found;
  giveCardElements(cards);
  const target = missingSearchTarget(find, cards);
  const working = Boolean(chosen?.busy);
  const ended = find.ended && !busy && !working;
  // The first card found need not be the wanted one, so the way to the next
  // one is there at once, not only after the search gives up.
  const others = cards.length > 0 && !pairing;
  // The browser lets a site see a USB device only after the person picks it once.
  const hasUsbCard = cards.some(card => card.usb);
  const offerUsb = canUseUsb && !pairing && (busy || ended || find.connected || hasUsbCard);
  const usbLocked = find.usbBusy || find.usbWorking;
  const looking = busy && !(others && !find.listing);
  const anotherLabel = 'Look for another card';
  const search = (
    <>
      <button type="button" ref={buttonRef} className={quiet || busy || cards.length ? 'btn' : 'btn primary'} data-testid="setup-connect-card"
        aria-disabled={looking || usbLocked || undefined} onClick={looking || usbLocked ? undefined : () => onLook({ pair, others })}>
        {looking ? (pairing ? 'Connecting…' : 'Looking…') : others ? anotherLabel : ended ? 'Look again' : label}
      </button>
      {busy && !pairing && <button type="button" className="btn" onClick={onStop}>{stopLabel}</button>}
    </>
  );
  const cable = offerUsb && (
    <button type="button" className="btn" data-testid="find-usb-card" aria-disabled={usbLocked || undefined} onClick={usbLocked ? undefined : find.lookOnUsb}>
      {find.cableState === 'choosing' ? 'Waiting for a port…'
        : find.usbBusy ? 'Reading the cable…' : hasUsbCard ? 'Choose another USB cable' : 'It is on a USB cable'}
    </button>
  );
  // Keep Find mounted before an explicit search makes USB available. Stop
  // returns focus to this same button before opening connection options.
  const searchFirst = canUseUsb && !pair;
  const reconnect = offerUsb && !find.connected;
  return (
    <div className="find-card">
      {/* Keep both inputs ahead of arriving results. Options that appear
          after the last answer stay below Open so it cannot move either. */}
      {searchFirst && !working && (
        <div className={offerUsb ? (reconnect ? 'find-card-search is-reconnect' : 'find-card-search') : undefined}>
          <div className="find-card-actions">{search}</div>
          {reconnect && (
            <div className="find-card-actions find-card-size" aria-hidden="true">
              <span className="btn">{anotherLabel}</span>
              <span className="btn">{stopLabel}</span>
            </div>
          )}
          {cable}
        </div>
      )}
      {busy && !pairing && !cards.length && target && targetPiece?.summary && (
        <div className="find-card-target"><ProjectPreview summary={targetPiece.summary} /><strong>Looking for {target}</strong></div>
      )}
      {/* Ending the search must not slide Create under a pointer aimed at Open. */}
      {cards.map(card => card.usb ? <UsbCard key={card.id} card={card} find={find} wifiScanPending={wifiScanPending(find, card)} /> : (
        <fieldset className="find-card-result" key={card.id} disabled={usbLocked || working} style={{ display: 'contents' }}>
          <FoundCard key={card.missed || card.changed ? 'recheck' : 'found'} card={card} find={find} onUpdate={onOptions} />
        </fieldset>
      ))}
      <CardLoadingStatus className="lw-setup-progress">
        {!busy ? '' : cards.length && target ? `Still looking for ${target}.` : (find.message || 'Looking for your card…')}
      </CardLoadingStatus>
      {busy && find.slow && !cards.length && !find.liveId && !find.cableIds.length && (
        <p role="status" data-testid="setup-find-slow">No card has answered yet. Check that the piece has power and that this device is on the same Wi-Fi. Studio keeps looking.</p>
      )}
      {ended && cards.length > 0 && !chosen && !find.message && target && (
        <p role="status">{target} did not answer. {cards.length === 1 ? 'This card did.' : 'These cards did.'}</p>
      )}
      {find.usbNote && <p role="status" data-testid="find-usb-note">{find.usbNote}</p>}
      {ended && !cards.length && find.message && (
        <p className="card-connection-failure" role="status" data-testid="setup-pair-failure">{find.message}</p>
      )}
      {ended && cards.length > 0 && !chosen && find.message && <p role="status" data-testid="find-card-no-other">{find.message}</p>}
      {!working && (!searchFirst || ended || find.usbReload) && (
        <div className="find-card-actions">
          {!searchFirst && search}
          {!searchFirst && cable}
          {find.usbReload && <button type="button" className="btn primary" data-testid="find-usb-reload" onClick={() => window.location.reload()}>Reload the page</button>}
          {ended && find.pageHost && (
            <button type="button" className="btn" data-testid="setup-open-card-page" onClick={() => onLook({ cardPage: true })}>Open the card’s own page</button>
          )}
          {ended && find.localHandoff && onOpenHere && (
            <button type="button" className="btn" data-testid="setup-open-card-here" title="Studio keeps your open project in this browser. Use Back to return to it." onClick={() => onOpenHere(find.localHandoff)}>Open this card in this tab</button>
          )}
          {ended && (
            <button type="button" className="btn" data-testid="setup-connect-manual" disabled={usbLocked} onClick={onOptions}>
              Card connection options
            </button>
          )}
        </div>
      )}
      {!pairing && !working && (busy || ended || cards.length > 0 || find.connected) && (
        <p role="status" className="find-card-where" data-testid="find-card-where">{whereItLooked(find, cards, canUseUsb)}</p>
      )}
      {canUseUsb && !pairing && !working && find.cableState === 'silent' && (
        <p>If the card has two sockets, use the socket marked COM. Check the cable again before starting setup. {!settingsHasNewCardLink && <NewCardLink />}</p>
      )}
    </div>
  );
}

import React from 'react';
import { ProjectPreview } from '../projects/ProjectPreview.jsx';
import { CardLoadingStatus } from './CardLoadingStatus.jsx';
import { FoundCard } from './FoundCard.jsx';
import './find-card.css';

/** The search and its answer, on one screen, always with one thing to do next. */
export function FindCardPanel({ find, label, buttonRef, pair = false, onLook, onStop, onOptions, onOpenHere = null, canUseUsb = false, stopLabel = 'Stop and open connection options', quiet = false }) {
  const { busy, pairing, found, chosen, targetPiece } = find;
  const cards = chosen && !found.some(card => card.id === chosen.card.id) ? [chosen.card] : found;
  const target = targetPiece?.name || '';
  const working = Boolean(chosen?.busy);
  const ended = find.ended && !busy && !working;
  return (
    <div className="find-card">
      {busy && !pairing && !cards.length && targetPiece?.summary && (
        <div className="find-card-target"><ProjectPreview summary={targetPiece.summary} /><strong>Looking for {target}</strong></div>
      )}
      <CardLoadingStatus className="lw-setup-progress">
        {!busy ? '' : cards.length && target ? `Still looking for ${target}.` : (find.message || 'Looking for your card…')}
      </CardLoadingStatus>
      {busy && find.slow && !cards.length && (
        <p role="status" data-testid="setup-find-slow">No card has answered yet. Check that the piece has power and that this device is on the same Wi-Fi. Studio keeps looking.</p>
      )}
      {ended && cards.length > 0 && !chosen && !find.message.includes('not finish') && target && (
        <p role="status">{target} did not answer. {cards.length === 1 ? 'This card did.' : 'These cards did.'}</p>
      )}
      {cards.map(card => <FoundCard key={card.id} card={card} find={find} onUpdate={onOptions} />)}
      {ended && !cards.length && find.message && (
        <p className="card-connection-failure" role="status" data-testid="setup-pair-failure">{find.message}</p>
      )}
      {!working && (
        <div className="find-card-actions">
          <button type="button" ref={buttonRef} className={quiet || busy || cards.length ? 'btn' : 'btn primary'} data-testid="setup-connect-card"
            aria-disabled={busy || undefined} onClick={busy ? undefined : () => onLook({ pair })}>
            {busy ? (pairing ? 'Connecting…' : 'Looking…') : ended ? 'Look again' : label}
          </button>
          {busy && !pairing && <button type="button" className="btn" onClick={onStop}>{stopLabel}</button>}
          {ended && find.pageHost && (
            <button type="button" className="btn" data-testid="setup-open-card-page" onClick={() => onLook({ cardPage: true })}>Open the card’s own page</button>
          )}
          {ended && find.localHandoff && onOpenHere && (
            <button type="button" className="btn" data-testid="setup-open-card-here" title="Studio keeps your open project in this browser. Use Back to return to it." onClick={() => onOpenHere(find.localHandoff)}>Open this card in this tab</button>
          )}
          {ended && (
            <button type="button" className="btn" data-testid="setup-connect-manual" onClick={onOptions}>
              {canUseUsb && !cards.length ? 'Use a USB cable instead' : 'Card connection options'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

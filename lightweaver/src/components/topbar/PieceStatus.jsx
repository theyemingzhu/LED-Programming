import { useSyncExternalStore } from 'react';
import { getCardLinkState, subscribeCardLink } from '../../lib/cardLink.js';
import { useFollow } from '../../lib/followState.js';
import { TakeBackButton } from '../layout/layers/TakeBackButton.jsx';
import './piece-status.css';

const WORDS = {
  follows: ['ok', 'The piece follows your screen', ''],
  starting: ['wait', 'Reaching the piece', ''],
  reconnecting: ['wait', 'Reconnecting', 'it will follow again by itself'],
  window: ['wait', 'Another window has the lights', ''],
  keeping: ['wait', 'Keeping it on the piece', 'lights pause about 15 seconds'],
  stored: ['ok', 'On the piece', ''],
  own: ['ok', 'Playing its own looks', ''],
  away: ['off', 'Piece not connected', ''],
};

// The card is on its way back (a restart, a short Wi-Fi gap), not away. The link
// hears it again a moment before the page does.
const comingBack = () => ['revalidating', 'reconnecting', 'reconnecting-bridge', 'connected-direct', 'connected-bridge'].includes(getCardLinkState().state);

// The top right of Layout and Patterns: what the piece is doing, in words. It
// stands where Live and Save to card stood. `children` is the Save to card
// button, beside the words only when Studio may not store by itself: the card
// holds another design, the wiring changed, or storing failed.
// A press on the words stores the design now; nobody has to.
export function PieceStatus({ connected = false, needsSave = false, saving = false, onPiece = false, following = null, compact = false, note = '', onKeepNow = null, children, testId }) {
  const follow = useFollow();
  const returning = useSyncExternalStore(subscribeCardLink, comingBack, comingBack);
  const asks = connected && needsSave && !saving;
  if (asks && (compact || !(following ?? follow.state))) return children;
  const state = saving ? 'keeping' : !connected ? (returning ? 'reconnecting' : 'away') : (following ?? follow.state) || (onPiece ? 'stored' : 'own');
  const [tone, words, more] = WORDS[state];
  const title = saving ? 'Studio is storing this design on the piece, so it plays with Studio closed. The card restarts once.'
    : !connected ? returning ? 'The card is coming back. The piece follows again by itself.' : 'The piece is off or on another Wi-Fi. It catches up when it is back.'
      : `${words}${follow.detail && state === 'reconnecting' ? `: ${follow.detail}` : ''}. ${onPiece ? 'The piece also holds this design, so it plays with Studio closed.' : 'Studio stores this design on the piece after two quiet minutes. Click to store it now.'}${note ? ` ${note}` : ''}`;
  if (asks) {
    return (
      <>
        <span className={`lw-piece${compact ? ' is-compact' : ''}`} data-follow={state} data-testid="piece-status">
          <span className={`lw-piece-words is-${tone}`} title={follow.detail || undefined}><i aria-hidden="true"/><b>{words}</b></span>
          {state === 'window' && <TakeBackButton testId="piece-take-back"/>}
        </span>
        {children}
      </>
    );
  }
  return (
    <span className={`lw-piece${compact ? ' is-compact' : ''}`} data-follow={state} data-testid="piece-status">
      <button type="button" className={`lw-piece-words is-${tone}`} data-testid={testId} data-save-state={saving ? 'saving' : onPiece ? 'on-card' : 'differs'}
              title={title} aria-busy={saving || undefined} disabled={saving} onClick={() => onKeepNow?.()}>
        <i aria-hidden="true"/><b>{words}</b>{more && !compact && <em>{more}</em>}
      </button>
      {state === 'window' && <TakeBackButton testId="piece-take-back"/>}
    </span>
  );
}

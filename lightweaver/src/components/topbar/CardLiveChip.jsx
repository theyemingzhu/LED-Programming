import { cardDisplayName } from '../../lib/cardDisplayName.js';
import { isCardTransportConnected } from '../../lib/cardConnectionFlow.js';
import { useLiveStreamOwner } from '../layout/hooks/useLiveFrameStream.js';
import './card-live-chip.css';

// The card as a live object in the top bar: its name and a dot that says what
// it is doing now (green: playing its own looks; amber and breathing: Live,
// following the screen). Click opens Card Home. With no card connected it is
// not shown at all: the footer already says so, and saying it twice reads as a fault.
export function CardLiveChip({ link, onOpen, icon = null }) {
  const owner = useLiveStreamOwner();
  if (!isCardTransportConnected(link)) return null;
  const id = link.card?.id || link.card?.cardId || '';
  const name = cardDisplayName(id, undefined, { cardName: link.card?.cardName || '' }) || 'Card';
  const live = Boolean(owner);
  const doing = live ? 'Live: following the screen' : 'Playing its own looks';
  return (
    <button type="button" className={`lw-card-chip${live ? ' is-live' : ''}`} data-testid="topbar-card-chip"
            data-card-live={live || undefined} title={`${name} · ${doing}. Open Card Home.`} onClick={onOpen}>
      {icon && <span className="lw-card-chip-ico" aria-hidden="true">{icon}</span>}
      <span className="lw-card-chip-dot" aria-hidden="true"/>
      <span className="lw-card-chip-name">{name}</span>
      <span className="sr-only">{doing}</span>
    </button>
  );
}

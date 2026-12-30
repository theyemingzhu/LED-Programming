// The foot of a piece on an iPhone, an iPad or in Safari: one press opens the
// piece's own page, sends, and comes back. docs/owner-looks.md, "On an iPhone".
import { GUIDE_SAME_WIFI } from '../../lib/ownerGuide.js';
import { openPieceControls } from '../../lib/pieceWindow.js';

export default function OwnerAway({ name, step, note, look, sends, looks, pageHref, onPage, onNewWifi, onDark, onSend }) {
  function openControls(event) {
    onPage?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (openPieceControls(pageHref)) event.preventDefault();
  }

  return (
    <>
      {looks && (
        <div className="owner-away-more" data-testid="piece-status" data-blocked="yes">
          <a className="guide-quiet" data-testid="piece-open-card" href={pageHref} target="_blank" rel="noopener" onClick={openControls}>Brightness and off</a>
          <button type="button" className="guide-quiet" data-testid="piece-new-wifi" onClick={onNewWifi}>{GUIDE_SAME_WIFI.quiet}</button>
          {onDark && <button type="button" className="guide-quiet" data-testid="piece-is-dark" onClick={onDark}>Is it dark?</button>}
        </div>
      )}
      {(sends || step || note) && (
        <div className="owner-foot">
          <div className="owner-put owner-away" role="status" data-testid="owner-away" data-busy={step ? 'yes' : undefined}>
            <p>{step || note || `${name}'s page opens for a moment, then you are back here.`}</p>
            {sends && !step && (
              <button type="button" className="btn primary" data-testid="owner-away-send" onClick={() => onSend(look)}>{look ? `Play on ${name}` : `Put on ${name}`}</button>
            )}
          </div>
        </div>
      )}
    </>
  );
}

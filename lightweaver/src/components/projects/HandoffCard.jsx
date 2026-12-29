import { useLayoutEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';

import { setupNetworkLabelForCardId, setupNetworkSsidForCardId } from '../../lib/cardIdentity.js';
import { isPlateCode } from '../../lib/pieceLinks.js';
import { encodeQr } from '../../lib/qrCode.js';
import './handoff-card.css';

export const HANDOFF_SUPPORT = 'led.mandalacodes.com';

// A delivered piece always meets a new Wi-Fi, so joining it comes before the
// code: on the piece's own network the code cannot load. From the firmware
// (LightweaverConnectivityPolicy.h: about a minute, then its own open network;
// docs/card-words.md: "Lightweaver-" and the card's word, or four characters on
// older card software; a card that has not said which gets both, so what is
// printed stays true after a card update; its page opens
// by itself with "Change network" and "Save and join Wi-Fi").
// The name is printed whole when the piece's card is known.
const stepsFor = network => [
  'Plug it in. It lights up by itself.',
  `Wait a minute. On your phone, join the network ${network || 'that starts with Lightweaver'}. On the page that opens, pick your home Wi-Fi (2.4 GHz).`,
  'Go back to your home Wi-Fi on your phone, then scan the code to choose how it glows.',
];
const IN_THE_BOX = 'the piece, its power supply, this card and the brass plate.';

// One module matrix as an SVG path, a quiet zone of four modules around it.
export function QrSvg({ text, label }) {
  const qr = useMemo(() => encodeQr(text), [text]);
  const quiet = 4;
  const total = qr.size + quiet * 2;
  const path = [];
  qr.modules.forEach((row, y) => {
    let x = 0;
    while (x < qr.size) {
      if (!row[x]) { x += 1; continue; }
      let end = x;
      while (end < qr.size && row[end]) end += 1;
      path.push(`M${x + quiet} ${y + quiet}h${end - x}v1h${-(end - x)}z`);
      x = end;
    }
  });
  return (
    <svg className="handoff-qr" role="img" aria-label={label} data-testid="handoff-qr" data-qr-size={qr.size} data-qr-version={qr.version}
      viewBox={`0 0 ${total} ${total}`} shapeRendering="crispEdges" xmlns="http://www.w3.org/2000/svg">
      <rect width={total} height={total} fill="white" />
      <path d={path.join('')} fill="black" />
    </svg>
  );
}

// A print-ready card for one artwork: its name, place, a code that opens
// its lights and carries the private link, and plain steps for the buyer. The QR is
// made here in the browser; nothing about the link leaves the page.
export function HandoffCard({ artwork, placeName, link, reprint = false, onPrinted, onClose }) {
  // Printing shows this card and nothing else, but only while it is open:
  // the wiring sheet and the assembly map print from the same page.
  useLayoutEffect(() => {
    document.body.dataset.handoffOpen = '';
    return () => { delete document.body.dataset.handoffOpen; };
  }, []);
  return createPortal(
    <div className="handoff-overlay" role="dialog" aria-modal="true" aria-label={`Handoff card for ${artwork.name}`} data-testid="handoff-card">
      {/* Here, not in the style sheet: there it would shrink every other page Studio prints to A6. */}
      <style>{'@page { size: 105mm 148mm; margin: 0; }'}</style>
      <div className="handoff-bar">
        <button type="button" className="btn primary ghost-sm" onClick={() => { window.print(); onPrinted?.(); }}>Print</button>
        <button type="button" className="btn ghost-sm" onClick={onClose}>Close</button>
        <span className="handoff-bar-hint">One card per page. Keep the private link away from anyone who should not load versions.</span>
      </div>
      <article className="handoff-page">
        <p className="handoff-brand">Lightweaver</p>
        <h1 className="handoff-name">{artwork.name}</h1>
        {placeName && <p className="handoff-place">{placeName}</p>}
        {isPlateCode(artwork.registryCode) && <p className="handoff-plate" data-testid="handoff-plate">Plate {artwork.registryCode}</p>}
        <QrSvg text={link} label={`Code that opens the lights of ${artwork.name}`} />
        {reprint && <p className="handoff-note" data-testid="handoff-reprint-note">This card opens the lights. To load new versions, make a new private link.</p>}
        <ol className="handoff-steps">{stepsFor(setupNetworkSsidForCardId(artwork.cardId) && setupNetworkLabelForCardId(artwork.cardId)).map(step => <li key={step}>{step}</li>)}</ol>
        <p className="handoff-later"><strong>New Wi-Fi later?</strong> Do step 2 again.</p>
        <p className="handoff-box"><strong>In the box:</strong> {IN_THE_BOX}</p>
        <p className="handoff-support">Questions: {HANDOFF_SUPPORT}</p>
        <p className="handoff-signed-in">Signed in? {HANDOFF_SUPPORT}, Your pieces</p>
      </article>
    </div>,
    document.body,
  );
}

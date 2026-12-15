import { useMemo } from 'react';
import { createPortal } from 'react-dom';

import { isPlateCode } from '../../lib/pieceLinks.js';
import { encodeQr } from '../../lib/qrCode.js';
import './handoff-card.css';

export const HANDOFF_SUPPORT = 'led.mandalacodes.com';

const FIRST_STEPS = [
  'Join the piece’s Wi-Fi, or the home Wi-Fi it is on.',
  'Scan the code with your phone camera.',
  'Choose a look.',
];

const WIFI_STEPS = [
  'Wait a minute. If the piece cannot find its Wi-Fi, it opens its own network, named Lightweaver and some letters.',
  'Join that network on your phone and scan the code again.',
  `Choose Wi-Fi in the player and pick the new network. Help: ${HANDOFF_SUPPORT}`,
];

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

// A print-ready card for one artwork: its name, place, a code that opens the
// phone player with the private link, and plain steps for the buyer. The QR is
// made here in the browser; nothing about the link leaves the page.
export function HandoffCard({ artwork, placeName, link, reprint = false, onClose }) {
  return createPortal(
    <div className="handoff-overlay" role="dialog" aria-modal="true" aria-label={`Handoff card for ${artwork.name}`} data-testid="handoff-card">
      <div className="handoff-bar">
        <button type="button" className="btn primary ghost-sm" onClick={() => window.print()}>Print</button>
        <button type="button" className="btn ghost-sm" onClick={onClose}>Close</button>
        <span className="handoff-bar-hint">One card per page. Keep the private link away from anyone who should not load versions.</span>
      </div>
      <article className="handoff-page">
        <p className="handoff-brand">Lightweaver</p>
        <h1 className="handoff-name">{artwork.name}</h1>
        {placeName && <p className="handoff-place">{placeName}</p>}
        {isPlateCode(artwork.registryCode) && <p className="handoff-plate" data-testid="handoff-plate">Plate {artwork.registryCode}</p>}
        <QrSvg text={link} label={`Code that opens the player for ${artwork.name}`} />
        {reprint && <p className="handoff-note" data-testid="handoff-reprint-note">This card opens the player. To load new versions, make a new private link.</p>}
        <h2>To start</h2>
        <ol>{FIRST_STEPS.map(step => <li key={step}>{step}</li>)}</ol>
        <h2>If the Wi-Fi changes</h2>
        <ol>{WIFI_STEPS.map(step => <li key={step}>{step}</li>)}</ol>
        <p className="handoff-support">Questions: {HANDOFF_SUPPORT}</p>
        <p className="handoff-signed-in">Signed in? {HANDOFF_SUPPORT}, Your pieces</p>
      </article>
    </div>,
    document.body,
  );
}

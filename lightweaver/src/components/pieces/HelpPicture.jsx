// The pictures of what to try on a dark piece (DarkHelp.jsx), in the frame the
// guide's own pictures use (guide-picture.css). Each shows the wall, the cord
// and the one thing the hand does. HELP_PHOTOS (lib/helpPhotos.js) holds the
// real photo of a step once there is one; until then its drawing stands here.
import { useId } from 'react';

import { HELP_PHOTOS } from '../../lib/helpPhotos.js';
import './guide-picture.css';
import './help-picture.css';

const WORDS = {
  cords: 'The cord from the wall to the power supply and up to the piece, with each plug marked',
  restart: 'The plug pulled out of the wall, waiting for ten seconds',
  socket: 'The plug moving to another socket, where a lamp is lit',
};

// A wall socket with two outlets, drawn from its top left corner.
function Socket({ x, y }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect className="hp-plate" width="54" height="88" rx="7" />
      {[8, 47].map(top => (
        <g key={top} transform={`translate(11 ${top})`}>
          <rect className="hp-face" width="32" height="33" rx="11" />
          <path className="hp-slot" d="M10.5 8v9M21.5 9v7" />
          <circle className="hp-hole" cx="16" cy="24" r="2.8" />
        </g>
      ))}
    </g>
  );
}

// A plug seen from its back when it is in, with its prongs showing when out.
function Plug({ x, y, out = false }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      {out && <path className="hp-prong" d="M-5.5 -13v-9M5.5 -13v-9" />}
      <path className="hp-plug" d="M-12 -7a6 6 0 0 1 6 -6h12a6 6 0 0 1 6 6v11a12 12 0 0 1 -8 11v5h-8v-5a12 12 0 0 1 -8 -11z" />
      <path className="hp-grip" d="M-5 1h10M-5 5h10" />
    </g>
  );
}

const Mark = ({ x, y, r = 25, late = false }) => <circle className="hp-mark" data-late={late ? 'yes' : undefined} cx={x} cy={y} r={r} />;

function Piece({ x, y, size = 1 }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${size})`}>
      <circle className="hp-wood" r="36" />
      {[[30, 18], [19, 12], [8, 6]].map(([reach, count]) => Array.from({ length: count }, (_, index) => {
        const angle = (index / count) * Math.PI * 2;
        return <circle key={`${reach}-${index}`} className="hp-led" cx={Math.cos(angle) * reach} cy={Math.sin(angle) * reach} r="1.7" />;
      }))}
    </g>
  );
}

const DRAW = {
  cords: () => <>
    <Socket x={26} y={48} />
    <Piece x={264} y={70} />
    <path className="hp-cord" d="M53 95v41c0 24 24 26 38 26h32M203 162h32c18 0 29-10 29-30v-26" />
    <Plug x={53} y={75} />
    <g transform="translate(123 144)">
      <rect className="hp-supply" width="80" height="36" rx="8" />
      <path className="hp-grip" d="M22 12h36M22 18h36M22 24h22" />
    </g>
    <Mark x={53} y={78} /><Mark x={123} y={162} r={17} late /><Mark x={203} y={162} r={17} late />
  </>,
  restart: () => <>
    <Socket x={78} y={34} />
    <path className="hp-cord" d="M206 124v22c0 26-20 34-52 34H-6" />
    <Plug x={206} y={104} out />
    <path className="hp-move" d="M146 60c26-6 44 0 54 16M189 71l12 8 3-14" />
  </>,
  socket: () => <>
    <Socket x={34} y={74} />
    <Socket x={210} y={74} />
    <g className="hp-lamp">
      <circle className="hp-shine" cx="237" cy="40" r="46" />
      <circle className="hp-shine" cx="237" cy="40" r="32" />
      <path className="hp-shade" d="M221 22h32l11 30h-54z" />
      <path className="hp-cord" d="M237 52v34" />
    </g>
    <Plug x={237} y={99} />
    <path className="hp-cord" d="M150 172v14c0 10-8 18-20 18" />
    <Plug x={150} y={152} out />
    <path className="hp-move" d="M172 146h24M187 137l10 9-10 9" />
    <Mark x={237} y={138} r={20} />
  </>,
};

export function HelpPicture({ id }) {
  const clip = useId();
  const photo = HELP_PHOTOS[id];
  if (!photo && !DRAW[id]) return null;
  return (
    <span className="guide-picture help-picture" data-picture={id} role="img" aria-label={WORDS[id]}>
      {photo ? <img src={photo} alt="" data-testid="help-photo" /> : (
        <svg viewBox="0 0 320 200" aria-hidden="true">
          <defs><radialGradient id={clip} cx="50%" cy="38%" r="75%"><stop className="hp-wall-near" offset="0" /><stop className="hp-wall-far" offset="1" /></radialGradient></defs>
          <rect width="320" height="200" fill={`url(#${clip})`} />
          {DRAW[id]()}
          {id === 'restart' && <text className="hp-ten" transform="translate(278 56) scale(1.8)" textAnchor="middle">10</text>}
        </svg>
      )}
    </span>
  );
}

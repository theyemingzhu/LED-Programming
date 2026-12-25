// The pictures of the owner's guide: the piece itself, lit with real looks, and
// around it only the part of the screen the step is about, drawn small. On the
// piece's own screen `points` is its own shape; from the list a ring of light
// stands in. The looks are always the same five, because an owner's first look
// may be a few sparks that say nothing in a small picture. Everything is sized
// from the picture's width (guide-picture.css), so one drawing serves a tile
// and a full card.
import { useMemo } from 'react';

import { drawMake, drawPattern } from '../../lib/ownerDraw.js';
import { OWNER_PALETTES } from '../../lib/ownerMake.js';
import { tileShapePoints } from '../../lib/patternTileShape.js';
import { PieceDrawing } from './darkArt.jsx';
import GlowTile from './GlowTile.jsx';
import { Check, Plus } from './ownerParts.jsx';
import './dark-help.css';
import './guide-picture.css';

// A mandala: twelve petals round two rings.
const RINGS = tileShapePoints([
  ...Array.from({ length: 60 }, (_, i) => ({ angle: (i / 60) * Math.PI * 2, reach: 0.8 + 0.2 * Math.cos((i / 60) * Math.PI * 24) })),
  ...Array.from({ length: 30 }, (_, i) => ({ angle: (i / 30) * Math.PI * 2, reach: 0.5 })),
  ...Array.from({ length: 14 }, (_, i) => ({ angle: (i / 14) * Math.PI * 2, reach: 0.24 })),
].map(({ angle, reach }) => ({ x: Math.sin(angle) * reach, y: -Math.cos(angle) * reach })), { max: 110 });

const LOOKS = ['hearth', 'deep-sea', 'lotus', 'northern', 'afterglow'];
const MOVES = [['dusk', 'waves'], ['dusk', 'mist'], ['dusk', 'breathe']];
const COLORS = ['ember', 'peacock', 'rose', 'jade', 'gold', 'dusk'];
const palette = id => OWNER_PALETTES.find(item => item.id === id) || OWNER_PALETTES[0];
const PULL = 'M5 12h14M5 7.5h14M5 16.5h14';

const Line = ({ d, className = '' }) => <svg className={`gp-line ${className}`} viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>;
const Press = ({ children, className = '' }) => <span className={`gp-press ${className}`}>{children}</span>;

const WORDS = {
  look: 'The piece, lit', add: 'Three looks, one with a plus', make: 'The piece beside colors to choose from', playlist: 'Looks side by side, one after another',
  together: 'Three pieces lit together', updates: 'Something new arriving at the piece', wifi: 'The piece with Wi-Fi above it',
  dark: 'The piece, dark', part: 'The piece, partly dark', find: 'A phone looking for the piece', original: 'The piece, with an arrow going back',
  'add-open': 'The Add looks button above the looks', 'add-pick': 'Looks to choose from, one of them added', put: 'The piece, with the button that puts looks on it',
  colors: 'Six sets of colors, one chosen', movement: 'The same colors moving in three ways', wall: 'The piece on the wall, showing the look being made',
  keep: 'The look with its name, and the button that keeps it', start: 'Five looks in one row', order: 'Three looks in a list, one lifted by its handle',
  time: 'A look with the time it stays', blend: 'Two looks melting into each other', play: 'The piece playing, with Play pressed', edit: 'The Edit button above the looks',
};

export function GuidePicture({ id, points = null, live = false, name = 'your piece', decorative = false }) {
  const shape = points?.length ? points : RINGS;
  const looks = useMemo(() => LOOKS.map(look => drawPattern(look)), []);
  const moves = useMemo(() => MOVES.map(([color, movement]) => drawMake({ colors: [...palette(color).colors], movement, size: 45, pace: 45 })), []);
  const glow = (look, className = '', moving = false, margin = 0.12) => <GlowTile look={look} points={shape} live={live && moving} margin={margin} className={`gp-glow ${className}`} />;
  const whole = (look, moving = true) => glow(look, 'gp-whole', moving, 0.16);
  const three = (look = index => looks[index], moving = -1) => [0, 1, 2].map(index => <span key={index} className="gp-cell">{glow(look(index), '', moving === index || moving === 3)}</span>);

  const draw = {
    look: () => whole(looks[0]),
    add: () => <><span className="gp-three">{three()}</span><span className="gp-badge"><Plus /></span></>,
    make: () => <><span className="gp-half">{glow(moves[0], '', true)}</span><span className="gp-dots">{COLORS.slice(0, 6).map(item => <i key={item} data-on={item === 'dusk' ? 'yes' : undefined} style={{ '--stops': palette(item).colors.join(',') }} />)}</span></>,
    playlist: () => <span className="gp-ribbon">{looks.slice(0, 4).map((look, index) => <span key={index}>{glow(look, '', false, 0.02)}</span>)}</span>,
    together: () => <span className="gp-three gp-wall">{three(() => looks[1], 3)}</span>,
    updates: () => <>{whole(looks[3])}<span className="gp-badge gp-low"><Line d="M12 5v13M6.5 12.5L12 18l5.5-5.5" /></span></>,
    wifi: () => <>{whole(looks[1])}<span className="gp-badge gp-low"><Line d="M4 10.5a11.5 11.5 0 0 1 16 0M7.3 14a6.8 6.8 0 0 1 9.4 0M12 17.8h.01" /></span></>,
    dark: () => <span className="gp-piece"><PieceDrawing mode="dark" /></span>,
    part: () => <span className="gp-piece"><PieceDrawing mode="part" /></span>,
    find: () => <><span className="gp-phone"><Line d="M9.2 9.2a2.9 2.9 0 1 1 4.1 2.6c-.9.5-1.3 1-1.3 2M12 17h.01" /></span><span className="gp-gap" /><span className="gp-half">{glow(looks[0], '', true)}</span></>,
    original: () => <>{whole(looks[0])}<span className="gp-badge gp-low"><Line d="M8.5 5.5L4.5 9.5l4 4M5 9.5h9a5 5 0 0 1 0 10h-3" /></span></>,
    'add-open': () => <span className="gp-screen"><span className="gp-bar"><b>Looks</b><Press className="gp-calm">Edit</Press><Press><Plus />Add looks</Press></span><span className="gp-three">{three()}</span></span>,
    'add-pick': () => <span className="gp-pair">{[2, 3].map((index, at) => <span key={index} className="gp-card" data-on={at === 0 ? 'yes' : undefined}>{glow(looks[index], '', at === 0)}<Press className={at === 0 ? '' : 'gp-calm'}>{at === 0 ? <><Check />Added</> : <><Plus />Add</>}</Press></span>)}</span>,
    put: () => <>{whole(looks[2])}<Press className="gp-foot">{`Put on ${name}`}</Press></>,
    colors: () => <span className="gp-colors">{COLORS.map((item, index) => <i key={item} data-on={index === 5 ? 'yes' : undefined} style={{ '--stops': palette(item).colors.join(',') }} />)}</span>,
    movement: () => <span className="gp-three">{three(index => moves[index], 3)}</span>,
    wall: () => <>{whole(moves[0])}<span className="gp-live">On your piece</span></>,
    keep: () => <>{whole(moves[0])}<span className="gp-named"><b>Dusk waves</b><Press>Keep this look</Press></span></>,
    start: () => <span className="gp-ribbon">{looks.map((look, index) => <span key={index}>{glow(look, '', false, 0.02)}</span>)}</span>,
    order: () => <span className="gp-rows">{[0, 1, 2].map(index => <span key={index} className="gp-row" data-held={index === 1 ? 'yes' : undefined}><Line d={PULL} />{glow(looks[index], '', index === 1)}</span>)}</span>,
    time: () => <><span className="gp-half gp-wide">{glow(looks[1], '', true)}</span><Press className="gp-time">5 min</Press></>,
    blend: () => <span className="gp-blend"><span>{glow(looks[0], '', true, 0.04)}</span><span>{glow(looks[1], '', true, 0.04)}</span></span>,
    play: () => <>{whole(looks[0])}<Press className="gp-foot">Play</Press></>,
    edit: () => <span className="gp-screen"><span className="gp-bar"><b>Looks</b><Press>Edit</Press><Press className="gp-calm"><Plus />Add looks</Press></span><span className="gp-three">{three()}</span></span>,
  }[id];
  if (!draw) return null;
  return (
    <span className="guide-picture" data-picture={id} {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': WORDS[id] })}>
      <span className="gp-in" aria-hidden="true">{draw()}</span>
    </span>
  );
}

// Make: an owner's own look from colors, movement, size and pace. Nothing here
// can touch the maker's looks. docs/owner-looks.md
import { useEffect, useRef, useState } from 'react';
import { ownerLooks, keepMadeLook, madeCount, OWNER_LIMITS } from '../../lib/ownerSet.js';
import { DEFAULT_MAKE, OWNER_MOVEMENTS, OWNER_PALETTES, makeName, paceWord, paletteFromPair, paletteOfMake, sizeWord, surpriseMake } from '../../lib/ownerMake.js';
import { MADE_NEEDS_UPDATE, canPlayMade, pieceSentence, startTry } from '../../lib/ownerPiece.js';
import { drawMake } from '../../lib/ownerDraw.js';
import { ownerHash } from '../../lib/studioRoute.js';
import GlowTile from './GlowTile.jsx';
import { Dice, NameField, SliderField } from './ownerParts.jsx';

const START = { ...DEFAULT_MAKE, colors: [...DEFAULT_MAKE.colors] };

export default function OwnerMake({ project, set, change, points, piece, itemId, name: pieceName, onStage, onTrying, onKept, busy, away = false }) {
  const looks = ownerLooks(project, set);
  const mine = looks.filter(look => look.make);
  const editing = mine.find(look => look.id === itemId) || null;
  const [make, setMake] = useState(editing?.make || START);
  const [name, setName] = useState(editing?.name || '');
  const [trying, setTrying] = useState('');
  const [note, setNote] = useState('');
  const makeRef = useRef(make);
  makeRef.current = make;
  const tryRef = useRef(null);
  const alive = useRef(true);
  const others = looks.filter(look => look.id !== editing?.id).map(look => look.name);
  const title = name || makeName(make, others);
  // Through the piece's own page nothing can be streamed, and what the card can play is known once it has answered.
  const plays = away && !piece?.capabilities ? true : canPlayMade(piece.capabilities);
  const full = !editing && madeCount(set) >= OWNER_LIMITS.made;

  // Opening another of your looks brings its choices with it.
  useEffect(() => {
    setMake(editing?.make || START);
    setName(editing?.name || '');
    // The address says which look is open; its choices are read once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId]);
  useEffect(() => { onStage({ name: title, draw: drawMake(make), making: true }); }, [make, title, onStage]);

  const stop = () => {
    const held = tryRef.current;
    tryRef.current = null;
    if (alive.current) { setTrying(''); onTrying(false); }
    return held?.stop();
  };
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; onTrying(false); void tryRef.current?.stop(); tryRef.current = null; };
  }, [onTrying]);
  const start = async () => {
    setTrying('starting'); setNote(''); onTrying(true);
    try {
      const held = await startTry({
        piece, project, getMake: () => makeRef.current,
        onStop: sentence => { tryRef.current = null; if (alive.current) { setTrying(''); onTrying(false); setNote(sentence); } },
      });
      if (!alive.current) { void held.stop(); return; }
      tryRef.current = held;
      setTrying('on');
    } catch (cause) {
      if (alive.current) { setTrying(''); onTrying(false); setNote(pieceSentence(cause)); }
    }
  };
  const keep = async () => {
    await stop();
    let kept = '';
    change(current => { const next = keepMadeLook(project, current, { make, name: title, replaces: editing?.id || '' }); kept = next.id; return next.set; });
    onKept(kept);
  };
  const set_ = patch => setMake(current => ({ ...current, ...patch }));
  const own = !paletteOfMake(make);
  const pair = [make.colors[1], make.colors[make.colors.length - 2]];

  return (
    <div className="owner-body" data-testid="owner-make">
      {mine.length > 0 && (
        <div className="owner-mine" role="group" aria-label="Looks you made">
          <a className="owner-mine-item" href={ownerHash('make')} aria-current={editing ? undefined : 'true'}><span className="owner-mine-new">New</span><span>New look</span></a>
          {mine.map(look => (
            <a key={look.id} className="owner-mine-item" href={ownerHash('make', look.id)} aria-current={editing?.id === look.id ? 'true' : undefined}>
              <GlowTile look={drawMake(look.make)} points={points} /><span>{look.name}</span>
            </a>
          ))}
        </div>
      )}
      <div className="owner-make-grid">
        <section className="owner-box">
          <h3>Colors</h3>
          <div className="owner-palettes" role="group" aria-label="Colors" data-testid="make-colors">
            {OWNER_PALETTES.map(palette => (
              <button key={palette.id} type="button" className="owner-palette" aria-pressed={paletteOfMake(make)?.id === palette.id} data-testid={`make-colors-${palette.id}`}
                onClick={() => set_({ colors: [...palette.colors] })}>
                <i style={{ '--stops': palette.colors.join(',') }} aria-hidden="true" /><span>{palette.name}</span>
              </button>
            ))}
            <button type="button" className="owner-palette" aria-pressed={own} data-testid="make-colors-own" onClick={() => { if (!own) set_({ colors: paletteFromPair(...pair) }); }}>
              <i style={{ '--stops': (own ? make.colors : paletteFromPair(...pair)).join(',') }} aria-hidden="true" /><span>Your own</span>
            </button>
          </div>
          {own && (
            <div className="owner-pair">
              {['First color', 'Second color'].map((label, index) => (
                <label key={label}><span>{label}</span>
                  <input type="color" value={pair[index]} data-testid={`make-color-${index}`}
                    onChange={event => set_({ colors: paletteFromPair(...pair.map((color, i) => (i === index ? event.target.value : color))) })} />
                </label>
              ))}
            </div>
          )}
        </section>
        <section className="owner-box">
          <h3>Movement</h3>
          <div className="owner-chips owner-chips-wrap" role="group" aria-label="Movement" data-testid="make-movements">
            {OWNER_MOVEMENTS.map(item => (
              <button key={item.id} type="button" className="owner-chip" aria-pressed={make.movement === item.id} data-testid={`make-movement-${item.id}`} onClick={() => set_({ movement: item.id })}>{item.name}</button>
            ))}
          </div>
          <p>{OWNER_MOVEMENTS.find(item => item.id === make.movement).line}</p>
          <SliderField label="Pace" word={paceWord(make.pace)} value={make.pace} onChange={pace => set_({ pace })} testId="make-pace" />
          <SliderField label="Size" word={sizeWord(make.size)} value={make.size} onChange={size => set_({ size })} testId="make-size" />
          <button type="button" className="btn" data-testid="make-surprise" onClick={() => setMake(current => surpriseMake(Math.floor(Math.random() * 2 ** 31), current))}><Dice />Surprise me</button>
        </section>
      </div>
      <section className="owner-box">
        <h3>Name</h3>
        <NameField value={title} label="Name of this look" testId="make-name" onSave={setName} />
        <div className="owner-actions">
          <button type="button" className="btn primary" data-testid="make-keep" disabled={!plays || full || busy} onClick={() => void keep()}>{editing ? 'Save the change' : 'Keep this look'}</button>
          {!away && <button type="button" className="btn" data-testid="make-try" aria-pressed={trying === 'on'} disabled={!plays || busy || trying === 'starting'}
            onClick={() => void (trying ? stop() : start())}>{trying === 'on' ? 'Stop' : trying ? 'Starting' : `See it on ${pieceName}`}</button>}
        </div>
        {(note || !plays || full) && <p className="owner-note" role="status">{note || (!plays ? MADE_NEEDS_UPDATE : `You have made ${OWNER_LIMITS.made} looks. Remove one to make another.`)}</p>}
      </section>
    </div>
  );
}

/* The left panel of Patterns: its four tabs, and the bodies of Design, Lab and
   Sound. Each body takes what the Adjust rows take (the comps record, the
   selected rows, one write function) and holds no other state of its own, so it
   can sit in either column. What they write is ordinary swatches (lib/rework.js):
   Library, Layout's Swatches, Adjust and the card read the same ones. */
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { builtRecipeOfSwatch, removeSwatch, swatchOf, updateSwatch } from '../lib/groupings.js';
import { adjustOwnLook, adjustRows, readAdjust, rowsInWords, shortSwatchName } from '../lib/adjust.js';
import {
  CHARACTERS, characterOf, freeName, keepAs, playIdea, recipeFor, reworkRows, tileIdOf, withCharacter, yoursOf,
} from '../lib/rework.js';
import { BUILT_LIMITS, isBuiltPatternId } from '../lib/builtPattern.js';
import { registerBuiltPatterns } from '../lib/builtPatternRegistry.js';
import { PALETTE_MAX_STOPS, canRecolour, recolouredPreviewId } from '../lib/lookPalette.js';
import { LAYER_KINDS, addLayer, kindOf, layerControls, removeLayerAt, updateLayer, withPalette } from '../lib/patternBuilder.js';
import { paceOf } from '../lib/patternPace.js';
import { LOOK_SPEED_SLIDER_MAX, LOOK_SPEED_SLIDER_MIN, lookSpeedToSliderValue, sliderValueToLookSpeed } from '../lib/controlScale.js';
import { readMood } from '../lib/moodReader.js';
import { moodWall } from '../lib/moodWall.js';
import { labRecipeFromBuilt } from '../lib/patternConvert.js';
import { writePatternLabEditHandoff } from '../lib/patternEditSession.js';
import { REACT_STRENGTH_MIN, normalizeReact, reactAtStrength, reactStrength, reactStyle } from '../lib/soundReaction.js';
import { soundSource } from '../lib/soundSourceControl.js';
import { INPUT_FILE_ACCEPT, inputBandNames, lightInput } from '../lib/lightInputs.js';
import { currentSoundLevels, sampleSound } from '../lib/soundLevelStore.js';
import { getCardLinkState, isCardLinkConnected, subscribeCardLink } from '../lib/cardLink.js';
import { swatchEntry } from '../components/layout/layers/PatternPanel.jsx';
import { useReorder } from '../components/layout/layers/PatternBuilder.jsx';
import { DeleteQuestion, deleteWhere } from '../components/layout/layers/SwatchWhere.jsx';
import { overlayHistoryStep } from '../components/layout/layers/overlayStore.js';
import PatternShapeTile from './PatternShapeTile.jsx';
import { REAL_PATTERN_BY_ID } from './v3-data.js';
import { PATTERN_TABS, patternTabOf } from './pattern-tabs.js';
import './patterns-tabs.css';

export function PatternTabs({ tab, onTab }) {
  const open = patternTabOf(tab);
  const onKeyDown = event => {
    const by = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!by) return;
    event.preventDefault();
    const next = PATTERN_TABS[(PATTERN_TABS.indexOf(open) + by + PATTERN_TABS.length) % PATTERN_TABS.length];
    onTab(next.tab);
    event.currentTarget.querySelector(`[data-testid="room-tab-${next.id}"]`)?.focus();
  };
  return (
    <div className="pt-tabs" role="tablist" aria-label="Patterns panel" onKeyDown={onKeyDown}>
      {PATTERN_TABS.map(item => (
        <button key={item.id} type="button" role="tab" className="pt-tab" aria-selected={item === open} tabIndex={item === open ? 0 : -1}
                data-testid={`room-tab-${item.id}`} onClick={() => { if (item.tab !== tab) onTab(item.tab); }}>{item.label}</button>
      ))}
    </div>
  );
}

const gradient = stops => `linear-gradient(90deg, ${stops.length > 1 ? stops.join(', ') : `${stops[0]}, ${stops[0]}`})`;

// A pattern drawn on the piece's own lines, or as its colors before lights are placed.
function Picture({ patternId, palette = null, colors, piece, live = false }) {
  const shown = palette ? recolouredPreviewId(patternId, { id: 'custom', stops: palette }) : patternId;
  const strip = <span className="pt-tile-strip" style={{ background: gradient(colors) }}/>;
  return piece ? <PatternShapeTile patternId={shown} palette={colors} piece={piece} live={live} fallback={strip}/> : strip;
}

function Tile({ name, badge = '', on, testId, onClick, onDoubleClick, title, ...picture }) {
  const [over, setOver] = useState(false);
  return (
    <button type="button" className="pt-tile" aria-pressed={on} data-testid={testId} title={title || name} onClick={onClick} onDoubleClick={onDoubleClick}
            onMouseEnter={() => setOver(true)} onMouseLeave={() => setOver(false)}>
      <span className="pt-tile-pic"><Picture {...picture} live={on || over}/></span>
      <span className="pt-tile-name">{name}</span>
      {badge && <span className="pt-tile-badge">{badge}</span>}
    </button>
  );
}

const MADE_IN = { design: 'Design', lab: 'Lab' };

/** Library's first shelf: the patterns made here, in Design, Lab or Layout. */
export function YoursShelf({ groupings, selectedId, piece, query = '', onPick, onRework }) {
  const words = query.trim().toLowerCase();
  const mine = yoursOf(groupings).filter(swatch => !words || swatch.name.toLowerCase().includes(words));
  const entries = mine.map(swatch => swatchEntry(groupings, swatch.id)).filter(Boolean).reverse();
  if (!entries.length) return null;
  return (
    <section className="pt-yours" data-testid="patterns-yours" aria-label="Yours">
      <h3 className="pt-kicker">Yours</h3>
      <div className="pt-tiles">
        {entries.map(entry => (
          <Tile key={entry.id} name={entry.name} badge={MADE_IN[entry.made]} on={entry.id === selectedId} testId={`yours-${entry.id}`}
                patternId={entry.patternId} palette={entry.palette?.stops} colors={entry.pattern.pal} piece={piece}
                title={`${entry.name}. Double-click to rework it in Lab.`} onClick={() => onPick(entry.id)} onDoubleClick={() => onRework(entry.id)}/>
        ))}
      </div>
    </section>
  );
}

// What the selected rows play, one entry for each pattern with the rows that play it.
function usePlaying({ groupings, groupingId, refs, stripIds, playlist, lookOf }) {
  const { playing } = readAdjust(groupings, groupingId, refs, { stripIds, playlist });
  const found = [...new Set(playing.map(source => source.swatchId))].map(id => ({
    ...swatchEntry(groupings, id), refs: playing.filter(source => source.swatchId === id).map(source => source.ref),
  })).filter(entry => entry.patternId);
  if (found.length || !lookOf || !stripIds.length) return { entries: found, own: null };
  // Rows the comp gives no pattern play the piece's own look; a change puts it on them first.
  const own = lookOf(stripIds[0]);
  const entry = own?.patternId ? swatchEntry(groupings, own.patternId) : null;
  return { entries: entry ? [{ ...entry, ...(Number.isFinite(own.speed) ? { speed: own.speed } : {}), refs }] : [], own: entry ? own : null };
}

function NameAndKeep({ value, onChange, button, disabled = false, onKeep, children }) {
  return (
    <form className="pt-foot" onSubmit={event => { event.preventDefault(); if (!disabled && value.trim()) onKeep(value.trim()); }}>
      <input type="text" className="pt-name" value={value} aria-label="Name" data-testid="keep-name" maxLength={48} onChange={event => onChange(event.target.value)}/>
      <button type="submit" className="btn primary" data-testid="keep-yours" disabled={disabled || !value.trim()}>{button}</button>
      {children}
    </form>
  );
}

const MOODS = [
  { id: 'calm', label: 'Calm', words: 'calm' },
  { id: 'warm', label: 'Warm', words: 'warm fire ember' },
  { id: 'water', label: 'Water', words: 'water ocean' },
  { id: 'lively', label: 'Lively', words: 'lively bright party' },
];
const IDEAS = 6;

export function DesignPanel({ groupings, groupingId, refs, place, piece, playlist = null, update, onOpenFull }) {
  const [mood, setMood] = useState('calm');
  const [turn, setTurn] = useState(0);
  const cardLink = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const { patternBank, lookPalette } = (isCardLinkConnected(cardLink) && cardLink?.readiness?.capabilities) || {};
  const known = isCardLinkConnected(cardLink) && Boolean(cardLink?.readiness?.capabilities);
  const ideas = useMemo(() => {
    const wall = moodWall(readMood(MOODS.find(item => item.id === mood).words), {
      turn, count: IDEAS, wildness: 0.5, capabilities: known ? { patternBank, lookPalette } : null,
    });
    // The pictures draw a recipe by its id, so Studio has to know it before anyone picks it.
    for (const tile of wall) if (!tile.patternId) registerBuiltPatterns({ [tile.id.slice(6)]: tile.recipe });
    return wall;
  }, [mood, turn, known, patternBank, lookPalette]);

  const playing = readAdjust(groupings, groupingId, refs).swatchIds;
  const swatch = playing.length === 1 ? swatchOf(groupings, playing[0]) : null;
  const chosen = swatch ? ideas.find(tile => tile.id === tileIdOf(swatch)) : null;
  // The idea that plays and was not kept: it makes way for the next one.
  const passing = useRef(null);
  const [kept, setKept] = useState(() => new Set());
  const isKept = Boolean(chosen && kept.has(swatch.id));
  const [name, setName] = useState('');
  useEffect(() => { setName(chosen ? swatch.name : ''); }, [chosen?.id, swatch?.name]); // eslint-disable-line react-hooks/exhaustive-deps

  const tryIdea = tile => {
    let played = null;
    update(current => {
      played = playIdea(current, groupingId, refs, tile, { passing: passing.current, playlist });
      return played.state;
    });
    passing.current = played?.made ? played.swatchId : null;
  };
  const keep = label => {
    const id = swatch.id;
    update(current => updateSwatch(current, id, { name: label === swatch.name ? label : freeName(current, label), made: 'design' }));
    passing.current = null;
    setKept(before => new Set(before).add(id));
  };
  return (
    <div className="pt-body" role="tabpanel" aria-label="Design" data-testid="design-panel">
      <div className="pt-scroll">
        <h3 className="pt-title">New patterns for this piece</h3>
        <div className="pt-chips" role="group" aria-label="Mood">
          {MOODS.map(item => (
            <button key={item.id} type="button" className="pt-chip" aria-pressed={mood === item.id} data-testid={`design-mood-${item.id}`}
                    onClick={() => { setMood(item.id); setTurn(0); }}>{item.label}</button>
          ))}
        </div>
        <p className="pt-line">{`Click one to see it on ${place || 'the piece'}.`}</p>
        <div className="pt-tiles is-ideas" data-testid="design-ideas">
          {ideas.map(tile => (
            <Tile key={tile.id} name={tile.name} on={tile === chosen} testId="design-idea" piece={piece}
                  patternId={tile.patternId || tile.id} palette={tile.patternId ? tile.stops : null} colors={tile.palette} onClick={() => tryIdea(tile)}/>
          ))}
        </div>
        <div className="pt-row">
          <button type="button" className="btn" data-testid="design-more" onClick={() => setTurn(turn + 1)}>Six more</button>
          <button type="button" className="btn" data-testid="design-open-full" title="Give each part of the piece its own movement" onClick={onOpenFull}>Design part by part</button>
        </div>
      </div>
      {chosen && <NameAndKeep value={name} onChange={setName} button={isKept && name.trim() === swatch.name ? 'Kept in Yours' : 'Keep in Yours'}
                              disabled={isKept && name.trim() === swatch.name} onKeep={keep}/>}
    </div>
  );
}

const PICK_COLOR = '#ffffff';

function ColorStops({ stops, most, onChange }) {
  const input = useRef(null);
  const [at, setAt] = useState(null);
  const reorder = useReorder((from, to) => {
    const next = [...stops];
    next.splice(to, 0, ...next.splice(from, 1));
    onChange(next);
    setAt(null);
  });
  const open = index => { setAt(index); requestAnimationFrame(() => input.current?.click()); };
  return (
    <div className="pt-group" data-testid="lab-colors">
      <h4 className="pt-kicker">Colors, in order</h4>
      <div className="pt-gradient" style={{ background: gradient(stops) }} aria-hidden="true"/>
      <div className="pt-stops">
        {stops.map((color, index) => (
          // eslint-disable-next-line react/no-array-index-key
          <span key={index} className="pt-stop-wrap" {...reorder(index)}>
            <button type="button" className="pt-stop" style={{ background: color }} aria-pressed={at === index} data-testid={`lab-color-${index}`}
                    aria-label={`Color ${index + 1}, ${color}`} title="Click to change it. Drag to move it." onClick={() => open(index)}/>
          </span>
        ))}
        {stops.length < most && <button type="button" className="btn" data-testid="lab-color-add"
                                        onClick={() => { onChange([...stops, stops.at(-1)]); open(stops.length); }}>Add color</button>}
        {at !== null && at < stops.length && stops.length > BUILT_LIMITS.paletteMin && (
          <button type="button" className="btn" data-testid="lab-color-remove" onClick={() => { onChange(stops.filter((_, index) => index !== at)); setAt(null); }}>Remove color</button>
        )}
        <input ref={input} type="color" className="pt-color-input" tabIndex={-1} aria-hidden="true" value={stops[at ?? 0] || PICK_COLOR} data-testid="lab-color-input"
               onChange={event => { if (at !== null) onChange(stops.map((color, index) => (index === at ? event.target.value : color)), `color-${at}`); }}/>
      </div>
    </div>
  );
}

function Fader({ label, value, min, max, shown, testId, disabled, onChange }) {
  return (
    <label className="pt-group pt-fader">
      <span className="pt-kicker">{label}</span>
      <span className="pt-fader-row">
        <input type="range" min={min} max={max} step={1} value={value} disabled={disabled} aria-label={label} data-testid={testId} onChange={event => onChange(Number(event.target.value))}/>
        <output className="pt-value">{shown}</output>
      </span>
    </label>
  );
}

const Segments = ({ label, options, value, testId, onPick }) => (
  <div className="pt-segments" role="group" aria-label={label}>
    {options.map(option => (
      <button key={option.id} type="button" aria-pressed={value === option.id} data-testid={`${testId}-${option.id}`} title={option.title} onClick={() => onPick(option.id)}>{option.label}</button>
    ))}
  </div>
);

// Which of several patterns the panel is about, when the selected rows play more than one.
function WhichPattern({ entries, current, onPick }) {
  if (entries.length < 2) return null;
  return (
    <div className="pt-chips" role="group" aria-label="Which pattern" data-testid="lab-which">
      {entries.map(entry => (
        <button key={entry.id} type="button" className="pt-chip" aria-pressed={entry === current} onClick={() => onPick(entry.refs[0])}>
          <i style={{ background: gradient(entry.pattern.pal) }} aria-hidden="true"/>{shortSwatchName(entry)}
        </button>
      ))}
    </div>
  );
}

const Nothing = ({ testId, place }) => (
  <div className="pt-body" role="tabpanel" data-testid={testId}><div className="pt-scroll"><p className="pt-line">{`Nothing plays on ${place || 'the piece'} yet. Pick a pattern in Library first.`}</p></div></div>
);

export function LabPanel({
  groupings, groupingId, refs, place, nameOf = () => '', stripIds = [], playlist = null, stripNames = null, lookOf = null, update, projectId, onOpenFull,
}) {
  const { entries, own } = usePlaying({ groupings, groupingId, refs, stripIds, playlist, lookOf });
  const [row, setRow] = useState('');
  const current = entries.find(entry => entry.refs.includes(row)) || entries[0];
  const [name, setName] = useState('');
  const [adding, setAdding] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState('');
  const mine = Boolean(current?.custom && shortSwatchName(current) === current.name);
  useEffect(() => {
    setName(!current ? '' : mine ? current.name : freeName(groupings, `My ${shortSwatchName(current)}`));
    setAsking(false); setError('');
  }, [current?.id, current?.name]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!current) return <Nothing testId="lab-panel" place={place}/>;

  const label = shortSwatchName(current);
  const rows = current.refs;
  const here = rows.length === refs.length && entries.length === 1 ? place : rows.length === 1 ? nameOf(rows[0]) : rowsInWords(rows);
  const options = { stripIds, playlist, place: here };
  const step = key => (key ? { history: overlayHistoryStep(`lab:${key}:${groupingId}:${rows.join()}`) } : undefined);
  const write = (change, key) => update(state => change(own ? adjustOwnLook(state, groupingId, refs, own, {}, options) : state), step(key));
  const palette = REAL_PATTERN_BY_ID.get(current.patternId)?.pal || current.pattern.pal;
  const patch = (value, key) => write(state => adjustRows(state, groupingId, rows, value, options), key);
  const rework = (change, key) => write(state => reworkRows(state, groupingId, rows, current.id, change, { ...options, palette }).state, key);

  const layered = isBuiltPatternId(current.patternId);
  const recipe = recipeFor(groupings, current.id, palette);
  const direct = !layered && canRecolour(current.patternId);
  const stops = layered || !direct ? recipe.palette : (current.palette?.stops || palette).slice(0, PALETTE_MAX_STOPS);
  const setColors = (next, key) => (direct ? patch({ palette: { id: 'custom', stops: next } }, key) : rework(value => withPalette(value, next), key));
  const pace = paceOf(current.patternId, current.speed);
  const extras = layered ? recipe.layers.map((layer, index) => ({ layer, index })).slice(1).reverse() : [];
  const base = layered ? recipe.layers[0] : null;

  const keep = value => write(state => (mine && value !== current.name ? updateSwatch(state, current.id, { name: freeName(state, value) })
    : keepAs(state, groupingId, rows, current.id, freeName(state, value), options).state));
  const remove = () => { setAsking(false); update(state => removeSwatch(state, current.id)); };
  const openFull = () => {
    const handed = writePatternLabEditHandoff(projectId, layered
      ? { id: '', label, patternLabRecipe: labRecipeFromBuilt(recipe, { name: label }) }
      : { id: '', label, defaultLook: { patternId: current.patternId, speed: current.speed, brightness: current.brightness, hueShift: current.hueShift } });
    if (!handed.ok) { setError(handed.error); return; }
    onOpenFull();
  };
  return (
    <div className="pt-body" role="tabpanel" aria-label="Lab" data-testid="lab-panel">
      <div className="pt-scroll">
        <h3 className="pt-title" data-testid="lab-title">{`Rework ${label}`}</h3>
        <WhichPattern entries={entries} current={current} onPick={setRow}/>
        {!layered && <p className="pt-line" data-testid="lab-note">{direct
          ? `Character and layers make a new version: ${label}'s colors, with new movement.`
          : `Your first change makes a new version: ${label}'s colors, with new movement.`}</p>}
        <ColorStops key={`${groupingId}:${rows.join()}`} stops={stops} most={direct ? PALETTE_MAX_STOPS : BUILT_LIMITS.paletteMax} onChange={setColors}/>
        <Fader label="One full change takes" testId="lab-pace" min={LOOK_SPEED_SLIDER_MIN} max={LOOK_SPEED_SLIDER_MAX}
               value={LOOK_SPEED_SLIDER_MAX - lookSpeedToSliderValue(current.speed)} shown={pace?.short || `${current.speed.toFixed(2)}×`}
               onChange={value => patch({ speed: sliderValueToLookSpeed(LOOK_SPEED_SLIDER_MAX - value) }, 'pace')}/>
        <div className="pt-group">
          <h4 className="pt-kicker">Character</h4>
          <Segments label="Character" testId="lab-character" value={layered ? characterOf(recipe) : ''} options={CHARACTERS} onPick={id => rework(value => withCharacter(value, id))}/>
        </div>
        <div className="pt-group" data-testid="lab-layers">
          <h4 className="pt-kicker">On top of it</h4>
          {extras.map(({ layer, index }) => {
            const { kind, amount, colorIndex } = layerControls(layer);
            const words = kindOf(layer).label;
            return (
              <div key={index} className="pt-layer" data-testid={`lab-layer-${index}`}>
                <i style={{ background: kind === 'solid' || kind === 'sparkle' ? recipe.palette[colorIndex] : gradient(recipe.palette) }} aria-hidden="true"/>
                <span className="pt-layer-name">{words}</span>
                <input type="range" min="0" max="100" step="1" value={amount} aria-label={`How much ${words.toLowerCase()}`} title="How much of it shows" data-testid={`lab-layer-amount-${index}`}
                       onChange={event => { const next = Number(event.target.value); rework(value => updateLayer(value, index, { amount: next }), `amount-${index}`); }}/>
                <button type="button" className="btn" data-testid={`lab-layer-remove-${index}`} onClick={() => rework(value => removeLayerAt(value, index))}>Remove</button>
              </div>
            );
          })}
          {adding && (
            <div className="pt-chips" role="group" aria-label="Add a layer">
              {LAYER_KINDS.filter(kind => kind.id !== 'solid').map(kind => (
                <button key={kind.id} type="button" className="pt-chip" title={kind.hint} data-testid={`lab-add-${kind.id}`}
                        onClick={() => { setAdding(false); rework(value => addLayer(value.layers.length < BUILT_LIMITS.layers ? value : removeLayerAt(value, value.layers.length - 1), kind.id)); }}>{kind.label}</button>
              ))}
            </div>
          )}
          {(!base || recipe.layers.length < BUILT_LIMITS.layers) && !adding && (
            <button type="button" className="btn" data-testid="lab-layer-add" onClick={() => setAdding(true)}>{extras.length ? 'Add another layer' : 'Add a layer'}</button>
          )}
        </div>
        <div className="pt-row">
          <button type="button" className="btn" data-testid="lab-open-full" title="Every control, recordings and exports" onClick={openFull}>Open the full Lab</button>
          {mine && <button type="button" className="btn" data-testid="lab-delete" onClick={() => { if (deleteWhere(groupings, playlist, current.id).total) setAsking(true); else remove(); }}>Delete</button>}
        </div>
        {error && <p className="pt-line" role="alert">{error}</p>}
        {asking && <DeleteQuestion name={current.name} where={deleteWhere(groupings, playlist, current.id, stripNames)} outcome="lose this pattern" onConfirm={remove} onCancel={() => setAsking(false)}/>}
      </div>
      <NameAndKeep value={name} onChange={setName} onKeep={keep} button={!mine ? 'Keep in Yours' : name.trim() !== current.name ? 'Rename' : 'Keep a copy'}/>
    </div>
  );
}

const DOES = [
  { id: 'off', label: 'Stays still' },
  { id: 'pulse', label: 'Pulses with the bass' },
  { id: 'kick', label: 'Rings out on each beat' },
  { id: 'swell', label: 'Fills up as it gets louder' },
  { id: 'bloom', label: 'Climbs in color with the voice' },
  { id: 'sparkle', label: 'Sparkles on high notes' },
  { id: 'full', label: 'Does all of it at once' },
];
const LISTEN = [
  { id: 'mic', label: 'Microphone', title: lightInput('mic').hint },
  { id: 'file', label: 'A song', title: lightInput('file').hint },
  { id: 'tab', label: 'A browser tab', title: lightInput('tab').hint },
];

// Three bars of what is heard. They read the sound store from an animation frame, so React stays still.
function Levels({ names }) {
  const ref = useRef(null);
  useEffect(() => {
    let frame = 0;
    const tick = () => {
      sampleSound(performance.now());
      const { bass, mid, hi } = currentSoundLevels();
      [bass, mid, hi].forEach((level, index) => ref.current?.children[index]?.style.setProperty('--level', String(Math.max(0, Math.min(1, level || 0)))));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);
  return <div ref={ref} className="pt-levels" data-testid="sound-levels">{names.map(name => <span key={name} className="pt-level"><i aria-hidden="true"/><b>{name}</b></span>)}</div>;
}

export function SoundPanel({ groupings, groupingId, refs, place, compName = '', stripIds = [], playlist = null, lookOf = null, update, onOpenFull }) {
  const { entries, own } = usePlaying({ groupings, groupingId, refs, stripIds, playlist, lookOf });
  const source = useSyncExternalStore(soundSource.subscribe, soundSource.getState, soundSource.getState);
  const chooser = useRef(null);
  if (!entries.length) return <Nothing testId="sound-panel" place={place}/>;
  const label = entries.length > 1 ? `${entries.length} patterns` : shortSwatchName(entries[0]);
  const verb = entries.length > 1 ? 'answer' : 'answers';
  const reacts = entries.map(entry => normalizeReact(entry.react));
  const same = reacts.every(react => JSON.stringify(react) === JSON.stringify(reacts[0]));
  const styles = [...new Set(reacts.map(react => (react ? reactStyle(react) || 'custom' : 'off')))];
  const does = styles.length === 1 ? styles[0] : '';
  const strength = reactStrength(reacts[0]);
  const options = { stripIds, playlist, place };
  const edit = (react, key) => update(state => (own ? adjustOwnLook(state, groupingId, refs, own, { react }, options) : adjustRows(state, groupingId, refs, { react }, options)),
    key ? { history: overlayHistoryStep(`sound:${key}:${groupingId}:${refs.join()}`) } : undefined);
  const listen = id => {
    if (source.mode === id) { soundSource.stop(); return; }
    if (INPUT_FILE_ACCEPT[id]) { chooser.current.value = ''; chooser.current.click(); return; }
    void soundSource.startInput(id);
  };
  const other = source.mode !== 'off' && !LISTEN.some(item => item.id === source.mode);
  return (
    <div className="pt-body" role="tabpanel" aria-label="Sound" data-testid="sound-panel">
      <div className="pt-scroll">
        <h3 className="pt-title" data-testid="sound-title">{`How ${label} ${verb} to music`}</h3>
        <div className="pt-group">
          <h4 className="pt-kicker">Listen to</h4>
          <Segments label="Listen to" testId="sound-from" value={source.mode} options={LISTEN} onPick={listen}/>
          <input ref={chooser} type="file" hidden accept={INPUT_FILE_ACCEPT.file} data-testid="sound-song"
                 onChange={event => { const file = event.target.files?.[0]; if (file) void soundSource.startInput('file', { file }); }}/>
          {source.error ? <p className="pt-line" role="alert" data-testid="sound-panel-error">{source.error}</p>
            : (source.mode === 'file' || other) && <p className="pt-line">{other ? `Following ${lightInput(source.mode)?.name || 'a silent test sound'}.` : source.label}</p>}
        </div>
        <Levels names={source.mode === 'off' || source.mode === 'test' ? ['Deep', 'Middle', 'High'] : ['mic', 'file', 'tab'].includes(source.mode) ? ['Deep', 'Middle', 'High'] : inputBandNames(source.mode)}/>
        <div className="pt-group">
          <h4 className="pt-kicker">What the light does</h4>
          <div className="pt-does" role="group" aria-label="What the light does">
            {DOES.map(item => (
              <button key={item.id} type="button" aria-pressed={does === item.id} data-testid={`sound-does-${item.id}`}
                      onClick={() => edit(item.id === 'off' ? 'off' : reactAtStrength(item.id, same ? strength : 100))}>{item.label}</button>
            ))}
          </div>
          {styles.includes('custom') && <p className="pt-line">This one has its own mix, set in Layout's Swatch options.</p>}
        </div>
        <Fader label="How strongly" testId="sound-strength" min={REACT_STRENGTH_MIN} max={100} value={strength} disabled={!does || does === 'off' || does === 'custom'}
               shown={same ? `${strength}%` : 'Mixed'} onChange={value => edit(reactAtStrength(does, value), 'strength')}/>
        <p className="pt-line">{`Saved with ${compName || 'this comp'}. ${entries.length > 1 ? 'They keep their' : `${label} keeps its`} own colors and speed.`}</p>
      </div>
      <div className="pt-foot">
        <button type="button" className="btn" data-testid="sound-open-full" onClick={onOpenFull}>Open live show</button>
      </div>
    </div>
  );
}

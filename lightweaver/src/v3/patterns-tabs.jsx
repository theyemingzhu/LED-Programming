/* The left panel of Patterns: its two tabs, Library's shelf of your own patterns,
   and Ideas. What they write is ordinary swatches (lib/rework.js): Library,
   Layout's Swatches, Adjust and the card read the same ones. */
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { swatchOf, updateSwatch } from '../lib/groupings.js';
import { readAdjust, shortSwatchName } from '../lib/adjust.js';
import { freeName, playIdea, recipeFor, tileIdOf, yoursOf } from '../lib/rework.js';
import { IDEA_WAYS, ideasFor } from '../lib/ideas.js';
import { SHOW_MOODS } from '../lib/showMoods.js';
import { registerBuiltPatterns } from '../lib/builtPatternRegistry.js';
import { recolouredPreviewId } from '../lib/lookPalette.js';
import { getCardLinkState, isCardLinkConnected, subscribeCardLink } from '../lib/cardLink.js';
import { swatchEntry } from '../components/layout/layers/PatternPanel.jsx';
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

function Tile({ name, title = name, on, testId, onClick, ...picture }) {
  const [over, setOver] = useState(false);
  return (
    <button type="button" className="pt-tile" aria-pressed={on} data-testid={testId} title={title} onClick={onClick}
            onMouseEnter={() => setOver(true)} onMouseLeave={() => setOver(false)}>
      <span className="pt-tile-pic"><Picture {...picture} live={on || over}/></span>
      <span className="pt-tile-name">{name}</span>
    </button>
  );
}

// What a show made carries the show's name in front ("Hearth body"). Under that
// name as a heading, the tile says only which one it is.
const showOf = name => SHOW_MOODS.find(mood => name.startsWith(`${mood.name} `))?.name || '';
const withoutShow = (name, show) => { const rest = name.slice(show.length + 1); return rest[0].toUpperCase() + rest.slice(1); };
function shelvesOf(entries) {
  const shelves = new Map();
  for (const entry of entries) {
    const show = showOf(entry.name);
    shelves.set(show, [...(shelves.get(show) || []), entry]);
  }
  return [...shelves].map(([show, items]) => ({ show, items })).sort((a, b) => Boolean(a.show) - Boolean(b.show));
}

/** Library's first shelf: the patterns made here: kept from Ideas or Adjust, or built in Layout. */
export function YoursShelf({ groupings, selectedId, piece, query = '', onPick }) {
  const words = query.trim().toLowerCase();
  const mine = yoursOf(groupings).filter(swatch => !words || swatch.name.toLowerCase().includes(words));
  const entries = mine.map(swatch => swatchEntry(groupings, swatch.id)).filter(Boolean).reverse();
  if (!entries.length) return null;
  return (
    <section className="pt-yours" data-testid="patterns-yours" aria-label="Yours">
      {shelvesOf(entries).map(({ show, items }) => <React.Fragment key={show}>
      <h3 className="pt-kicker">{show || 'Yours'}</h3>
      <div className="pt-tiles">
        {items.map(entry => (
          <Tile key={entry.id} name={show ? withoutShow(entry.name, show) : entry.name} title={entry.name} on={entry.id === selectedId} testId={`yours-${entry.id}`}
                patternId={entry.patternId} palette={entry.palette?.stops} colors={entry.pattern.pal} piece={piece} onClick={() => onPick(entry.id)}/>
        ))}
      </div>
      </React.Fragment>)}
    </section>
  );
}

const IDEAS = 6;

export function IdeasPanel({ groupings, groupingId, refs, place, arrangement, piece, playlist = null, update, onOpenFull }) {
  const [way, setWay] = useState('');
  const [keeps, setKeeps] = useState({ colors: false, motion: false });
  const [turn, setTurn] = useState(0);
  const cardLink = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const known = isCardLinkConnected(cardLink) && Boolean(cardLink?.readiness?.capabilities);
  const { patternBank, lookPalette } = (known && cardLink.readiness.capabilities) || {};

  const playing = readAdjust(groupings, groupingId, refs).swatchIds;
  const swatch = playing.length === 1 ? swatchOf(groupings, playing[0]) : null;
  // The ideas grow from what played when they were asked for. An idea being tried
  // is no new start, or the six would change under the pointer.
  const [start, setStart] = useState(null);
  const shown = useRef([]);
  const rows = `${groupingId}|${refs.join()}`;
  const isIdea = Boolean(swatch && shown.current.includes(tileIdOf(swatch)));
  const from = isIdea && start?.rows === rows ? start : {
    rows, key: swatch ? `${swatch.id}|${tileIdOf(swatch)}` : '', label: swatch ? shortSwatchName(swatch) : '',
    recipe: swatch ? recipeFor(groupings, swatch.id, REAL_PATTERN_BY_ID.get(swatch.patternId)?.pal) : null,
  };
  if (from.rows !== start?.rows || from.key !== start?.key) setStart(from);

  const ideas = useMemo(() => {
    const wall = ideasFor({
      parent: from.recipe, way, keepColors: keeps.colors, keepMotion: keeps.motion, turn, count: IDEAS,
      capabilities: known ? { patternBank, lookPalette } : null,
    });
    // The pictures draw a recipe by its id, so Studio has to know it before anyone picks it.
    for (const tile of wall) if (!tile.patternId) registerBuiltPatterns({ [tile.id.slice(6)]: tile.recipe });
    return wall;
  }, [from.rows, from.key, way, keeps, turn, known, patternBank, lookPalette]); // eslint-disable-line react-hooks/exhaustive-deps
  shown.current = ideas.map(tile => tile.id);

  const chosen = swatch ? ideas.find(tile => tile.id === tileIdOf(swatch)) : null;
  // The idea that plays and was not kept: it makes way for the next one.
  const passing = useRef(null);
  const [kept, setKept] = useState(() => new Set());
  const [name, setName] = useState('');
  useEffect(() => { setName(chosen ? swatch.name : ''); }, [chosen?.id, swatch?.name]); // eslint-disable-line react-hooks/exhaustive-deps
  const done = Boolean(chosen && kept.has(swatch.id) && name.trim() === swatch.name);

  const tryIdea = tile => {
    let played = null;
    update(current => {
      played = playIdea(current, groupingId, refs, tile, { passing: passing.current, playlist });
      return played.state;
    });
    passing.current = played?.made ? played.swatchId : null;
  };
  const keep = event => {
    event.preventDefault();
    const label = name.trim();
    if (done || !label) return;
    const { id } = swatch;
    update(current => updateSwatch(current, id, { name: label === swatch.name ? label : freeName(current, label) }));
    passing.current = null;
    setKept(before => new Set(before).add(id));
  };
  const pickWay = id => {
    setWay(way === id ? '' : id);
    setTurn(0);
    // Warmer asks for other colors, and a surprise keeps nothing.
    if (id === 'warmer') setKeeps({ ...keeps, colors: false });
    if (id === 'surprise') setKeeps({ colors: false, motion: false });
  };
  const toggleKeep = key => {
    setKeeps({ ...keeps, [key]: !keeps[key] });
    if (!keeps[key] && (way === 'surprise' || (key === 'colors' && way === 'warmer'))) setWay('');
  };
  return (
    <div className="pt-body" role="tabpanel" aria-label="Ideas" data-testid="ideas-panel">
      <div className="pt-scroll">
        <div className="pt-group">
          <h3 className="pt-title" data-testid="ideas-title">{from.recipe && way !== 'surprise' ? `More like ${from.label}` : 'New patterns'}</h3>
          <div className="pt-preview-scope" data-testid="patterns-target">
            <span>Preview on <strong className="pl-target-layer">{place || 'Whole piece'}</strong></span>
            {arrangement && <span>{arrangement}</span>}
          </div>
        </div>
        <div className="pt-suggestions" role="group" aria-label="Pattern suggestions">
          {from.recipe && (
            <div className="pt-chips" role="group" aria-label="What to keep">
              <button type="button" className="pt-chip" aria-pressed={keeps.colors} data-testid="ideas-keep-colors" onClick={() => toggleKeep('colors')}>Keep its colors</button>
              <button type="button" className="pt-chip" aria-pressed={keeps.motion} data-testid="ideas-keep-motion" onClick={() => toggleKeep('motion')}>Keep its motion</button>
            </div>
          )}
          <div className="pt-chips" role="group" aria-label="Which way">
            {IDEA_WAYS.map(item => (
              <button key={item.id} type="button" className="pt-chip" aria-pressed={way === item.id} data-testid={`ideas-${item.id}`} onClick={() => pickWay(item.id)}>{item.label}</button>
            ))}
          </div>
          <div className="pt-tiles is-ideas" data-testid="ideas-tiles">
            {ideas.map(tile => (
              <Tile key={tile.id} name={tile.name} on={tile === chosen} testId="idea" piece={piece}
                    patternId={tile.patternId || tile.id} palette={tile.patternId ? tile.stops : null} colors={tile.palette} onClick={() => tryIdea(tile)}/>
            ))}
          </div>
          <div className="pt-chips">
            <button type="button" className="btn" data-testid="ideas-more" onClick={() => setTurn(turn + 1)}>Six more</button>
            <button type="button" className="btn" data-testid="ideas-open-full" title="Give each part of the piece its own movement" onClick={onOpenFull}>Design part by part</button>
          </div>
        </div>
      </div>
      {chosen && (
        <form className="pt-foot" onSubmit={keep}>
          <input type="text" className="pt-name" value={name} aria-label="Name" data-testid="ideas-name" maxLength={48} onChange={event => setName(event.target.value)}/>
          <button type="submit" className="btn primary" data-testid="ideas-keep" disabled={done || !name.trim()}>{done ? 'Kept in Yours' : 'Keep in Yours'}</button>
        </form>
      )}
    </div>
  );
}

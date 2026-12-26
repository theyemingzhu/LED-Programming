import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { getCardLinkState, isCardLinkConnected, subscribeCardLink } from '../../../lib/cardLink.js';
import { customSwatches } from '../../../lib/groupings.js';
import { renderBuiltPatternAt } from '../../../lib/builtPattern.js';
import { exploreWall } from '../../../lib/exploreGenerator.js';
import { captureOriginals, closeExplore, dropTile, keepTile, swatchesBefore, tryTile } from '../../../lib/exploreSession.js';
import { cardBankPreviewId } from '../../../lib/cardBankPatterns.js';
import { compilePattern, getNormBounds, renderPixelFrame } from '../../../lib/frameEngine.js';
import { readMood } from '../../../lib/moodReader.js';
import { moodWall } from '../../../lib/moodWall.js';
import { MoodField } from './MoodField.jsx';
import { buildExploreGeometry, fitBox } from './exploreGeometry.js';
import './explore.css';

// Explore: a wall of fifteen small copies of the artwork, each playing a
// different generated variation (lib/exploreGenerator.js). The owner chooses
// with his eyes. A tap TRIES a tile on the scope (the real Layout preview and
// the lights follow); a star KEEPS it as a swatch; "more like this" makes a new
// wall of its relatives; the three locks hold colour, motion or shape from the
// parent; Close to Wild sets how far variations stray. Back or Escape returns to
// the canvas. Nothing stays in the project unless it was starred (see
// lib/exploreSession.js): the tries run without history, and closing is one
// Undo step.
//
// A mood in plain words ("candlelit temple at dusk") fills the wall with looks
// for it instead (lib/moodReader.js, lib/moodWall.js). New wall then shows more
// for the same words.

const FRAME_MS = 83; // about 12 frames a second
const COUNT = 15;
const LIFT_PX = 6; // matches the pointer lift in layers/usePointerDrag.js: a press that moves further is a drag, not a try
const cardPlaysRecipes = capabilities => Number(capabilities?.layerRecipes) >= 1;

const Icon = {
  back: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3 5 8l5 5"/></svg>,
  star: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m8 2 1.8 3.7 4 .6-2.9 2.8.7 4L8 11.2 4.4 13.1l.7-4L2.200 6.300l4-.6z"/></svg>,
  similar: <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="5.500" cy="8" r="3"/><circle cx="10.500" cy="8" r="3"/></svg>,
  edit: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 13h2.500L13 5.500 10.500 3 3 10.500zM9 4.500l2.500 2.500"/></svg>,
  check: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 8.500 3.500 3.500L13 4.500"/></svg>,
  fresh: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.500-3.500M13 2.500v3h-3"/></svg>,
  lock: <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.500" y="7" width="9" height="6.500" rx="1.200"/><path d="M5.500 7V5a2.500 2.500 0 0 1 5 0v2"/></svg>,
  unlock: <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.500" y="7" width="9" height="6.500" rx="1.200"/><path d="M5.500 7V5a2.500 2.500 0 0 1 4.900-.7"/></svg>,
};

const LOCKS = [
  { id: 'colour', label: 'Color', title: 'Keep the colors of the pattern you are making relatives of' },
  { id: 'motion', label: 'Motion', title: 'Keep the speed and direction of the pattern you are making relatives of' },
  { id: 'shape', label: 'Shape', title: 'Keep the layers, size and spacing of the pattern you are making relatives of' },
];

const gradientOf = tile => `linear-gradient(90deg, ${(tile.palette || tile.recipe.palette).join(', ')})`;

// The colors of a tile's lights at time t, one [r, g, b, ...] list per run. A
// bank pattern is drawn by the engine the Layout preview uses.
function tilePainter(tile, geometry) {
  if (!tile.patternId) return t => geometry.runs.map(run => renderBuiltPatternAt(tile.recipe, run.dots, t));
  const patternId = cardBankPreviewId(tile.patternId, tile.stops);
  const activeFn = compilePattern(patternId);
  const { box } = geometry;
  const normBounds = getNormBounds([{ x: box.x, y: box.y }, { x: box.x + box.w, y: box.y + box.h }]);
  const strips = geometry.runs.map((run, i) => ({ id: `run${i}`, pts: run.dots }));
  return t => renderPixelFrame({ t, strips, patternId, activeFn, normBounds }).stripFrames.map(frame => frame.leds.flatMap(led => [led.r, led.g, led.b]));
}

const reduceMotion = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// One tile's picture: the artwork's lights as dots, the scope's lights coloured
// by the tile's recipe. It draws when the wall's clock ticks.
function TileCanvas({ tile, geometry, subscribe }) {
  const paint = useMemo(() => tilePainter(tile, geometry), [tile, geometry]);
  const canvasRef = useRef(null);
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 });
  const dimRef = useRef('');
  const draw = useCallback(t => {
    const canvas = canvasRef.current;
    const { w, h, dpr } = sizeRef.current;
    if (!canvas || !w || !h) return;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const { scale, ox, oy } = fitBox(geometry.box, w, h, 12);
    const radius = Math.min(4.2, Math.max(1.3, geometry.spacing * scale * 0.5));
    if (!dimRef.current) dimRef.current = getComputedStyle(canvas).getPropertyValue('--xp-dim').trim() || 'gray';
    ctx.fillStyle = dimRef.current;
    ctx.globalAlpha = 0.45;
    for (const dot of geometry.rest) {
      ctx.beginPath(); ctx.arc(dot.x * scale + ox, dot.y * scale + oy, radius * 0.8, 0, 6.2832); ctx.fill();
    }
    ctx.globalAlpha = 1;
    const colors = paint(t);
    geometry.runs.forEach((run, at) => {
      const bytes = colors[at];
      const dab = (dot, i) => {
        ctx.fillStyle = `rgb(${bytes[i * 3]} ${bytes[i * 3 + 1]} ${bytes[i * 3 + 2]})`;
        ctx.beginPath(); ctx.arc(dot.x * scale + ox, dot.y * scale + oy, radius, 0, 6.2832); ctx.fill();
      };
      run.dots.forEach(dab);
      run.twins.forEach(dot => dab(dot, dot.of));
    });
  }, [paint, geometry]);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const measure = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      sizeRef.current = { w: rect.width, h: rect.height, dpr };
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      draw(subscribe.now());
    };
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(canvas);
    return () => observer?.disconnect();
  }, [draw, subscribe]);
  useEffect(() => subscribe.add(draw), [draw, subscribe]);
  return <canvas ref={canvasRef} className="xp-canvas" aria-hidden="true"/>;
}

export function ExploreWall({ groupings, update, strips, art = strips, scope, onClose, onEditTile = null, closeRef = null, yieldTo = false, tileDrag = null }) {
  // What the visit plays on was fixed when it opened; the arrangement may change under it as tiles are tried.
  const { groupingId, grouping, targets, scopeLabel } = scope;
  const geometry = useMemo(() => buildExploreGeometry({ strips: art, grouping, targets }), [art, grouping, targets]);
  const [wildness, setWildness] = useState(0.4);
  const [locks, setLocks] = useState({ colour: false, motion: false, shape: false });
  const [parent, setParent] = useState(scope.parent?.recipe ? scope.parent : null); // { recipe, name } the wall is relatives of, or null (the Builder or a coded swatch can start it)
  const [seed, setSeed] = useState(() => (Date.now() % 100000) + 1);
  const [mood, setMood] = useState(null); // { read, turn }: the described mood the wall answers, or null
  const [triedId, setTriedId] = useState(null);
  const [keptIds, setKeptIds] = useState(() => new Set());
  const [cols, setCols] = useState(5);
  const rootRef = useRef(null);
  const pressRef = useRef(null); // where a press on a picture began, so a drag does not also count as a try
  const cardLink = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const capabilities = (isCardLinkConnected(cardLink) && cardLink?.readiness?.capabilities) || null;
  const recordingOnly = isCardLinkConnected(cardLink) && Boolean(cardLink?.readiness) && !cardPlaysRecipes(capabilities);

  // The session: what the scope played before, and every tile touched.
  const session = useRef({ originals: captureOriginals(grouping, targets), tiles: new Map(), visited: new Set(), tried: null, kept: new Set(), before: swatchesBefore(groupings), done: false });
  const latest = useRef({});
  latest.current = { update, groupingId, groupings, targets };

  const takenNames = useMemo(() => customSwatches(groupings).map(swatch => swatch.name), []); // eslint-disable-line react-hooks/exhaustive-deps
  // A card's answer can arrive as a new object with the same words in it; the wall only follows what it uses.
  const cardCan = capabilities ? JSON.stringify({ patternBank: capabilities.patternBank, lookPalette: capabilities.lookPalette }) : '';
  const wall = useMemo(() => (mood && !parent
    ? moodWall(mood.read, { turn: mood.turn, wildness, count: COUNT, takenNames, capabilities: cardCan ? JSON.parse(cardCan) : null })
    : exploreWall({ parent: parent?.recipe || null, seed, wildness, locks, count: COUNT, takenNames })
  ), [mood, parent, seed, wildness, locks, takenNames, cardCan]);

  // One clock for every tile, about 12 frames a second.
  const subscribers = useRef(new Set());
  const clock = useRef(0);
  const subscribe = useMemo(() => ({
    add(draw) { subscribers.current.add(draw); return () => subscribers.current.delete(draw); },
    now: () => (reduceMotion() ? 8 : clock.current),
  }), []);
  useEffect(() => {
    const started = performance.now();
    let last = 0; let frame = 0;
    const tick = now => {
      frame = requestAnimationFrame(tick);
      if (now - last < FRAME_MS) return;
      last = now;
      clock.current = reduceMotion() ? 8 : (performance.now() - started) / 1000 + 2;
      for (const draw of subscribers.current) draw(clock.current);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  // Columns follow the width: five when there is room, down to two.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width;
      setCols(width >= 820 ? 5 : width >= 640 ? 4 : width >= 440 ? 3 : 2);
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  const remember = tile => { session.current.tiles.set(tile.id, tile); session.current.visited.add(tile.id); };

  const tryOn = tile => {
    const s = session.current;
    remember(tile);
    const previous = s.tried;
    s.tried = tile.id;
    setTriedId(tile.id);
    latest.current.update(current => {
      let next = current;
      if (previous && previous !== tile.id && !s.kept.has(previous)) next = dropTile(next, previous, s.before);
      return tryTile(next, groupingId, targets, tile).state;
    }, { history: false });
  };

  const toggleStar = tile => {
    const s = session.current;
    remember(tile);
    if (s.kept.has(tile.id)) {
      s.kept.delete(tile.id);
      // A starred tile that is playing stays until another is tried; otherwise its swatch goes.
      if (s.tried !== tile.id) latest.current.update(current => dropTile(current, tile.id, s.before), { history: false });
    } else {
      s.kept.add(tile.id);
      latest.current.update(current => keepTile(current, tile).state, { history: false });
    }
    setKeptIds(new Set(s.kept));
  };

  const makeWall = (nextParent, nextSeed) => {
    setParent(nextParent);
    setSeed(nextSeed);
  };
  const moreLike = tile => makeWall({ recipe: tile.recipe, name: tile.name }, seed + 1);
  // Words the reader knows give a wall for them; it says so and changes nothing when it knows none.
  const describe = text => {
    const read = readMood(text);
    if (!read) return null;
    setParent(null);
    setMood({ read, turn: 0 });
    return read;
  };
  const newWall = () => {
    if (mood && !parent) { setMood({ ...mood, turn: mood.turn + 1 }); return; }
    const s = session.current;
    const base = parent || (s.tried && s.tiles.get(s.tried) ? { recipe: s.tiles.get(s.tried).recipe, name: s.tiles.get(s.tried).name } : null);
    makeWall(base, seed + 1);
  };
  const toggleLock = id => setLocks(current => {
    const next = { ...current, [id]: !current[id] };
    // Locking all three would make fifteen copies of one pattern.
    return next.colour && next.motion && next.shape ? current : next;
  });

  // Close: put the scope back (no history), then, if anything was starred, make
  // the kept result in ONE undoable step.
  const finish = useCallback(() => {
    const s = session.current;
    if (s.done || !s.visited.size) return;
    s.done = true;
    const { update: write, groupingId: id, targets: scoped } = latest.current;
    const visited = [...s.visited];
    write(current => closeExplore(current, id, s.originals, { visited, kept: [], tried: null, before: s.before }), { history: false });
    if (!s.kept.size) return;
    write(current => {
      let next = current;
      for (const tileId of s.kept) {
        const tile = s.tiles.get(tileId);
        if (!tile) continue;
        next = tileId === s.tried ? tryTile(next, id, scoped, tile).state : keepTile(next, tile).state;
      }
      return next;
    }, { history: true });
  }, []);

  const close = () => { finish(); onClose(); };
  // Use this: keep the tried tile as a swatch (as the star does) and leave it
  // playing on the scope. finish() applies a kept tried tile as one undo step.
  const useTried = () => {
    const s = session.current;
    if (!s.tried || !s.tiles.get(s.tried)) return;
    s.kept.add(s.tried);
    setKeptIds(new Set(s.kept));
    close();
  };
  // Edit in Builder: keep the tile as a swatch (as the star does), leave the wall
  // as Back does (one undo step for the visit), then hand the tile over so the
  // Builder opens on it. Explore and the Builder are never open together.
  const editTile = tile => {
    const s = session.current;
    remember(tile);
    s.kept.add(tile.id);
    close();
    onEditTile?.(tile.recipe, tile.name);
  };
  // Another panel needs the stage (the Pattern Builder, Swatch options): leave
  // exactly as Back does, so starred keeps stay and tried patterns go back.
  const closeLatest = useRef(close);
  closeLatest.current = close;
  useEffect(() => {
    if (!closeRef) return undefined;
    closeRef.current = () => closeLatest.current();
    return () => { closeRef.current = null; };
  }, [closeRef]);
  useEffect(() => { if (yieldTo) closeLatest.current(); }, [yieldTo]);
  // Attached once and reading the latest close through a ref: a listener that
  // is removed and added again while another key listener changes state can
  // miss the very Escape it is waiting for.
  const escapeRef = useRef(null);
  escapeRef.current = () => { finish(); onClose(); };
  useEffect(() => {
    const onKey = event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('dialog[open]')) return;
      event.preventDefault();
      escapeRef.current?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // Leaving Layout with the wall open puts everything back too.
  useEffect(() => () => finish(), [finish]);
  useEffect(() => { rootRef.current?.focus({ preventScroll: true }); }, []);

  // Pointer handlers for a picture or chip that can be carried to a layer, strip, LED or the Timeline.
  // They only lift after a few pixels, so a click still tries and a double-click still edits.
  const carry = tile => {
    const lift = typeof tileDrag === 'function' ? tileDrag(tile) : null;
    return {
      ...(lift || {}),
      onPointerDown: event => { pressRef.current = { x: event.clientX, y: event.clientY, moved: false }; lift?.onPointerDown?.(event); },
      onPointerMove: event => {
        const press = pressRef.current;
        if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) >= LIFT_PX) press.moved = true;
        lift?.onPointerMove?.(event);
      },
    };
  };
  const pressed = action => event => {
    const press = pressRef.current;
    pressRef.current = null;
    if (press?.moved) { event.preventDefault(); return; }
    action();
  };

  const keptTiles = [...keptIds].map(id => session.current.tiles.get(id)).filter(Boolean);
  const rows = Math.ceil(wall.length / cols);
  return (
    <section ref={rootRef} className="xp" tabIndex={-1} data-testid="explore" data-parent={parent?.name || undefined} aria-label="Explore patterns"
             style={{ '--xp-cols': cols, '--xp-rows': rows }}>
      <div className="xp-bar" data-testid="explore-bar">
        <button type="button" className="xp-icon" data-testid="explore-back" aria-label="Back to the canvas" title="Back to the canvas (Escape)" onClick={close}>{Icon.back}</button>
        {triedId && session.current.tiles.get(triedId) && (
          <button type="button" className="xp-icon" data-testid="explore-use" aria-label={`Use ${session.current.tiles.get(triedId).name}`}
                  title="Use this pattern and close" onClick={useTried}>{Icon.check}</button>
        )}
        <h2 className="xp-title">Explore</h2>
        <span className="xp-scope" data-testid="explore-scope" title="Close Explore and select a layer to try somewhere else.">{scopeLabel === 'whole piece' ? 'Trying on the whole piece' : `Trying on ${scopeLabel}`}</span>
        {keptTiles.length > 0 && (
          <div className="xp-kept" data-testid="explore-kept" role="group" aria-label="Kept">
            {keptTiles.map(tile => (
              <span key={tile.id} className={`xp-keep${triedId === tile.id ? ' is-tried' : ''}`} data-testid="explore-kept-chip">
                <button type="button" className="xp-keep-try" data-testid="explore-kept-try" aria-label={`Try ${tile.name}`} title={`Try ${tile.name}`}
                        {...carry(tile)} onClick={pressed(() => tryOn(tile))}>
                  <span className="xp-chip" aria-hidden="true" style={{ background: gradientOf(tile) }}/>
                  <span className="xp-keep-name">{tile.name}</span>
                </button>
                <button type="button" className="xp-icon xp-small xp-star" data-testid="explore-kept-star" aria-pressed="true" aria-label={`Remove ${tile.name} from swatches`}
                        title="Kept as a swatch. Press to remove it" onClick={() => toggleStar(tile)}>{Icon.star}</button>
              </span>
            ))}
          </div>
        )}
        <div className="xp-locks" role="group" aria-label="Keep from the pattern">
          {LOCKS.map(lock => (
            <button key={lock.id} type="button" className="xp-lock" data-testid={`explore-lock-${lock.id}`} aria-pressed={locks[lock.id]}
                    title={lock.title} onClick={() => toggleLock(lock.id)}>
              {locks[lock.id] ? Icon.lock : Icon.unlock}{lock.label}
            </button>
          ))}
        </div>
        <label className="xp-wild" title="How far the new patterns stray from the one they come from">
          <span>Close</span>
          <input type="range" min="0" max="1" step="0.05" value={wildness} data-testid="explore-wild" aria-label="Close to wild"
                 onChange={event => setWildness(Number(event.target.value))}/>
          <span>Wild</span>
        </label>
        <button type="button" className="xp-icon" data-testid="explore-new" aria-label="New wall" title="New wall" onClick={newWall}>{Icon.fresh}</button>
      </div>
      <MoodField onDescribe={describe} showing={Boolean(mood) && !parent}/>
      {recordingOnly && <p className="xp-note" data-testid="explore-recording-note">This card plays kept patterns as a 20 second recording. Update the card to play them live.</p>}
      <div className="xp-grid" data-testid="explore-grid">
        {wall.map(tile => {
          const tried = triedId === tile.id;
          const kept = keptIds.has(tile.id);
          return (
            <div key={tile.id} className={`xp-tile${tried ? ' is-tried' : ''}`} data-testid="explore-tile" data-tried={tried ? 'true' : undefined}>
              <button type="button" className="xp-pic" data-testid="explore-try" aria-label={`Try ${tile.name}`} aria-pressed={tried} title={`Try ${tile.name}`}
                      {...carry(tile)} onClick={pressed(() => tryOn(tile))} onDoubleClick={onEditTile && !tile.patternId ? () => editTile(tile) : undefined}>
                <TileCanvas tile={tile} geometry={geometry} subscribe={subscribe}/>
              </button>
              <div className="xp-foot">
                <span className="xp-chip" aria-hidden="true" style={{ background: gradientOf(tile) }}/>
                <span className="xp-name" data-testid="explore-name" title={tile.name}>{tile.name}</span>
                <button type="button" className="xp-icon xp-small" data-testid="explore-similar" aria-label={`More like ${tile.name}`} title="More like this" onClick={() => moreLike(tile)}>{Icon.similar}</button>
                {onEditTile && !tile.patternId && <button type="button" className="xp-icon xp-small" data-testid="explore-open-builder" aria-label={`Edit ${tile.name} in the Builder`} title="Edit in Builder" onClick={() => editTile(tile)}>{Icon.edit}</button>}
                <button type="button" className="xp-icon xp-small xp-star" data-testid="explore-star" aria-label={kept ? `Remove ${tile.name} from swatches` : `Keep ${tile.name} as a swatch`}
                        aria-pressed={kept} title={kept ? 'Kept as a swatch. Press to remove it' : 'Keep as a swatch'} onClick={() => toggleStar(tile)}>{Icon.star}</button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

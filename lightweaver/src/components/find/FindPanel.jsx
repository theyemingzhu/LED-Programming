import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useProject } from '../../state/ProjectContext.jsx';
import { useGroupings } from '../layout/hooks/useGroupings.js';
import { createGpioColors } from '../layout/shared/gpioColors.js';
import { activeGrouping, layerRef, WHOLE_PIECE } from '../../lib/groupings.js';
import { playOnRows } from '../../lib/adjust.js';
import { allComps, gridLayerRows } from '../../lib/compGrid.js';
import { compFrame } from '../../lib/compFrame.js';
import { findAnything } from '../../lib/findAnything.js';
import { studioViewFromHash } from '../../lib/studioRoute.js';
import { REAL_PATTERNS, REAL_PATTERN_BY_ID } from '../../v3/v3-data.js';
import { PieceCanvas } from '../layout/comps/PieceCanvas.jsx';
import { frameOfColumn, useCompClock } from '../layout/comps/useCompFrames.js';
import { playComp } from '../layout/comps/playComp.js';
import { useRowSelection } from '../layout/comps/rowSelectionStore.js';
import { currentMenus, FIND_PATTERN_EVENT } from './findStore.js';

const EXAMPLES = [
  ['Looks', ['slow warm', 'ocean at night']],
  ['Tools', ['dead light', 'make a film']],
];
const onPage = () => studioViewFromHash(window.location.hash, { screenKeys: ['card', 'layout', 'pattern'], fallbackView: 'other' });

// What the Find box opens: patterns as the piece playing them, then comps, parts and tools.
export default function FindPanel({ anchor, close }) {
  const { projectId, projectLifecycle, strips, wiring, layoutLayers, viewBox } = useProject();
  const offered = useMemo(() => ({ gpioColors: wiring?.outputs ? createGpioColors(wiring, strips) : null, layers: layoutLayers }), [wiring, strips, layoutLayers]);
  const [groupings, update] = useGroupings(projectId, strips, offered);
  const [selection, setSelection] = useRowSelection(projectId, projectLifecycle.generation);
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const [place, setPlace] = useState(null);
  const box = useRef(null);
  const grouping = activeGrouping(groupings);
  const [menus] = useState(currentMenus);
  const comps = useMemo(() => allComps(groupings).map(({ groupingId, column }) => ({ id: `${groupingId}/${column.id}`, groupingId, columnId: column.id, name: column.name })), [groupings]);
  const layers = useMemo(() => gridLayerRows(grouping), [grouping]);
  const found = useMemo(() => findAnything({ query: query, menus, patterns: REAL_PATTERNS, comps, layers }), [query, menus, comps, layers]);
  const t = useCompClock(found.patterns.length + found.comps.length > 0 && strips.length > 0, 8);

  useLayoutEffect(() => {
    const measure = () => {
      const rect = anchor.current?.getBoundingClientRect();
      if (rect) setPlace({ left: rect.left, top: rect.bottom + 6 });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [anchor]);
  useEffect(() => {
    const down = event => { if (!box.current?.contains(event.target) && !anchor.current?.contains(event.target)) close(); };
    window.addEventListener('pointerdown', down, true);
    return () => window.removeEventListener('pointerdown', down, true);
  }, [anchor, close]);
  useEffect(() => { setAt(0); }, [query]);

  const go = hash => { window.location.hash = hash; };
  const pickPattern = pattern => {
    close();
    const event = new CustomEvent(FIND_PATTERN_EVENT, { detail: { id: pattern.id, handled: false } });
    window.dispatchEvent(event);
    if (event.detail.handled) return;
    if (grouping && strips.length) {
      const refs = selection?.groupingId === grouping.id && selection.refs.length ? selection.refs : [layerRef(WHOLE_PIECE)];
      update(current => playOnRows(current, grouping.id, refs, pattern.id));
    }
    if (onPage() !== 'layout') go('#screen=pattern');
  };
  const pickComp = comp => {
    close();
    playComp(update, groupings.groupings.find(item => item.id === comp.groupingId), comp.columnId, { otherArrangement: comp.groupingId !== grouping?.id });
    if (!['layout', 'pattern'].includes(onPage())) go('#screen=pattern');
  };
  const pickLayer = layer => {
    close();
    setSelection({ groupingId: grouping.id, by: 'sheet', refs: [layerRef(layer.id)] });
    if (!['layout', 'pattern'].includes(onPage())) go('#screen=layout');
    window.dispatchEvent(new CustomEvent('lw:reveal', { detail: { groupingId: grouping.id, ref: layerRef(layer.id) } }));
  };
  const pickCommand = command => {
    if (command.disabled) return;
    close();
    // After the panel has gone, so the command sees the page and not this box.
    requestAnimationFrame(() => (command.item ? command.item.run() : go(command.hash)));
  };
  const choices = [
    ...found.patterns.map(pattern => ({ key: `p-${pattern.id}`, run: () => pickPattern(pattern) })),
    ...found.comps.map(comp => ({ key: `c-${comp.id}`, run: () => pickComp(comp) })),
    ...found.layers.map(layer => ({ key: `l-${layer.id}`, run: () => pickLayer(layer) })),
    ...found.commands.map(command => ({ key: `t-${command.id}`, run: () => pickCommand(command) })),
  ];
  // A tool named outright comes before patterns that only feel like the words.
  const toolFirst = found.commands.length > 0 && !found.patterns.some(p => p.label.toLowerCase().includes(query.trim().toLowerCase()));
  const order = toolFirst ? [...choices.slice(choices.length - found.commands.length), ...choices.slice(0, choices.length - found.commands.length)] : choices;
  const current = order[Math.min(at, order.length - 1)]?.key;
  const mark = key => ({ id: `find-${key}`, role: 'option', 'aria-selected': current === key, className: `${current === key ? 'is-at' : ''}`, onPointerMove: () => { const i = order.findIndex(item => item.key === key); if (i !== at) setAt(i); } });
  const onKeyDown = event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    if (step && order.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) { event.preventDefault(); setAt((at + step + order.length) % order.length); }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    order[Math.min(at, order.length - 1)]?.run();
  };
  const pictureOf = pattern => compFrame({ view: { layers: [], stripLooks: Object.fromEntries(strips.map(strip => [strip.id, { swatchId: pattern.id }])) }, strips, colours: id => REAL_PATTERN_BY_ID.get(id)?.pal || [], t });

  const patternPart = found.patterns.length > 0 && (
    <section key="patterns" className="find-part"><h3>Patterns</h3>
      <div className="find-tiles">
        {found.patterns.map(pattern => { const own = mark(`p-${pattern.id}`); return (
          <button key={pattern.id} type="button" tabIndex={-1} {...own} className={`find-tile ${own.className}`} data-testid={`find-pattern-${pattern.id}`} onClick={() => pickPattern(pattern)}>
            <span className="find-pic" style={strips.length ? undefined : { background: `linear-gradient(90deg, ${(pattern.pal || []).join(', ')})` }}>{strips.length > 0 && <PieceCanvas strips={strips} frame={pictureOf(pattern)} viewBox={viewBox} tight/>}</span>
            <span className="find-name">{pattern.label}</span>
          </button>); })}
      </div></section>
  );
  const compPart = found.comps.length > 0 && (
    <section key="comps" className="find-part"><h3>Your comps</h3>
      {found.comps.map(comp => { const own = mark(`c-${comp.id}`); return (
        <button key={comp.id} type="button" tabIndex={-1} {...own} className={`find-row ${own.className}`} data-testid="find-comp" onClick={() => pickComp(comp)}>
          <span className="find-pic is-small"><PieceCanvas strips={strips} frame={frameOfColumn(groupings, comp.groupingId, comp.columnId, strips, t)} viewBox={viewBox} tight/></span>
          <span className="find-name">{comp.name}</span><span className="find-where">Play it</span></button>); })}
    </section>
  );
  const layerPart = found.layers.length > 0 && (
    <section key="layers" className="find-part"><h3>Parts of the piece</h3>
      {found.layers.map(layer => { const own = mark(`l-${layer.id}`); return (
        <button key={layer.id} type="button" tabIndex={-1} {...own} className={`find-row ${own.className}`} data-testid="find-layer" onClick={() => pickLayer(layer)}><span className="find-name">{layer.name}</span><span className="find-where">Select it</span></button>); })}
    </section>
  );
  const toolPart = found.commands.length > 0 && (
    <section key="tools" className="find-part"><h3>Tools and commands</h3>
      {found.commands.map(command => { const own = mark(`t-${command.id}`); return (
        <button key={command.id} type="button" tabIndex={-1} {...own} className={`find-row ${own.className}`} data-testid={`find-tool-${command.id}`} aria-disabled={command.disabled || undefined} onClick={() => pickCommand(command)}>
          <span className="find-name">{command.label}</span><span className="find-where">{command.disabled ? 'Not available yet' : command.where}</span></button>); })}
    </section>
  );
  if (!place) return null;
  return createPortal(
    <div ref={box} className="find-panel" role="dialog" aria-label="Find anything" data-testid="find-panel" style={{ '--find-x': `${place.left}px`, '--find-y': `${place.top}px` }} onKeyDown={onKeyDown}>
      <input type="search" autoFocus className="find-box" data-testid="find-box" role="combobox" aria-expanded="true" aria-controls="find-results" aria-activedescendant={current ? `find-${current}` : undefined}
             aria-label="Find anything" placeholder="A feeling, a pattern, a tool, a part" value={query} onChange={event => setQuery(event.target.value)}/>
      <div className="find-results" id="find-results" role="listbox" aria-label="Found">
        {!query.trim() ? (
          <div className="find-try">
            {EXAMPLES.map(([label, phrases]) => (
              <div key={label} className="find-try-group" role="group" aria-label={label}>
                <span>{label}</span>
                {phrases.map(words => (
                  <button key={words} type="button" className="find-example" onClick={() => {
                    setQuery(words);
                    box.current?.querySelector('input')?.focus();
                  }}>{words}</button>
                ))}
              </div>
            ))}
          </div>
        ) : order.length ? (toolFirst ? [toolPart, patternPart, compPart, layerPart] : [patternPart, compPart, layerPart, toolPart])
          : query === query && <p className="find-none" data-testid="find-none">Nothing by those words. Try a color, a mood or what you want to do.</p>}
      </div>
    </div>, document.body);
}

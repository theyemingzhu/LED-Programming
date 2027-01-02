import { useId, useRef, useState } from 'react';
import { isClosedPath } from '../../../lib/wallView.js';
import { layerPaths, aimLight, lightSentence, moveInStack, packStack, shineOnWall } from '../../../lib/woodStack.js';
import { trackPointer } from '../timeline/trackPointer.js';
import { SideView } from './SideView.jsx';
import './build.css';

const icon = path => <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{path}</svg>;
const AIM = {
  back: { name: 'Back', title: 'Back: onto what is behind it', icon: icon(<path d="M2.500 2.500v11M13.500 8H6M9 5 6 8l3 3"/>) },
  side: { name: 'Side', title: 'On its side: along the surface', icon: icon(<path d="M2.500 2.500v11M9 13V3M6.500 5.500 9 3l2.500 2.500M6.500 10.500 9 13l2.500-2.500"/>) },
  front: { name: 'Forward', title: 'Forward: at the person looking', icon: icon(<path d="M2.500 2.500v11M5.500 8H13M10 5l3 3-3 3"/>) },
};
const Wall = icon(<path d="M2 3h12v10H2zM2 6.300h12M2 9.700h12M6 3v3.300M10 6.300v3.400M6 9.700V13"/>);
const Eye = icon(<><path d="M1.500 8S4 4 8 4s6.500 4 6.500 4S12 12 8 12 1.500 8 1.500 8z"/><circle cx="8" cy="8" r="1.700"/></>);
const Shut = icon(<path d="M1.500 7S4 11 8 11s6.500-4 6.500-4M4 10l-1 1.500M8 11v2M12 10l1 1.500"/>);

function AimPicker({ light, onAim, testId }) {
  return (
    <span className="bld-aim" role="radiogroup" aria-label={`Which way ${light.name} shines`} data-no-drag>
      {Object.entries(AIM).map(([aim, look]) => (
        <button key={aim} type="button" role="radio" aria-checked={light.aim === aim} aria-label={look.name} title={look.title}
                data-testid={`${testId}-${aim}`} onClick={event => { event.stopPropagation(); onAim(aim); }}>{look.icon}</button>
      ))}
    </span>
  );
}

// Keep each body mounted so folding a section preserves its controls and
// the side view. Film stays a separate action even when that view is folded.
function BuildSection({ id, title, extra, children, expanded, onExpand }) {
  const bodyId = useId();
  const [localOpen, setLocalOpen] = useState(true);
  const open = expanded ?? localOpen;
  const setOpen = onExpand ?? setLocalOpen;
  return (
    <section className="bld-section">
      <div className="pnl-bar">
        <button type="button" className="pnl-fold bld-fold" data-testid={`build-fold-${id}`}
                aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}>
          {icon(<path d="m6 4 4 4-4 4"/>)}<span className="pnl-title" title={title}>{title}</span>
        </button>
        {extra}
      </div>
      <div id={bodyId} hidden={!open}>{children}</div>
    </section>
  );
}

/**
 * The Build tab: the piece from front to back. Dragging a row changes what covers what,
 * and which surface each light falls on. It changes the picture only: never the wiring,
 * the looks or what the card plays. Turning a layer into wood or lights is the exception.
 */
export function BuildPanel({ state, stack, wiringLocked, onMakeFilm = null }) {
  const { setWoodStack, pushLayoutHistory, hidden, setHidden, selectStrips, layerToWood, layerToLights, layers } = state;
  const listRef = useRef(null);
  const woodButton = useRef(null);
  const [selectionOpen, setSelectionOpen] = useState(true);
  const [selectedId, setSelectedId] = useState(null);
  const [drag, setDrag] = useState(null); // { id, index }: where the row would land
  const selected = stack.find(item => item.id === selectedId) || null;
  const fromArtwork = selected && layers.some(layer => layer.layerId === selected.id);

  const save = next => { pushLayoutHistory(); setWoodStack(packStack(next)); };
  const choose = item => { setSelectedId(item.id); if (item.kind === 'light') selectStrips(item.stripIds); };
  const isHidden = item => (item.kind === 'light' ? item.stripIds.every(id => hidden[id]) : Boolean(hidden[item.id]));
  const toggleHidden = item => {
    const next = { ...hidden };
    const hide = !isHidden(item);
    for (const id of item.kind === 'light' ? item.stripIds : [item.id]) { if (hide) next[id] = true; else delete next[id]; }
    pushLayoutHistory();
    setHidden(next);
  };

  // Where among the other rows the pointer is.
  const indexAt = (id, y) => [...listRef.current.querySelectorAll('[data-stack-id]')]
    .filter(row => row.dataset.stackId !== id)
    .filter(row => { const box = row.getBoundingClientRect(); return y > box.top + box.height / 2; }).length;
  const startDrag = (event, item) => {
    if (event.button !== 0 || event.target.closest('[data-no-drag]')) return;
    const from = stack.findIndex(entry => entry.id === item.id);
    trackPointer(event, {
      threshold: 4,
      onMove: (_, __, next) => setDrag({ id: item.id, index: indexAt(item.id, next.clientY) }),
      onEnd: ({ moved, cancelled, event: end }) => {
        setDrag(null);
        if (!moved || cancelled) return;
        const index = indexAt(item.id, end.clientY);
        if (index !== from) save(moveInStack(stack, item.id, index));
        choose(item);
      },
    });
  };
  const onKey = (event, item, index) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(item); return; }
    if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const to = index + (event.key === 'ArrowUp' ? -1 : 1);
    if (to >= 0 && to < stack.length) save(moveInStack(stack, item.id, to));
  };

  const shown = drag ? moveInStack(stack, drag.id, drag.index) : stack;
  const wood = stack.some(item => item.kind === 'wood');
  // A freehand strip is not an artwork layer. Removing its LEDs cannot
  // create wood. Only offer closed shapes the stack can actually display.
  const woodCandidate = !wood && !wiringLocked && stack.find(item => {
    const layer = layers.find(candidate => candidate.layerId === item.id);
    return layerPaths(layer).some(path => isClosedPath(path.pathData));
  });
  const chooseWood = () => {
    choose(woodCandidate);
    setSelectionOpen(true);
    // Selection is reversible. Converting a layer removes strips, so leave
    // that separate decision on the existing Wood button.
    requestAnimationFrame(() => woodButton.current?.focus());
  };

  return (
    <div className="bld" data-testid="build-panel">
      <BuildSection id="stack" title="Wood and lights" extra={<span className="bld-note">Front to back</span>}>
        <div className="bld-stack" ref={listRef} role="listbox" aria-label="Wood and lights, front to back">
          {shown.map((item, index) => (
            <div key={item.id} role="option" tabIndex={0} aria-selected={item.id === selectedId} data-stack-id={item.id} data-kind={item.kind}
                 data-testid={`build-row-${item.id}`} data-hidden={isHidden(item) || undefined}
                 className={`bld-row is-${item.kind}${item.id === selectedId ? ' is-selected' : ''}${drag?.id === item.id ? ' is-dragging' : ''}`}
                 onPointerDown={event => startDrag(event, item)} onClick={() => choose(item)} onKeyDown={event => onKey(event, item, index)}>
              <button type="button" className="bld-eye" data-no-drag aria-pressed={!isHidden(item)} aria-label={`${isHidden(item) ? 'Show' : 'Hide'} ${item.name}`}
                      title={isHidden(item) ? 'Show' : 'Hide'} onClick={event => { event.stopPropagation(); toggleHidden(item); }}>{isHidden(item) ? Shut : Eye}</button>
              <span className="bld-name" title={item.name}>{item.name}</span>
              {item.kind === 'light' && <span className="bld-count" title="LEDs">{item.leds}</span>}
              <span className="pnl-fill"/>
              {item.kind === 'light' && <AimPicker light={item} testId={`build-aim-${item.id}`} onAim={aim => { save(aimLight(stack, item.id, aim)); choose(item); }}/>}
            </div>
          ))}
          <div className="bld-row is-wall" aria-hidden="true"><span className="bld-eye">{Wall}</span><span className="bld-name">Wall</span></div>
        </div>
        {!wood && (
          <div className="bld-material" data-testid="build-empty">
            {woodCandidate ? (
              <button type="button" className="btn" data-testid="build-choose-wood" onClick={chooseWood}>
                Select {woodCandidate.name} for wood
              </button>
            ) : <span>{wiringLocked ? 'Unlock wiring to change layer materials.' : 'Wood needs a closed artwork shape.'}</span>}
            <details>
              <summary>Wood in an SVG</summary>
              Name a closed layer Wood and keep the lights on a separate layer.
            </details>
          </div>
        )}
      </BuildSection>
      <BuildSection id="side" title="From the side" extra={onMakeFilm && (
        <button type="button" className="bld-film" data-testid="build-make-film" title="See the piece lit on a wall and save it as a video" onClick={onMakeFilm}>Make a film…</button>
      )}>
        <SideView stack={shown.filter(item => !isHidden(item))} selectedId={selectedId}/>
      </BuildSection>
      <BuildSection id="selection" title={selected ? selected.name : 'Select a layer'} expanded={selectionOpen} onExpand={setSelectionOpen}>
        {!selected && <p className="bld-hint">Choose a row to edit it. Drag to reorder.</p>}
        {selected && (
          <div className="bld-detail" data-testid="build-detail">
            {selected.kind === 'light' && <p className="bld-hint" data-testid="build-sentence">{lightSentence(selected)}</p>}
            {fromArtwork && (
              <div className="bld-field"><span>This layer is</span>
                <span className="bld-kind" role="radiogroup" aria-label="What this layer is">
                  <button ref={woodButton} onKeyDown={event => { if (event.repeat && event.key === 'Enter') event.preventDefault(); }}
                          aria-describedby={selected.kind === 'light' ? 'build-wood-warning' : undefined} type="button" role="radio" aria-checked={selected.kind === 'wood'} disabled={wiringLocked} data-testid="build-kind-wood"
                          title={wiringLocked ? 'Unlock wiring to change this' : 'Cut wood. Its LED strips are removed; Undo brings them back.'}
                          onClick={() => { if (selected.kind !== 'wood') layerToWood(selected.id); }}>Wood</button>
                  <button type="button" role="radio" aria-checked={selected.kind === 'light'} disabled={wiringLocked} data-testid="build-kind-light"
                          title={wiringLocked ? 'Unlock wiring to change this' : 'LED strips along its lines'}
                          onClick={() => { if (selected.kind !== 'light') layerToLights(selected.id); }}>Lights</button>
                </span>
              </div>
            )}
            {fromArtwork && selected.kind === 'light' && !wiringLocked && (
              <p className="bld-hint" id="build-wood-warning">Choosing Wood removes this layer’s LED strips. Undo restores them.</p>
            )}
            {selected.kind === 'light' && (
              <button type="button" className="btn bld-wall" data-testid="build-shine-wall" disabled={!selected.lights && selected.aim === 'back'}
                      title="Put this light behind all the wood, facing the wall" onClick={() => save(shineOnWall(stack, selected.id))}>{Wall}<span>Shine on the wall</span></button>
            )}
          </div>
        )}
      </BuildSection>
    </div>
  );
}

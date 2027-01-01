import { useEffect, useMemo, useRef, useState } from 'react';
import './overlay-library.css';
import { MAX_OVERLAYS, OVERLAY_BLEND_WORDS, overlayDefaultName } from '../../../lib/overlays.js';
import { OVERLAY_TONES, overlayEffectValues, toneText } from '../../../lib/overlayEffects.js';
import { OVERLAY_MEDIA_ACCEPT } from '../../../lib/overlayMediaLoad.js';
import { PLACED_SWATCHES, placedLookGradient, loopTileSwatches } from '../../../lib/placedSwatches.js';

// Pictures over the artwork, in two parts. The drawer under the canvas
// (PictureDrawer) holds everything that can play: your videos, loops, sweeps
// and rings, takes and saved ones. Rest on a picture and it plays on the
// artwork; click and it stays. The Overlays panel (OverlayStack) holds what
// does play in this comp, the one on top first.

const Icon = {
  close: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>,
  add: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>,
  eye: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.500 8S4 3.500 8 3.500 14.500 8 14.500 8 12 12.500 8 12.500 1.500 8 1.500 8z"/><circle cx="8" cy="8" r="2"/></svg>,
  eyeOff: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.500 8S4 3.500 8 3.500c.9 0 1.700.2 2.400.5M14.500 8s-2.500 4.500-6.500 4.500c-.9 0-1.700-.2-2.400-.5M2.500 2.500l11 11"/></svg>,
};

const isFiles = event => [...(event.dataTransfer?.types || [])].includes('Files');

/**
 * The colour tones as sliders, each 0 in the middle (Less white starts at 0).
 * A double-click on one puts it back. `onChange(patch, drag)` gets the effects
 * to change; `drag` says it is part of one slider move (one Undo step).
 */
export function ToneSliders({ effects, name, onChange }) {
  const values = overlayEffectValues(effects);
  return (
    <div className="ovm-tones" role="group" aria-label={`Color tones of ${name}`} data-testid="overlay-tones">
      {OVERLAY_TONES.map(({ id, label, title }) => (
        <label key={id} className="ptn-slider" title={`${title}. Double-click to reset.`}>
          <span className="ptn-slider-label">{label}</span>
          <input type="range" min={id === 'lessWhite' ? 0 : -100} max={100} step={1} value={Math.round(values[id] * 100)} data-testid={`overlay-tone-${id}`}
                 aria-label={`${label} of ${name}`} aria-valuetext={toneText(id, values[id])}
                 onChange={event => onChange({ [id]: Number(event.target.value) / 100 }, true)}
                 onDoubleClick={() => onChange({ [id]: 0 }, false)}/>
          <span className="ptn-slider-value" data-testid={`overlay-tone-${id}-value`}>{toneText(id, values[id])}</span>
        </label>
      ))}
    </div>
  );
}

// What the tile says under its picture: "Ember sweep", "Fire", a video's name.
const captionOf = swatch => (swatch.content || swatch.preset ? swatch.label : overlayDefaultName({ mode: swatch.mode }, swatch.palette));
const REST_MS = 140; // long enough that crossing the drawer tries nothing

function Tile({ swatch, placed, suppressClickRef, rest, unrest }) {
  const name = captionOf(swatch);
  return (
    <span className="ovm-tile">
      <button type="button" className="ptn-swatch is-placed" aria-label={swatch.label} title={swatch.title} data-testid={`placed-swatch-${swatch.id}`}
              data-dragging={placed.draggingId === swatch.dragId ? 'true' : undefined} draggable={false}
              onPointerEnter={event => { if (event.pointerType !== 'touch') rest(swatch, name); }} onPointerLeave={unrest}
              onFocus={event => { if (event.currentTarget.matches(':focus-visible')) rest(swatch, name); }} onBlur={unrest}
              onClick={event => {
                // The second press of a double-click opens the options of the one the first press added.
                if (suppressClickRef?.current || event.detail > 1) return;
                unrest();
                placed.onAdd(swatch);
              }}
              onDoubleClick={() => placed.onOpen()}
              onContextMenu={event => { event.preventDefault(); if (swatch.clipId) placed.onClipMenu(event, swatch); }}
              {...placed.handlers(swatch)} style={{ background: swatch.gradient }}/>
      <span className="ovm-name" aria-hidden="true">{name}</span>
    </span>
  );
}

const Group = ({ label, testId, children }) => <div className="ovm-group" role="group" aria-label={label} data-testid={testId}>{children}</div>;

/** Every picture there is, along the bottom of the canvas. A video dropped anywhere on it is loaded. */
export function PictureDrawer({ placed, suppressClickRef, onClose }) {
  const input = useRef(null);
  const [over, setOver] = useState(false);
  const [filter, setFilter] = useState('all');
  const [words, setWords] = useState('');
  const [trying, setTrying] = useState('');
  const timer = useRef(0);
  // Sample the built-in loops only when shown. Reopening reuses their cached stills.
  const loops = useMemo(loopTileSwatches, []);
  const { clips, takes, presets, clipState, onFiles, onTry, draggingId } = placed;
  const unrest = () => { window.clearTimeout(timer.current); setTrying(''); onTry(null); };
  const rest = (swatch, name) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { setTrying(onTry(swatch) ? `Previewing ${name} in Studio. Click to keep it.` : ''); }, REST_MS);
  };
  const latest = useRef(unrest);
  latest.current = unrest;
  useEffect(() => () => latest.current(), []);
  // A picture being carried is not tried in place as well.
  useEffect(() => { if (draggingId) latest.current(); }, [draggingId]);

  const all = [
    { id: 'videos', label: 'Your videos', testId: 'overlay-clips', items: clips, add: true },
    { id: 'loops', label: 'Loops', testId: 'overlay-loops', items: loops },
    { id: 'sweeps', label: 'Sweeps', testId: 'pattern-placed', items: PLACED_SWATCHES },
    { id: 'saved', label: 'Saved', testId: 'overlay-saved', items: presets || [] },
    { id: 'painted', label: 'Painted', testId: 'pattern-takes', items: takes || [] },
  ].filter(group => group.add || group.items.length);
  const shown = all.some(group => group.id === filter) ? filter : 'all';
  const find = words.trim().toLowerCase();
  const groups = all.filter(group => shown === 'all' || group.id === shown)
    .map(group => ({ ...group, items: group.items.filter(swatch => !find || captionOf(swatch).toLowerCase().includes(find)) }));
  const nothing = Boolean(find) && groups.every(group => !group.items.length);
  const full = placed.overlays.length >= MAX_OVERLAYS;
  const status = clipState.message || trying || (full ? `A comp plays ${MAX_OVERLAYS} overlays. Remove one to add another.` : '');
  return (
    <section className="ovm" data-testid="overlay-library" aria-label="Pictures and videos" data-drop={over ? 'true' : undefined}
             onDragOver={event => { if (!isFiles(event)) return; event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setOver(true); }}
             onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOver(false); }}
             onDrop={event => { if (!isFiles(event)) return; event.preventDefault(); event.stopPropagation(); setOver(false); onFiles([...event.dataTransfer.files]); }}>
      <div className="ovm-bar">
        <span className="ovm-filters" role="group" aria-label="Show">
          {[{ id: 'all', label: 'All' }, ...all].map(group => (
            <button key={group.id} type="button" className="ovm-chip" aria-pressed={shown === group.id} data-testid={`overlay-filter-${group.id}`} onClick={() => setFilter(group.id)}>{group.label}</button>
          ))}
        </span>
        <span className="ovm-status" role={clipState.error ? 'alert' : 'status'} data-testid="overlay-clip-message">{status}</span>
        <input type="search" className="ovm-search" placeholder="Search" aria-label="Search pictures and videos" value={words} data-testid="overlay-search"
               onChange={event => setWords(event.target.value)}
               onKeyDown={event => { event.stopPropagation(); if (event.key === 'Escape') setWords(''); }}/>
        <button type="button" className="ovm-close" data-testid="overlay-drawer-close" aria-label="Put the pictures away" title="Put the pictures away" onClick={onClose}>{Icon.close}</button>
      </div>
      <div className="ovm-grid" data-testid="overlay-pictures">
        {groups.map(group => (
          <Group key={group.id} label={group.label} testId={group.testId}>
            {group.add && (
              <span className="ovm-tile">
                <button type="button" className="ovm-add" data-testid="overlay-clip-add" disabled={clipState.busy} aria-label="Add a video or GIF"
                        title="Choose a video or GIF, or drop one here or on the artwork. Its first 20 seconds play." onClick={() => input.current?.click()}>{Icon.add}</button>
                <span className="ovm-name" aria-hidden="true">{clipState.busy ? 'Reading...' : 'Add video'}</span>
              </span>
            )}
            {group.items.map(swatch => <Tile key={swatch.id} swatch={swatch} placed={placed} suppressClickRef={suppressClickRef} rest={rest} unrest={unrest}/>)}
          </Group>
        ))}
        {nothing && <p className="ovm-none">Nothing called “{words.trim()}”.</p>}
      </div>
      <input ref={input} type="file" hidden multiple accept={OVERLAY_MEDIA_ACCEPT} data-testid="overlay-clip-file" aria-label="Videos or GIFs to add"
             onChange={event => { const files = [...event.target.files]; event.target.value = ''; onFiles(files); }}/>
    </section>
  );
}

/**
 * What plays in this comp: its overlays, the one on top first, and the strip
 * patterns under them. Click one to work on it on the artwork, double-click
 * for all its options, drag it to change what is on top, or drop a picture on
 * it to swap its picture.
 */
export function OverlayStack({ overlays, selectedId, whereOf, onSelect, onOpen, onContext, onHide, handlers, suppressClickRef, onAdd, adding }) {
  return (
    <div className="ovm-stack" data-testid="overlay-slots" role="group" aria-label="Overlays playing in this comp">
      {overlays.map(overlay => (
        <div key={overlay.id} className={`ovm-slot${overlay.hidden ? ' is-hidden' : ''}${overlay.id === selectedId ? ' is-selected' : ''}`}
             data-overlay-id={overlay.id} data-overlay-slot="" onContextMenu={event => onContext(event, overlay)}>
          <button type="button" className="ovm-slot-pick" data-testid={`overlay-slot-${overlay.id}`} aria-pressed={overlay.id === selectedId}
                  title={`${overlay.name}. Double-click for its options, drag to change the order.`} draggable={false}
                  onClick={() => { if (!suppressClickRef?.current) onSelect(overlay); }} onDoubleClick={() => onOpen(overlay)} {...handlers(overlay)}>
            <span className="ovm-slot-picture" aria-hidden="true" style={{ background: placedLookGradient(overlay.picture, overlay.effects) }}/>
            <span className="ovm-slot-words">
              <span className="ovm-slot-name">{overlay.name}</span>
              <span className="ovm-slot-where">{`${OVERLAY_BLEND_WORDS[overlay.blend].label}, ${whereOf(overlay)}`}</span>
            </span>
          </button>
          <button type="button" className="ovm-slot-eye" data-testid={`overlay-slot-eye-${overlay.id}`} aria-pressed={!overlay.hidden}
                  aria-label={`${overlay.hidden ? 'Show' : 'Hide'} ${overlay.name}`} title={overlay.hidden ? 'Show' : 'Hide'}
                  onClick={() => onHide(overlay)}>{overlay.hidden ? Icon.eyeOff : Icon.eye}</button>
        </div>
      ))}
      {overlays.length < MAX_OVERLAYS && (
        <button type="button" className="ovm-slot is-empty" data-testid="overlay-add" aria-expanded={adding} onClick={onAdd}>{Icon.add}Add a picture or video</button>
      )}
      <p className="ovm-under">Your strip patterns play under these</p>
    </div>
  );
}

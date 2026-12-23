import { useRef, useState } from 'react';
import './overlay-library.css';
import { MAX_OVERLAYS } from '../../../lib/overlays.js';
import { OVERLAY_TONES, overlayEffectValues, toneText } from '../../../lib/overlayEffects.js';
import { OVERLAY_MEDIA_ACCEPT } from '../../../lib/overlayMediaLoad.js';
import { PLACED_SWATCHES, isPlacedSwatchOn, placedLookGradient } from '../../../lib/placedSwatches.js';

// The inside of the Overlays panel: everything that can play over the artwork
// (your videos, sweeps and rings, loops, your takes), and under it the four
// places a comp has for overlays, with what is in them now.

const Icon = {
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
    <div className="ovm-tones" role="group" aria-label={`Colour tones of ${name}`} data-testid="overlay-tones">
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

function Tile({ swatch, placed, suppressClickRef, caption = false }) {
  const on = isPlacedSwatchOn(placed.look, swatch);
  const press = () => {
    if (suppressClickRef?.current) return;
    // A video or loop that is already on stays on, so its colour tones are never lost to a stray click.
    if (swatch.content && on) return;
    placed.onToggle(swatch);
  };
  const button = (
    <button type="button" className="ptn-swatch is-placed" aria-label={swatch.label} title={swatch.title}
            aria-pressed={on} data-testid={`placed-swatch-${swatch.id}`}
            data-dragging={placed.draggingId === swatch.dragId ? 'true' : undefined} draggable={false}
            onClick={press} onDoubleClick={() => placed.onEdit(swatch)}
            onContextMenu={event => { event.preventDefault(); if (swatch.clipId) placed.onClipMenu(event, swatch); else placed.onEdit(swatch); }}
            {...placed.handlers(swatch)} style={{ background: swatch.gradient }}/>
  );
  if (!caption) return button;
  return <span className="ovm-tile">{button}<span className="ovm-name" aria-hidden="true">{swatch.label}</span></span>;
}

function Section({ title, children, note = null }) {
  return (
    <section className="ovm-section" aria-label={title}>
      <h3 className="ovm-head">{title}</h3>
      {note}
      {children}
    </section>
  );
}

/** Every picture there is, in one scrolling list. A video dropped anywhere on it is loaded. */
export function OverlayLibrary({ placed, suppressClickRef }) {
  const input = useRef(null);
  const [over, setOver] = useState(false);
  const { clips, loops, takes, clipState, onFiles } = placed;
  const tile = (swatch, caption = false) => <Tile key={swatch.id} swatch={swatch} placed={placed} suppressClickRef={suppressClickRef} caption={caption}/>;
  return (
    <div className="ovm" data-testid="overlay-library" data-drop={over ? 'true' : undefined}
         onDragOver={event => { if (!isFiles(event)) return; event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setOver(true); }}
         onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOver(false); }}
         onDrop={event => { if (!isFiles(event)) return; event.preventDefault(); event.stopPropagation(); setOver(false); onFiles([...event.dataTransfer.files]); }}>
      <Section title="Your videos" note={clipState.message && (
        <p className="ovm-note" role={clipState.error ? 'alert' : 'status'} data-testid="overlay-clip-message">{clipState.message}</p>
      )}>
        <div className={`ptn-swatches ${clips.length ? 'ovm-captioned' : 'ovm-no-clips'}`} role="group" aria-label="Your videos" data-testid="overlay-clips">
          <button type="button" className="ovm-add" data-testid="overlay-clip-add" disabled={clipState.busy}
                  title="Choose a video or GIF, or drop one here or on the artwork. Its first 20 seconds play."
                  aria-label="Add a video or GIF" onClick={() => input.current?.click()}>
            {Icon.add}<span className="ovm-name">{clipState.busy ? 'Reading...' : clips.length ? 'Add video' : 'Add a video or GIF'}</span>
          </button>
          {clips.map(swatch => tile(swatch, true))}
        </div>
        <input ref={input} type="file" hidden multiple accept={OVERLAY_MEDIA_ACCEPT} data-testid="overlay-clip-file" aria-label="Videos or GIFs to add"
               onChange={event => { const files = [...event.target.files]; event.target.value = ''; onFiles(files); }}/>
      </Section>
      <Section title="Sweeps and rings">
        <div className="ptn-swatches" data-testid="pattern-placed" role="group" aria-label="Sweeps and rings">
          {[...PLACED_SWATCHES, ...(placed.presets || [])].map(swatch => tile(swatch))}
        </div>
      </Section>
      <Section title="Loops">
        <div className="ptn-swatches ovm-captioned" data-testid="overlay-loops" role="group" aria-label="Loops">{loops.map(swatch => tile(swatch, true))}</div>
      </Section>
      {takes?.length > 0 && (
        <Section title="Painted">
          <div className="ptn-swatches" data-testid="pattern-takes" role="group" aria-label="Your takes">{takes.map(swatch => tile(swatch))}</div>
        </Section>
      )}
    </div>
  );
}

/**
 * What plays in this comp: its overlays, the one on top first, in the four
 * places there are. Click one to set its colours and mix, double-click for all
 * its options, drag it to change what is on top. The panel's foot says how many play.
 */
export function OverlaySlots({ overlays, selectedId, onSelect, onOpen, onContext, onHide, handlers, suppressClickRef }) {
  return (
    <div className="ovm-playing" data-testid="overlay-slots">
      <div className="ovm-slots" role="group" aria-label="Overlays playing in this comp">
        {Array.from({ length: MAX_OVERLAYS }, (_, index) => {
          const overlay = overlays[index];
          if (!overlay) return <span key={`empty-${index}`} className="ovm-slot is-empty" aria-hidden="true"/>;
          return (
            <span key={overlay.id} className={`ovm-slot${overlay.hidden ? ' is-hidden' : ''}${overlay.id === selectedId ? ' is-selected' : ''}`}
                  data-overlay-id={overlay.id} data-overlay-slot="" onContextMenu={event => onContext(event, overlay)}>
              <button type="button" className="ovm-slot-pick" data-testid={`overlay-slot-${overlay.id}`} aria-pressed={overlay.id === selectedId}
                      title={`${overlay.name}. Double-click for its options, drag to change the order.`} draggable={false}
                      onClick={() => { if (!suppressClickRef?.current) onSelect(overlay); }} onDoubleClick={() => onOpen(overlay)} {...handlers(overlay)}>
                <span className="ovm-slot-picture" aria-hidden="true" style={{ background: placedLookGradient(overlay.picture, overlay.effects) }}/>
                <span className="ovm-slot-name">{overlay.name}</span>
              </button>
              <button type="button" className="ovm-slot-eye" data-testid={`overlay-slot-eye-${overlay.id}`} aria-pressed={!overlay.hidden}
                      aria-label={`${overlay.hidden ? 'Show' : 'Hide'} ${overlay.name}`} title={overlay.hidden ? 'Show' : 'Hide'}
                      onClick={() => onHide(overlay)}>{overlay.hidden ? Icon.eyeOff : Icon.eye}</button>
            </span>
          );
        })}
      </div>
    </div>
  );
}

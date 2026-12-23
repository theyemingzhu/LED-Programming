import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import './overlay-bar.css';
import { OVERLAY_BLENDS, OVERLAY_BLEND_WORDS } from '../../../lib/overlays.js';
import { OVERLAY_EFFECT_LIMITS, overlayEffectValues, overlayEffectsSummary, toneCurve, toneText } from '../../../lib/overlayEffects.js';
import { OVERLAY_COLOUR_LOOKS, colourLookEffects, hasColour, isColourLook } from '../../../lib/overlayColourLooks.js';
import { placedFrameCorners } from '../../../lib/placedLook.js';
import { placedLookGradient } from '../../../lib/placedSwatches.js';
import { TAKE_FOLDS } from '../../../lib/paintTake.js';
import { ToneSliders } from '../layers/OverlayLibrary.jsx';
import { overlayTargetChoices } from '../layers/OverlaySettings.jsx';
import { askOverlayOptions, setOverlayBefore } from '../layers/overlayStore.js';

// The selected overlay's controls, on the artwork right under its frame: how
// it mixes, Amount, Colour, Fit, Options and Remove. It follows the frame, and
// stays whole inside the canvas when the frame runs off it.

const GAP = 16; // from the frame to the bar
const EDGE = 8; // from the bar to the canvas edge
const TURN_ROOM = 44; // the turn mark above the frame

function placeBar(bar, stage, svg, overlay) {
  const room = stage.getBoundingClientRect();
  const width = bar.offsetWidth;
  const height = bar.offsetHeight;
  let left = room.width / 2 - width / 2;
  let top = room.height - height - EDGE;
  const matrix = overlay.picture.mode === 'take' ? null : svg?.getScreenCTM();
  if (matrix) {
    const points = placedFrameCorners(overlay.picture).map(point => new DOMPoint(point.x, point.y).matrixTransform(matrix));
    const xs = points.map(point => point.x - room.left);
    const ys = points.map(point => point.y - room.top);
    left = (Math.min(...xs) + Math.max(...xs)) / 2 - width / 2;
    const under = Math.max(...ys) + GAP;
    const over = Math.min(...ys) - TURN_ROOM - height;
    if (under <= top) top = Math.max(EDGE, under);
    else if (over >= EDGE) top = Math.min(top, over);
  }
  left = Math.max(EDGE, Math.min(room.width - width - EDGE, left));
  bar.style.left = `${Math.round(left)}px`;
  bar.style.top = `${Math.round(top)}px`;
  bar.dataset.tight = String(room.width < 720);
  placeBox(bar);
}

// The open box (Colour or Fit) hangs under the bar, over the drawer and not the
// artwork; it opens upwards only where there is no room for it below. It is
// placed on the screen, so a small canvas never cuts it off.
function placeBox(bar) {
  const box = bar.querySelector('.ovb-box');
  if (!box) return;
  const at = bar.getBoundingClientRect();
  const below = window.innerHeight - at.bottom - 2 * EDGE;
  const above = at.top - 2 * EDGE;
  const down = box.scrollHeight <= below || below >= above;
  box.style.maxHeight = `${Math.round(down ? below : above)}px`;
  box.style.left = `${Math.round(Math.max(EDGE, at.right - box.offsetWidth))}px`;
  box.style.top = `${Math.round(down ? at.bottom + EDGE / 2 : at.top - EDGE / 2 - Math.min(box.scrollHeight + 2, above))}px`;
}

// ---- the colour pad: left cooler, right warmer, up richer, down softer

const PAD_W = 42;
const PAD_H = 21;
const PAD_COLOURS = [[70, 130, 235], [200, 178, 158], [242, 142, 46]];
function drawPad(canvas) {
  const context = canvas?.getContext?.('2d');
  if (!context) return;
  const image = context.createImageData(PAD_W, PAD_H);
  for (let y = 0; y < PAD_H; y += 1) for (let x = 0; x < PAD_W; x += 1) {
    const across = x / (PAD_W - 1) * 2;
    const from = PAD_COLOURS[Math.min(1, Math.floor(across))];
    const to = PAD_COLOURS[Math.min(1, Math.floor(across)) + 1];
    const k = across - Math.min(1, Math.floor(across));
    const base = from.map((channel, index) => channel + (to[index] - channel) * k);
    const tone = toneCurve({ colour: 1 - y / (PAD_H - 1) * 2 });
    const [r, g, b] = tone ? tone({ rgb: base, level: 1 }).rgb : base;
    image.data.set([r, g, b, 255], (y * PAD_W + x) * 4);
  }
  context.putImageData(image, 0, 0);
}

function ColourPad({ effects, name, onChange }) {
  const canvas = useRef(null);
  const box = useRef(null);
  const [held, setHeld] = useState(false);
  useEffect(() => drawPad(canvas.current), []);
  const { warmth, colour } = overlayEffectValues(effects);
  const at = value => Math.max(-1, Math.min(1, value));
  const settle = value => (Math.abs(value) < 0.05 ? 0 : value); // the middle is easy to find again
  const point = event => {
    const rect = box.current.getBoundingClientRect();
    onChange({ warmth: settle(at((event.clientX - rect.left) / rect.width * 2 - 1)), colour: settle(at(1 - (event.clientY - rect.top) / rect.height * 2)) }, true);
  };
  return (
    <div className="ovb-pad" ref={box} data-testid="overlay-colour-pad" title="Drag to change the colour. Double-click for the middle."
         onPointerDown={event => { if (event.button > 0) return; event.currentTarget.setPointerCapture?.(event.pointerId); setHeld(true); point(event); }}
         onPointerMove={event => { if (held) point(event); }} onPointerUp={() => setHeld(false)} onPointerCancel={() => setHeld(false)}
         onDoubleClick={() => onChange({ warmth: 0, colour: 0 }, false)}>
      <canvas ref={canvas} width={PAD_W} height={PAD_H} aria-hidden="true"/>
      <span className="ovb-pad-knob" role="slider" tabIndex={0} data-testid="overlay-colour-knob" aria-label={`Colour of ${name}. Left and right for cooler and warmer, up and down for richer and softer.`}
            aria-valuemin={-100} aria-valuemax={100} aria-valuenow={Math.round(warmth * 100)} aria-valuetext={`Warmth ${toneText('warmth', warmth)}, richness ${toneText('colour', colour)}`}
            style={{ left: `${(warmth + 1) * 50}%`, top: `${(1 - colour) * 50}%` }}
            onKeyDown={event => {
              const step = { ArrowLeft: ['warmth', -1], ArrowRight: ['warmth', 1], ArrowUp: ['colour', 1], ArrowDown: ['colour', -1] }[event.key];
              if (!step) return;
              event.preventDefault();
              event.stopPropagation();
              const [id, by] = step;
              const [min, max] = OVERLAY_EFFECT_LIMITS[id];
              onChange({ [id]: Math.max(min, Math.min(max, (id === 'warmth' ? warmth : colour) + by * (event.shiftKey ? 0.2 : 0.05))) }, true);
            }}/>
    </div>
  );
}

function ColourBox({ overlay, onPatch }) {
  const [sliders, setSliders] = useState(false);
  const effects = overlay.effects || {};
  const change = (patch, drag) => onPatch({ effects: { ...effects, ...patch } }, { drag });
  const release = () => setOverlayBefore(null);
  useEffect(() => release, []);
  const coloured = hasColour(effects);
  return (
    <div className="ovb-box ovb-colour" data-testid="overlay-colour-box" role="group" aria-label={`Colour of ${overlay.name}`}>
      <ColourPad effects={effects} name={overlay.name} onChange={change}/>
      <div className="ovb-pad-words" aria-hidden="true"><span>Cooler</span><span>Up is richer</span><span>Warmer</span></div>
      <div className="ovb-looks" role="group" aria-label="Colour looks">
        {OVERLAY_COLOUR_LOOKS.map(look => (
          <button key={look.id} type="button" className="ovb-look" aria-pressed={isColourLook(effects, look)} title={look.title} data-testid={`overlay-look-${look.id}`}
                  onClick={() => onPatch({ effects: colourLookEffects(effects, look) })}>
            <span className="ovb-look-picture" aria-hidden="true" style={{ background: placedLookGradient(overlay.picture, colourLookEffects(effects, look)) }}/>
            <span>{look.name}</span>
          </button>
        ))}
      </div>
      {sliders && <ToneSliders effects={effects} name={overlay.name} onChange={change}/>}
      <div className="ovb-colour-foot">
        <button type="button" className="ovb-btn" data-testid="overlay-before" disabled={!coloured} title="Hold to see the picture's own colours"
                onPointerDown={() => setOverlayBefore(overlay.id)} onPointerUp={release} onPointerCancel={release} onPointerLeave={release} onBlur={release}
                onKeyDown={event => { if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); setOverlayBefore(overlay.id); } }}
                onKeyUp={release}>Hold to see before</button>
        <button type="button" className="ovb-btn" data-testid="overlay-all-sliders" aria-expanded={sliders} onClick={() => setSliders(value => !value)}>All sliders</button>
      </div>
    </div>
  );
}

function FitBox({ overlay, grouping, strips, onFit, onDone }) {
  const choices = overlayTargetChoices(grouping, strips);
  const targets = overlay.targets || [];
  const item = (ref, label, on, more = {}) => (
    <button key={ref || label} type="button" role="menuitem" className={`ovb-fit-item${more.strip ? ' is-strip' : ''}`} style={{ '--depth': more.depth || 0 }}
            aria-current={on ? 'true' : undefined} data-testid={`overlay-fit-${ref === undefined ? 'same' : ref || 'all'}`}
            onClick={() => { onFit(ref); onDone(); }}>{label}</button>
  );
  return (
    <div className="ovb-box ovb-fit" role="menu" aria-label={`Fit ${overlay.name} to`} data-testid="overlay-fit-box">
      {item(null, 'Whole artwork', !targets.length)}
      {targets.length > 1 && item(undefined, `The ${targets.length} places it plays on`, true)}
      {choices.map(choice => item(choice.ref, choice.name, targets.length === 1 && targets[0] === choice.ref, choice))}
    </div>
  );
}

export function OverlayBar({ canvas, strips, svgRef, stageRef }) {
  const { selected: overlay, grouping, onPatch, onFit, onRemove } = canvas;
  const bar = useRef(null);
  const [open, setOpen] = useState(null); // 'colour' | 'fit' | null
  // Every render: the frame, the view and the canvas size all move it.
  const place = useRef(null);
  place.current = () => { if (bar.current && stageRef.current) placeBar(bar.current, stageRef.current, svgRef.current, overlay); };
  useLayoutEffect(() => place.current());
  useEffect(() => {
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(() => place.current());
    observer.observe(stageRef.current);
    observer.observe(bar.current);
    const box = bar.current.querySelector('.ovb-box');
    if (box) observer.observe(box); // All sliders makes it taller
    return () => observer.disconnect();
  }, [stageRef, open]);
  useEffect(() => {
    if (!open) return undefined;
    const away = event => { if (!bar.current?.contains(event.target)) setOpen(null); };
    const key = event => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setOpen(null);
      bar.current?.querySelector(`[data-box="${open}"]`)?.focus();
    };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', key, true); };
  }, [open]);
  const amount = Math.round(overlay.amount * 100);
  const take = overlay.picture.mode === 'take';
  const summary = overlayEffectsSummary(overlay.effects);
  const toggle = id => setOpen(value => (value === id ? null : id));
  return (
    <div className="ovb" ref={bar} role="toolbar" aria-label={`${overlay.name} on the artwork`} data-testid="placed-status" data-overlay={overlay.id}>
      <span className="ovb-picture" aria-hidden="true" style={{ background: placedLookGradient(overlay.picture, overlay.effects) }}/>
      <span className="ovb-name" title={overlay.name}>{overlay.name}</span>
      <span className="ptn-seg ovb-blend" role="group" aria-label={`How ${overlay.name} mixes`}>
        {OVERLAY_BLENDS.map(blend => (
          <button key={blend} type="button" aria-pressed={overlay.blend === blend} title={OVERLAY_BLEND_WORDS[blend].title} data-testid={`overlay-blend-${blend}`}
                  onClick={() => onPatch({ blend })}>{OVERLAY_BLEND_WORDS[blend].label}</button>
        ))}
      </span>
      <label className="ovb-amount">
        <span className="ovb-word">Amount</span>
        <input type="range" min={0} max={100} step={1} value={amount} data-testid="overlay-amount" aria-label={`Amount of ${overlay.name}`} aria-valuetext={`${amount}%`}
               onChange={event => onPatch({ amount: Number(event.target.value) / 100 }, { drag: true })}/>
        <span className="ovb-value" data-testid="overlay-amount-value">{amount}%</span>
      </label>
      {take && <>
        <span className="ptn-seg ovb-blend" role="group" aria-label="Fold" data-testid="take-settings">
          {TAKE_FOLDS.map(fold => (
            <button key={fold} type="button" aria-pressed={overlay.picture.fold === fold} data-testid={`take-fold-${fold}`} title={fold === 1 ? 'No fold' : `Folded ${fold} ways around the middle`}
                    onClick={() => onPatch({ picture: { ...overlay.picture, fold } })}>{fold}</button>
          ))}
        </span>
        <select className="ovb-btn" value={overlay.picture.every} data-testid="take-every" aria-label="How often the take plays"
                onChange={event => onPatch({ picture: { ...overlay.picture, every: Number(event.target.value) } })}>
          <option value={0}>Over and over</option>
          {[10, 20, 30, 60].map(seconds => <option key={seconds} value={seconds}>Every {seconds} s</option>)}
        </select>
      </>}
      <button type="button" className="ovb-btn" data-box="colour" data-testid="overlay-colour" aria-expanded={open === 'colour'} onClick={() => toggle('colour')}>
        <i className="ovb-wheel" aria-hidden="true"/>Colour
      </button>
      {!take && <button type="button" className="ovb-btn" data-box="fit" data-testid="overlay-fit" aria-haspopup="menu" aria-expanded={open === 'fit'}
              title="Put it round the whole artwork, a layer or a strip" disabled={overlay.locked === true} onClick={() => toggle('fit')}>Fit</button>}
      <button type="button" className="ovb-btn" data-testid="placed-edit" data-effects={summary} title={summary ? `Speed, trails and more. On: ${summary}` : 'Speed, trails and more'}
              onClick={() => { setOpen(null); askOverlayOptions(overlay.id); }}>Options...</button>
      <button type="button" className="ovb-btn" data-testid="placed-off" title="Remove this overlay" onClick={onRemove}>Remove</button>
      {open === 'colour' && <ColourBox key={overlay.id} overlay={overlay} onPatch={onPatch}/>}
      {open === 'fit' && !take && <FitBox overlay={overlay} grouping={grouping} strips={strips} onFit={onFit} onDone={() => setOpen(null)}/>}
    </div>
  );
}

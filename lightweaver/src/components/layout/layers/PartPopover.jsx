import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { WHOLE_PIECE, findLayer, layerRef, stripIdsIn, stripRef } from '../../../lib/groupings.js';
import { adjustOwnLook, adjustRows, ownSwatchIdOf, parentLayerId, playOnRows, readAdjust, shortSwatchName, uncoverRows } from '../../../lib/adjust.js';
import { LOOK_SPEED_SLIDER_MAX, LOOK_SPEED_SLIDER_MIN, lookSpeedToSliderValue, sliderValueToLookSpeed } from '../../../lib/controlScale.js';
import { paceOf } from '../../../lib/patternPace.js';
import { besidePart } from '../../../lib/besidePart.js';
import { LookSlider, patternGradient, swatchEntry } from './PatternPanel.jsx';
import { overlayHistoryStep } from './overlayStore.js';
import './adjust.css';
import './part-popover.css';

// What a click on one part of the piece opens, right beside it: its pattern, its
// speed and its brightness, for this part or for everything in its layer. The same
// on Layout and Patterns, and the same record the Adjust panel writes.

const STARTERS = ['aurora', 'ocean', 'ember', 'sunset', 'lava', 'forest', 'fire', 'candle'];
const CHOICES = 6;

export function PartPopover({ stripId, rectOf, boundsOf, placeKey = '', groupings, groupingId, refs, nameOf, stripIds, playlist = null, update, lookOf = null, onSelect, onClose }) {
  const box = useRef(null);
  const [place, setPlace] = useState(null);
  const grouping = groupings.groupings.find(item => item.id === groupingId);
  const parentId = parentLayerId(grouping, stripRef(stripId));
  const parent = parentId ? findLayer(grouping, parentId) : null;
  const siblings = parent ? stripIdsIn(parent).length : 0;
  const options = { stripIds, playlist };

  // The choices stay where they are while the popover is open: first what this
  // piece already plays, then a few that suit any piece.
  const [choices] = useState(() => {
    const inUse = readAdjust(groupings, groupingId, [layerRef(WHOLE_PIECE)], options).swatchIds;
    const seen = new Set();
    return [...inUse, ...STARTERS].filter(id => {
      const entry = swatchEntry(groupings, id);
      const face = entry && `${entry.patternId}|${JSON.stringify(entry.palette || '')}|${entry.hueShift}`;
      return entry && !seen.has(face) && seen.add(face);
    }).slice(0, CHOICES);
  });

  useLayoutEffect(() => {
    const put = () => {
      const part = rectOf(stripId);
      const own = box.current?.getBoundingClientRect();
      if (part && own) setPlace(besidePart(part, own, boundsOf()));
    };
    put();
    window.addEventListener('resize', put);
    return () => window.removeEventListener('resize', put);
  }, [stripId, siblings, placeKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const outside = event => { if (!box.current?.contains(event.target)) onClose(); };
    const key = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('wheel', outside, { capture: true, passive: true });
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('wheel', outside, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [onClose]);

  const read = readAdjust(groupings, groupingId, refs, options);
  const covered = read.covered[0];
  const ownLook = !read.swatchIds.length && !covered && lookOf ? lookOf(stripId) : null;
  const entry = swatchEntry(groupings, read.swatchIds[0] || ownLook?.patternId);
  const now = entry && ownLook ? { ...entry, ...ownLook, patternId: entry.patternId } : entry;
  const chosen = refs.map(ref => ownSwatchIdOf(grouping, ref)).find(Boolean) || read.swatchIds[0] || ownLook?.patternId;
  const whole = refs.length === 1 && refs[0] === layerRef(parentId);
  const name = nameOf(refs[0]);
  const edit = (patch, step) => update(current => (ownLook
    ? adjustOwnLook(current, groupingId, refs, ownLook, patch, { ...options, place: name })
    : adjustRows(current, groupingId, refs, patch, { ...options, scope: 'only', place: name })), { history: overlayHistoryStep(`part:${step}:${groupingId}|${refs.join()}`) });
  const stop = event => event.stopPropagation();

  return createPortal(
    <div ref={box} className="part-pop" role="dialog" aria-label={`Pattern on ${name}`} data-testid="part-popover" data-strip={stripId}
         style={place ? { left: place.left, top: place.top } : { visibility: 'hidden' }}
         onPointerDown={stop} onPointerUp={stop} onClick={stop} onDoubleClick={stop} onContextMenu={stop}>
      <div className="part-pop-head">
        <span className="part-pop-name" data-testid="part-name" title={name}>{name}</span>
        <span className="part-pop-now" data-testid="part-pattern">{now ? shortSwatchName(now) : 'No pattern'}</span>
      </div>
      {siblings > 1 && (
        <div className="part-pop-scope" role="group" aria-label="What a change applies to">
          <button type="button" aria-pressed={!whole} data-testid="part-one" onClick={() => onSelect([stripRef(stripId)])}>Just this one</button>
          <button type="button" aria-pressed={whole} data-testid="part-all" title={parent.name} onClick={() => onSelect([layerRef(parentId)])}>{`All ${siblings}`}</button>
        </div>
      )}
      <div className="part-pop-swatches" role="group" aria-label="Patterns">
        {choices.map(id => {
          const choice = swatchEntry(groupings, id);
          if (!choice) return null;
          const label = shortSwatchName(choice);
          return (
            <button key={id} type="button" data-testid={`part-swatch-${id}`} aria-label={label} title={label} aria-pressed={id === chosen}
                    style={{ background: patternGradient(choice.pattern, choice) }}
                    onClick={() => update(current => playOnRows(current, groupingId, refs, id))}/>
          );
        })}
      </div>
      {covered ? (
        <button type="button" className="part-pop-uncover" data-testid="part-uncover" onClick={() => update(current => uncoverRows(current, groupingId, read.covered))}>
          {`Play ${shortSwatchName(swatchEntry(groupings, covered.waiting))} here`}
        </button>
      ) : now && (
        <>
          <LookSlider prefix="adj" label="Speed" testId="part-speed" value={lookSpeedToSliderValue(now.speed ?? 1)} min={LOOK_SPEED_SLIDER_MIN} max={LOOK_SPEED_SLIDER_MAX} step={1}
                      shown={paceOf(now.patternId, now.speed ?? 1)?.short || `${(now.speed ?? 1).toFixed(2)}×`} onChange={position => edit({ speed: sliderValueToLookSpeed(position) }, 'speed')}/>
          <LookSlider prefix="adj" label="Brightness" testId="part-brightness" value={now.brightness ?? 1} min={0.05} max={1} step={0.01}
                      shown={`${Math.round((now.brightness ?? 1) * 100)}%`} onChange={brightness => edit({ brightness }, 'brightness')}/>
        </>
      )}
    </div>,
    document.body,
  );
}

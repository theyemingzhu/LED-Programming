import { useState } from 'react';
import { changeTenthsFromX, fadeFromDrag, formatFade, timeToX } from '../../../lib/timelineLayout.js';
import { swatchGradient, swatchLabel } from './timelineColours.js';
import { trackPointer } from './trackPointer.js';
import { MomentArrangement } from './MomentArrangement.jsx';

const LinkGlyph = () => (
  <svg className="tl-link" viewBox="0 0 12 12" width="10" height="10" aria-hidden="true" focusable="false">
    <path d="M5 7 7 5M4.5 8.5l-1 1a1.6 1.6 0 0 1-2.3-2.3l1-1M7.5 3.5l1-1a1.6 1.6 0 0 1 2.3 2.3l-1 1" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
  </svg>
);

// One row per player layer of the selected comp Moment, in the Layers panel's
// order, with its GPIO chip. Each row draws the layer's clips across the
// Moment: the comp's own swatch first (linked, edited in the Layers panel),
// then one clip per change. Times are relative to the Moment's start.
export function LayerRows({ moment, rect, pxPerSecond, arrangements, chips, selectedChangeId, onSelectChange, actions }) {
  const [draft, setDraft] = useState(null); // { id, at?, fadeMs? }
  const changes = moment.changes.map(change => {
    if (draft?.id !== change.id) return change;
    return { ...change, ...(draft.atMs !== undefined ? { atMs: draft.atMs } : {}), ...(draft.fadeMs !== undefined ? { fadeMs: draft.fadeMs } : {}) };
  }).sort((a, b) => a.atMs - b.atMs);

  const startMove = (event, change) => {
    event.stopPropagation();
    if (event.button !== 0) return;
    onSelectChange(change.id);
    const start = change.atMs / 100;
    trackPointer(event, {
      threshold: 0,
      onMove: dx => setDraft({ id: change.id, atMs: changeTenthsFromX(timeToX(start * 100, pxPerSecond) + dx, pxPerSecond, moment.seconds) * 100 }),
      onEnd: ({ dx, cancelled }) => {
        setDraft(null);
        if (!cancelled) actions.moveChange(change.id, changeTenthsFromX(timeToX(start * 100, pxPerSecond) + dx, pxPerSecond, moment.seconds));
      },
    });
  };
  const startFade = (event, change) => {
    event.stopPropagation();
    if (event.button !== 0) return;
    onSelectChange(change.id);
    trackPointer(event, {
      threshold: 0,
      onMove: dx => setDraft({ id: change.id, fadeMs: fadeFromDrag(change.fadeMs, dx, pxPerSecond) }),
      onEnd: ({ dx, cancelled }) => {
        setDraft(null);
        if (!cancelled) actions.setChangeFade(change.id, fadeFromDrag(change.fadeMs, dx, pxPerSecond));
      },
    });
  };

  return moment.layers.map(layer => {
    const own = changes.filter(change => change.layerId === layer.layerId);
    // Clips: [{ atMs, swatchId, change|null }] in time order.
    const stops = [{ atMs: 0, swatchId: layer.swatchId, change: null }, ...own.filter(change => change.atMs > 0).map(change => ({ atMs: change.atMs, swatchId: change.swatchId, change }))];
    const zero = own.find(change => change.atMs <= 0);
    if (zero) stops[0] = { atMs: 0, swatchId: zero.swatchId, change: null, linkedTo: zero };
    const chip = chips.get(layer.layerId) || { name: layer.layerId, number: '', colour: undefined, mix: false };
    return (
      <div className="tl-row tl-layer-row" key={layer.layerId} data-testid={`timeline-layer-${layer.layerId}`}>
        <div className="tl-gutter">
          <span className={`lyr-tab${chip.mix ? ' is-mix' : ''}`} style={chip.colour ? { background: chip.colour } : undefined} aria-hidden="true">{chip.number}</span>
          <span className="tl-gutter-name" title={chip.name}>{chip.name}</span>
        </div>
        <div className="tl-track">
          <div className="tl-span" style={{ left: rect.x, width: rect.w }} data-timeline-drop="layer"
               data-layer-id={layer.layerId} data-moment-id={moment.id}>
            {stops.map((stop, index) => {
              const next = stops[index + 1];
              const left = timeToX(stop.atMs, pxPerSecond);
              const width = Math.max(6, timeToX((next ? next.atMs : moment.lengthMs) - stop.atMs, pxPerSecond));
              const change = stop.change;
              const previous = stops[index - 1];
              const label = swatchLabel(arrangements, stop.swatchId) || (stop.swatchId ? '' : 'No pattern of its own');
              const fadePx = change ? timeToX(change.fadeMs, pxPerSecond) : 0;
              const selected = change && change.id === selectedChangeId;
              return (
                <div key={`${index}-${change?.id || 'own'}`}
                     className={`tl-clip${change ? ' is-change' : ' is-linked'}${selected ? ' is-selected' : ''}`}
                     style={{ left, width, background: swatchGradient(arrangements, stop.swatchId) || undefined }}
                     data-testid={change ? `timeline-change-${change.id}` : `timeline-linked-${layer.layerId}`}
                     tabIndex={change ? 0 : -1} role={change ? 'button' : undefined}
                     aria-label={change ? `${chip.name} changes to ${label}` : `${chip.name} plays ${label}, set in the Layers panel`}
                     title={change ? `${chip.name} changes to ${label}${change.kind && change.kind !== 'blend' ? ` as a ${change.kind}` : ''}. Right-click for how it takes over, double-click for its options. Delete removes it.` : `${label}. Set in the Layers panel.`}
                     onClick={event => { event.stopPropagation(); if (change) onSelectChange(change.id); }}
                     onContextMenu={event => { if (!change) return; event.preventDefault(); event.stopPropagation(); onSelectChange(change.id); actions.openChangeMenu(change.id, event.clientX, event.clientY); }}
                     onDoubleClick={event => { event.stopPropagation(); if (stop.swatchId) actions.editSwatch(stop.swatchId); }}
                     onKeyDown={event => {
                       if (!change) return;
                       if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); event.stopPropagation(); actions.removeChange(change.id); }
                       else if (event.key === 'Enter') actions.editSwatch(stop.swatchId);
                       else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                         event.preventDefault();
                         const box = event.currentTarget.getBoundingClientRect();
                         actions.openChangeMenu(change.id, box.left + 8, box.bottom);
                       }
                     }}>
                  {change && fadePx > 1 && previous && (
                    <span className="tl-wedge" aria-hidden="true" data-kind={change.kind || 'blend'} data-dir={change.kind === 'wipe' ? change.dir : undefined} style={{ width: Math.min(fadePx, width), background: swatchGradient(arrangements, previous.swatchId) || undefined }}/>
                  )}
                  <span className="tl-clip-label">{!change && <LinkGlyph/>}{label}</span>
                  {change && <span className="tl-grip tl-grip-start" data-testid={`timeline-change-move-${change.id}`} title={`Drag to move. At ${formatFade(change.atMs)} s`} onPointerDown={event => startMove(event, change)}/>}
                  {change && <span className="tl-grip tl-grip-fade" data-testid={`timeline-change-fade-${change.id}`} title={`Fade ${formatFade(change.fadeMs)} s. Drag to change.`}
                                   style={{ left: Math.max(0, Math.min(fadePx, width - 6)) }} onPointerDown={event => startFade(event, change)}/>}
                  {draft?.id === change?.id && change && <span className="tl-tip" role="status">{draft.atMs !== undefined ? `At ${formatFade(draft.atMs)} s` : `Fade ${formatFade(draft.fadeMs)} s`}</span>}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  });
}

/** One quiet row for a Moment whose layers cannot change, with the plain reason. */
export function NoLayersRow({ sentence, moment = null }) {
  return (
    <div className="tl-row tl-note-row" data-testid="timeline-no-layers">
      <div className="tl-gutter"><span className="tl-gutter-name">Layers</span></div>
      <div className="tl-track"><p className="tl-note">{sentence}</p><MomentArrangement moment={moment}/></div>
    </div>
  );
}

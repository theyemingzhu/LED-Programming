import { useState } from 'react';
import { changeTenthsFromX, fadeFromDrag, formatFade, timeToX } from '../../../lib/timelineLayout.js';
import { swatchGradient, swatchLabel, swatchTint } from './timelineColours.js';
import { trackPointer } from './trackPointer.js';
import { MomentArrangement } from './MomentArrangement.jsx';
import { wireJoins } from './layerChips.js';
import { WireChip, WireIndent, WireLine } from '../comps/WireMark.jsx';

const LinkGlyph = () => (
  <svg className="tl-link" viewBox="0 0 12 12" width="10" height="10" aria-hidden="true" focusable="false">
    <path d="M5 7 7 5M4.5 8.5l-1 1a1.6 1.6 0 0 1-2.3-2.3l1-1M7.5 3.5l1-1a1.6 1.6 0 0 1 2.3 2.3l-1 1" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
  </svg>
);

// The pattern's palette, small, beside its name.
const PaletteChip = ({ arrangements, swatchId }) => <i className="tl-lbar-chip" aria-hidden="true" style={{ background: swatchGradient(arrangements, swatchId) || undefined }}/>;
// The narrowest bar that has room for a name.
const NAMED_BAR_PX = 72;

// The show's layers, one row each, in the Layers panel's order, across every Moment.
// A layer's bar is its swatch in each comp Moment (the same colours as the comps
// sheet); neighbouring Moments that give a layer the same pattern draw one bar.
// A Moment that is not a comp draws a muted hatched bar. Names and the editable
// clips (the comp's own swatch, then one clip per change) belong to the selected
// Moment only. Times in clips are relative to that Moment's start.

/** The layer ids of the show, the first comp's (or the selected one's) order first. */
export function showLayerIds(moments, selectedId) {
  const comps = moments.filter(moment => moment.type === 'comp');
  const lead = comps.find(moment => moment.id === selectedId) || comps[0];
  const seen = new Set();
  const ids = [];
  for (const moment of [lead, ...comps]) {
    for (const layer of moment?.layers || []) if (!seen.has(layer.layerId)) { seen.add(layer.layerId); ids.push(layer.layerId); }
  }
  return ids;
}

// Pieces of one layer's row: [{ startMs, endMs, swatchId|null, hatch }], the same pattern run together.
export function layerPieces(moments, layerId) {
  const pieces = [];
  for (const moment of moments) {
    const end = moment.startMs + moment.lengthMs;
    if (moment.type !== 'comp') { pieces.push({ startMs: moment.startMs, endMs: end, swatchId: null, hatch: true }); continue; }
    const layer = moment.layers.find(item => item.layerId === layerId);
    if (!layer) continue;
    const own = moment.changes.filter(change => change.layerId === layerId).sort((a, b) => a.atMs - b.atMs);
    const zero = own.find(change => change.atMs <= 0);
    const stops = [{ atMs: 0, swatchId: zero ? zero.swatchId : layer.swatchId }, ...own.filter(change => change.atMs > 0).map(change => ({ atMs: change.atMs, swatchId: change.swatchId }))];
    stops.forEach((stop, index) => {
      if (!stop.swatchId) return;
      pieces.push({ startMs: moment.startMs + stop.atMs, endMs: index + 1 < stops.length ? moment.startMs + stops[index + 1].atMs : end, swatchId: stop.swatchId, hatch: false });
    });
  }
  return pieces.reduce((merged, piece) => {
    const last = merged[merged.length - 1];
    if (last && last.endMs === piece.startMs && last.hatch === piece.hatch && last.swatchId === piece.swatchId) last.endMs = piece.endMs;
    else merged.push({ ...piece });
    return merged;
  }, []);
}

export function LayerRows({ moments, selectedId, interactive, pxPerSecond, arrangements, chips, selectedChangeId, onSelectChange, actions }) {
  const [draft, setDraft] = useState(null); // { id, at?, fadeMs? }
  const selected = moments.find(moment => moment.id === selectedId && moment.type === 'comp') || null;
  const rect = selected ? { x: timeToX(selected.startMs, pxPerSecond), w: timeToX(selected.lengthMs, pxPerSecond) } : null;

  const startMove = (event, change) => {
    event.stopPropagation();
    if (event.button !== 0) return;
    onSelectChange(change.id);
    const start = change.atMs / 100;
    trackPointer(event, {
      threshold: 0,
      onMove: dx => setDraft({ id: change.id, atMs: changeTenthsFromX(timeToX(start * 100, pxPerSecond) + dx, pxPerSecond, selected.seconds) * 100 }),
      onEnd: ({ dx, cancelled }) => {
        setDraft(null);
        if (!cancelled) actions.moveChange(change.id, changeTenthsFromX(timeToX(start * 100, pxPerSecond) + dx, pxPerSecond, selected.seconds));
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

  const changes = selected ? selected.changes.map(change => {
    if (draft?.id !== change.id) return change;
    return { ...change, ...(draft.atMs !== undefined ? { atMs: draft.atMs } : {}), ...(draft.fadeMs !== undefined ? { fadeMs: draft.fadeMs } : {}) };
  }).sort((a, b) => a.atMs - b.atMs) : [];

  const layerIds = showLayerIds(moments, selectedId);
  const joins = wireJoins(layerIds.map(id => chips.get(id)?.output ?? null));
  return layerIds.map((layerId, rowIndex) => {
    const chip = chips.get(layerId) || { name: layerId, colour: undefined };
    const pieces = layerPieces(moments, layerId);
    const layer = selected?.layers.find(item => item.layerId === layerId);
    const editable = interactive && layer;
    const own = editable ? changes.filter(change => change.layerId === layerId) : [];
    // Clips: [{ atMs, swatchId, change|null }] in time order.
    const stops = editable ? [{ atMs: 0, swatchId: layer.swatchId, change: null }, ...own.filter(change => change.atMs > 0).map(change => ({ atMs: change.atMs, swatchId: change.swatchId, change }))] : [];
    const zero = own.find(change => change.atMs <= 0);
    if (zero && stops.length) stops[0] = { atMs: 0, swatchId: zero.swatchId, change: null, linkedTo: zero };
    return (
      <div className="tl-row tl-layer-row" key={layerId} data-testid={`timeline-layer-${layerId}`}>
        <div className="tl-gutter">
          <WireLine chip={chip} join={joins[rowIndex]}/>
          <WireIndent depth={chip.depth}/>
          <WireChip chip={chip}/>
          <span className="tl-gutter-name" title={chip.name}>{chip.name}</span>
        </div>
        <div className="tl-track">
          {pieces.map(piece => {
            const width = Math.max(2, timeToX(piece.endMs - piece.startMs, pxPerSecond));
            // The selected Moment's own clips name themselves; every other stretch carries its name here.
            const named = !piece.hatch && width >= NAMED_BAR_PX && !(editable && piece.startMs >= selected.startMs && piece.startMs < selected.startMs + selected.lengthMs);
            return (
              <span key={`${piece.startMs}-${piece.hatch ? 'h' : piece.swatchId}`} className={`tl-lbar${piece.hatch ? ' tl-lbar--hatch' : ''}`} aria-hidden="true"
                    data-testid={piece.hatch ? undefined : `timeline-bar-${layerId}`}
                    style={{ left: timeToX(piece.startMs, pxPerSecond), width, background: piece.hatch ? undefined : swatchTint(arrangements, piece.swatchId) || undefined }}>
                {named && <span className="tl-lbar-name"><PaletteChip arrangements={arrangements} swatchId={piece.swatchId}/>{swatchLabel(arrangements, piece.swatchId)}</span>}
              </span>
            );
          })}
          {editable && (
            <div className="tl-span" style={{ left: rect.x, width: rect.w }} data-timeline-drop="layer"
                 data-layer-id={layerId} data-moment-id={selected.id}>
              {stops.map((stop, index) => {
                const next = stops[index + 1];
                const left = timeToX(stop.atMs, pxPerSecond);
                const width = Math.max(6, timeToX((next ? next.atMs : selected.lengthMs) - stop.atMs, pxPerSecond));
                const change = stop.change;
                const previous = stops[index - 1];
                const label = swatchLabel(arrangements, stop.swatchId) || (stop.swatchId ? '' : 'No pattern of its own');
                const fadePx = change ? timeToX(change.fadeMs, pxPerSecond) : 0;
                const picked = change && change.id === selectedChangeId;
                return (
                <div key={`${index}-${change?.id || 'own'}`}
                     className={`tl-clip${change ? ' is-change' : ' is-linked'}${picked ? ' is-selected' : ''}`}
                     style={{ left, width, background: change ? swatchTint(arrangements, stop.swatchId) || undefined : 'transparent' }}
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
                    <span className="tl-wedge" aria-hidden="true" data-kind={change.kind || 'blend'} data-dir={change.kind === 'wipe' ? change.dir : undefined} style={{ width: Math.min(fadePx, width), background: swatchTint(arrangements, previous.swatchId) || undefined }}/>
                  )}
                  <span className="tl-clip-label">{!change && <LinkGlyph/>}{stop.swatchId && <PaletteChip arrangements={arrangements} swatchId={stop.swatchId}/>}{label}</span>
                  {change && <span className="tl-grip tl-grip-start" data-testid={`timeline-change-move-${change.id}`} title={`Drag to move. At ${formatFade(change.atMs)} s`} onPointerDown={event => startMove(event, change)}/>}
                  {change && <span className="tl-grip tl-grip-fade" data-testid={`timeline-change-fade-${change.id}`} title={`Fade ${formatFade(change.fadeMs)} s. Drag to change.`}
                                   style={{ left: Math.max(0, Math.min(fadePx, width - 6)) }} onPointerDown={event => startFade(event, change)}/>}
                  {draft?.id === change?.id && change && <span className="tl-tip" role="status">{draft.atMs !== undefined ? `At ${formatFade(draft.atMs)} s` : `Fade ${formatFade(draft.fadeMs)} s`}</span>}
                </div>
                );
              })}
            </div>
          )}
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

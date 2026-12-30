/* Comps in the Patterns library.
   A comp is a Layout arrangement played from the playlist, by reference: there
   is no copy here. The chips read the arrangement record, a change to a player
   below writes the same record Layout writes (setLayerLook / updateSwatch), and
   the preview is the one function Layout uses (applyGroupingToPreviewSegments).
   Kept apart from lw-pattern.jsx so that screen stays thin. */
import React, { useMemo } from 'react';
import { LookArtwork } from '../components/patterns/LookArtwork.jsx';
import { LookSliders } from '../components/layout/layers/PatternPanel.jsx';
import { applyGroupingToPreviewSegments } from '../lib/groupingPreview.js';
import { activeColumnId, columnView, columnsOf, hasColumns, selectColumn, viewKey } from '../lib/compColumns.js';
import { groupingPlays } from '../lib/cardArrangement.js';
import { entryPlaysComp, withCompInController } from '../lib/cardPlaylist.js';
import {
  customSwatches, groupingHasFlows, groupingLines, playsOwnLook, selectGrouping, swatchOf, resolveGrouping, setLayerLook, setStripLook, updateSwatch,
} from '../lib/groupings.js';
import { REAL_PATTERNS, REAL_PATTERN_BY_ID } from './v3-data.js';
import { OVERLAY_CARD_NOTE, hasVisibleOverlays, visibleOverlays } from '../lib/overlays.js';
import { SoundMark, SoundRow } from '../components/layout/layers/SoundRow.jsx';
import { FeelRow } from '../components/layout/layers/FeelRow.jsx';
import { compReactsToSound } from '../lib/soundSpread.js';
import { compOverlayStops } from '../lib/compOverlayPreview.js';
import { withTwinSegments } from '../lib/stripTwins.js';
import { placedLookGradient } from '../lib/placedSwatches.js';
import './comp-overlays.css';


// The arrangements that ask for something on the card; the others would play
// the plain sections, which Layout and the section list already show.
// One item per comp: an arrangement with several comps gives a view of each
// (it carries `columnId` and `columnName`), so none of them is hidden here.
export const playingComps = groupings => (groupings?.groupings || [])
  .flatMap(grouping => (hasColumns(grouping) ? columnsOf(grouping).map(column => columnView(groupings, grouping.id, column.id)) : [grouping]))
  .filter(view => groupingPlays(view) || hasVisibleOverlays(view));

const compName = view => view.columnName || view.name;

// "Whole tree + Ember rings": the comp with its top overlay showing.
export const compTitle = grouping => {
  const top = visibleOverlays(grouping)[0];
  return top ? `${compName(grouping)} + ${top.name}` : compName(grouping);
};

// The preview segments for one arrangement: Layout's own function.
// With no `columnId` it is the comp the arrangement shows now.
export function compPreviewSegments(segments, groupings, groupingId, options, columnId = null) {
  const grouping = columnId ? columnView(groupings, groupingId, columnId) : groupings?.groupings?.find(item => item.id === groupingId);
  if (!grouping) return segments;
  // This preview does not follow echoes, so a Flow is shown along the wire here.
  return applyGroupingToPreviewSegments(segments, resolveGrouping(groupings, grouping), { ...options, flows: false });
}

// The layers and strips that play a look of their own, as rows.
function playersOf(grouping) {
  const { players, strips } = groupingLines(grouping);
  return [
    ...players.filter(({ layer }) => playsOwnLook(layer)).map(({ layer }) => ({
      key: `layer:${layer.id}`, name: layer.name, look: layer.look,
      pick: (state, groupingId, swatchId) => setLayerLook(state, groupingId, layer.id, swatchId),
    })),
    ...strips.map(({ stripId, look }) => ({
      key: `strip:${stripId}`, name: stripId, look,
      pick: (state, groupingId, swatchId) => setStripLook(state, groupingId, stripId, swatchId),
    })),
  ];
}

// The rows of one comp, resolved: what the Sections list and Tune pane show
// while that comp is open, so the patterns live in one place.
export function compPlayers(groupings, groupingId) {
  const grouping = groupings?.groupings?.find(item => item.id === groupingId);
  return grouping ? playersOf(resolveGrouping(groupings, grouping)) : [];
}

const reactsToSwatch = (groupings, look) => Boolean(swatchOf(groupings, look?.swatchId)?.react);

// Opens a comp: its arrangement, showing that comp.
export const openComp = (state, groupingId, columnId = null) => {
  const next = selectGrouping(state, groupingId);
  return columnId ? selectColumn(next, groupingId, columnId) : next;
};

const openInLayout = (update, view) => {
  update(current => openComp(current, view.id, view.columnId));
  window.location.hash = '#screen=layout';
};

// How many Moments of the Timeline play this comp.
const momentsOf = (playlist, grouping, columnId) => (Array.isArray(playlist) ? playlist : [])
  .filter(entry => entryPlaysComp(entry, grouping, columnId)).length;

const patternLabel = (groupings, look) => {
  const custom = customSwatches(groupings).find(item => item.id === look?.swatchId);
  return custom?.name || REAL_PATTERN_BY_ID.get(look?.patternId)?.label || look?.patternId || '';
};

export function CompSections({ groupings, groupingId, players, selectedKey, onSelect, stripName }) {
  return (
    <div className="pm-section-list" data-testid="comp-section-list" aria-label="Comp sections">
      {players.map(row => {
        const pal = REAL_PATTERN_BY_ID.get(row.look.patternId)?.pal;
        const fill = pal?.length > 1 ? `linear-gradient(90deg, ${pal.join(', ')})` : pal?.[0];
        const on = row.key === selectedKey;
        const name = row.key.startsWith('strip:') ? stripName(row.name) : row.name;
        return (
          <div key={row.key} className={`pm-section-entry${on ? ' on' : ''}${fill ? ' has-fill' : ''}`} style={fill ? { '--pm-fill': fill } : undefined}>
            <button type="button" className={`pm-section-item${on ? ' on' : ''}`} aria-pressed={on} data-testid="comp-section" onClick={() => onSelect(row.key)}>
              <span className="pm-section-identity"><strong title={name}>{name}</strong><small>From Layout</small></span>
              <span className="pm-section-look">
                {fill && <span className="pm-section-palette" style={{ background: fill }} aria-hidden="true" />}
                <span className="pm-section-pattern-name" data-testid="comp-section-pattern">{patternLabel(groupings, row.look)}</span>
                {reactsToSwatch(groupings, row.look) && <SoundMark inline/>}
              </span>
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function CompTunePane({ groupings, groupingId, comp, player, update, stripName }) {
  if (!player) return null;
  const customs = customSwatches(groupings);
  const swatch = swatchOf(groupings, player.look.swatchId);
  const name = player.key.startsWith('strip:') ? stripName(player.name) : player.name;
  return (
    <div className="card pm-pane pm-tune-pane" data-testid="comp-tune-pane">
      <div className="sec-h pm-tuning-scope" data-testid="comp-tuning-scope"><span className="t">Tune · {comp} · {name}</span><span className="m">{patternLabel(groupings, player.look)}</span></div>
      <label className="comp-slider"><span className="comp-slider-label">Pattern</span>
        <select value={player.look.swatchId} aria-label={`Pattern for ${name}`} data-testid="comp-tune-pattern"
                onChange={event => update(current => player.pick(current, groupingId, event.target.value))}>
          {REAL_PATTERNS.map(pattern => <option key={pattern.id} value={pattern.id}>{pattern.label}</option>)}
          {customs.map(custom => <option key={custom.id} value={custom.id}>{custom.name}</option>)}
        </select><span/></label>
      <LookSliders prefix="comp" look={player.look} testIds={false}
                   onChange={patch => update(current => updateSwatch(current, player.look.swatchId, patch))}/>
      <FeelRow swatch={swatch} update={update} bare/>
      <SoundRow swatch={swatch} update={update} bare tools/>
    </div>
  );
}

function CompPlayers({ groupings, groupingId, update, stripName }) {
  const grouping = groupings.groupings.find(item => item.id === groupingId);
  const resolved = resolveGrouping(groupings, grouping);
  const rows = playersOf(resolved);
  const customs = customSwatches(groupings);
  if (!rows.length) return <p className="comp-note">Nothing here plays a pattern of its own. Set patterns in Layout.</p>;
  return (
    <ul className="comp-players" data-testid="comp-players" aria-label="What plays in this comp">
      {rows.map(row => {
        return (
          <li key={row.key} className="comp-player" data-testid="comp-player">
            <span className="comp-player-name" title={row.name}>{row.key.startsWith('strip:') ? stripName(row.name) : row.name}{reactsToSwatch(groupings, row.look) && <SoundMark inline/>}</span>
            <select value={row.look.swatchId} aria-label={`Pattern for ${row.name}`} data-testid="comp-player-pattern"
                    onChange={event => update(current => row.pick(current, groupingId, event.target.value))}>
              {REAL_PATTERNS.map(pattern => <option key={pattern.id} value={pattern.id}>{pattern.label}</option>)}
              {customs.map(custom => <option key={custom.id} value={custom.id}>{custom.name}</option>)}
            </select>
            <details className="comp-tune">
              <summary aria-label={`Tune ${row.name}`} title="Speed, brightness and color. A pattern's settings are shared by everything that plays it.">Tune</summary>
              <LookSliders prefix="comp" look={row.look} testIds={false}
                           onChange={patch => update(current => updateSwatch(current, row.look.swatchId, patch))}/>
            </details>
          </li>
        );
      })}
    </ul>
  );
}

export function CompShelf({
  groupings, update, standaloneController, setStandaloneController, selectedId, onSelect, segments, twins = [], viewBox, stripName = id => id,
  disabled = false, previewOptions,
}) {
  const playing = useMemo(() => playingComps(groupings), [groupings]);
  const arrangementIds = useMemo(() => groupings.groupings.map(item => item.id), [groupings]);
  const artwork = useMemo(() => new Map(playing.map(grouping => [
    viewKey(grouping), compPreviewSegments(segments, groupings, grouping.id, previewOptions, grouping.columnId),
  ])), [playing, segments, groupings, previewOptions]);
  // With overlays, the drawing shows the patterns with the pictures mixed in.
  const mixedStops = useMemo(() => new Map(playing.map(grouping => [
    viewKey(grouping), compOverlayStops(artwork.get(viewKey(grouping)) || [], grouping),
  ])), [playing, artwork]);
  if (!playing.length) return null;
  const playlist = standaloneController?.playlist;
  return (
    <section className="comp-shelf" data-testid="comp-shelf" aria-label="Comps">
      <div className="project-stack-shelf">
        {playing.map(grouping => {
          const key = viewKey(grouping);
          const columnId = grouping.columnId || null;
          const record = groupings.groupings.find(item => item.id === grouping.id);
          const selected = selectedId === grouping.id && (!columnId || columnId === activeColumnId(record));
          const art = artwork.get(key) || [];
          const mixed = mixedStops.get(key);
          const top = visibleOverlays(grouping)[0] || null;
          const title = compTitle(grouping);
          const name = compName(grouping);
          const moments = momentsOf(playlist, record, columnId);
          const inPlaylist = moments > 0;
          const momentsNote = moments === 1 ? 'In the Timeline as 1 Moment' : `In the Timeline as ${moments} Moments`;
          return (
            <article key={key} className={`project-stack-card comp-chip${selected ? ' is-active' : ''}`} data-testid="comp-chip" data-grouping-id={grouping.id} data-column-id={columnId || undefined}
                     data-overlays={top ? visibleOverlays(grouping).length : undefined}
                     onDoubleClick={event => { if (!event.target.closest('button, select, input, summary, a')) openInLayout(update, grouping); }}>
              <button type="button" className="project-stack-name-button project-stack-card-head" aria-pressed={selected}
                      aria-label={`Preview the comp ${title}`}
                      title={top ? `A Layout arrangement with overlays on top. ${OVERLAY_CARD_NOTE}` : 'A Layout arrangement. Tuning it here or in Layout changes both.'}
                      onClick={event => onSelect(selected ? null : grouping.id, columnId, event)}>
                {top && <span className="comp-overlay-mark" data-testid="comp-overlay-mark" aria-hidden="true">
                  <svg viewBox="0 0 16 16"><path d="M8 2.500 14 5.500 8 8.500 2 5.500zM2 8.500l6 3 6-3M2 11l6 3 6-3"/></svg>
                  <span className="comp-overlay-thumb" style={{ background: placedLookGradient(top.picture) }}/>
                </span>}
                <strong>{title}</strong>
                {compReactsToSound(groupings, grouping.id, columnId) && <SoundMark inline/>}
              </button>
              {/* A first click can belong to a double-click for Layout.
                  Point to Preview without playing or storing a different look. */}
              <div className="project-stack-art" aria-hidden="true" data-testid="comp-art" title="Double-click to open in Layout"
                   onClick={event => event.currentTarget.previousElementSibling?.focus({ preventScroll: true })}>
                <LookArtwork segments={withTwinSegments(art, twins)} viewBox={viewBox}
                             colorsForTarget={id => mixed?.get(id) || art.find(segment => (segment.targetId || segment.id) === id)?.palette || null}/>
                {!selected && <span className="comp-preview-hint">Click the name to preview</span>}
              </div>
              {top && <p className="comp-note comp-overlay-note" data-testid="comp-overlay-note">{OVERLAY_CARD_NOTE}</p>}
              <div className="project-stack-card-actions">
                {inPlaylist
                  ? <button type="button" className="btn" data-testid="comp-remove-from-playlist" disabled={disabled} aria-label={`Take ${name} out of the Timeline`} title={momentsNote}
                            onClick={() => setStandaloneController(previous => withCompInController(previous, record, false, { groupingIds: arrangementIds, columnId }))}>In Timeline</button>
                  : <button type="button" className="btn" data-testid="comp-add-to-playlist" disabled={disabled} aria-label={`Add ${name} to the Timeline`} title="Add this comp to the Timeline as a Moment"
                            onClick={() => setStandaloneController(previous => withCompInController(previous, record, true, { groupingIds: arrangementIds, columnId }))}>Add to Timeline</button>}
                <button type="button" className="btn comp-open-layout" data-testid="comp-open-layout" aria-label={`Open ${name} in Layout`} title="Open in Layout"
                        onClick={() => openInLayout(update, grouping)}>
                  <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3h4v4H3zM9 3h4v4H9zM3 9h4v4H3zM9 11h4M11 9v4"/></svg>
                </button>
              </div>
              {groupingHasFlows(grouping) && <p className="comp-note comp-flow-note" data-testid="comp-flow-note">Flow shows in Layout.</p>}
              {selected && <CompPlayers groupings={groupings} groupingId={grouping.id} update={update} stripName={stripName}/>}
            </article>
          );
        })}
      </div>
    </section>
  );
}

import { useEffect, useState } from 'react';
import { findLayer, layerCanFlow, layerRef, parseRef, stripIdsIn, updateSwatch } from '../../../lib/groupings.js';
import { adjustOwnLook, adjustRows, parentLayerId, readAdjust, shortSwatchName, uncoverRows } from '../../../lib/adjust.js';
import { isBuiltPatternId } from '../../../lib/builtPattern.js';
import { canRecolour } from '../../../lib/lookPalette.js';
import { paceOf } from '../../../lib/patternPace.js';
import {
  LOOK_SPEED_SLIDER_MAX, LOOK_SPEED_SLIDER_MIN, lookSpeedToSliderValue, sliderValueToLookSpeed,
} from '../../../lib/controlScale.js';
import { REAL_PATTERN_BY_ID } from '../../../v3/v3-data.js';
import { LookSlider, patternGradient, swatchEntry } from './PatternPanel.jsx';
import { ColoursRow } from './ColoursRow.jsx';
import { EmptyHint } from './EmptyHint.jsx';
import { FeelRow } from './FeelRow.jsx';
import { FlowRow } from './FlowRow.jsx';
import { SoundRow } from './SoundRow.jsx';
import { ColorsTray, KeepRow, OpenRow, SoundTray, TopTray, reworkEntry, topWords } from './AdjustTrays.jsx';
import { overlayHistoryStep } from './overlayStore.js';
import './adjust.css';

// The body of the Adjust panel: every setting of what the selected rows play, in
// one place. Layout's dock and the Patterns page both draw this, on the same
// record (lib/adjust.js), so a change made on one page is there on the other.
//
//   refs      the selected rows ('layer:x', 'strip:y', the whole piece)
//   place     what is selected, in words: "3 strips"
//   nameOf    a row's name
//   lookOf    the piece's own look on a strip, for rows the comp gives no pattern
//   focusId   a swatch clicked while nothing is selected: it is adjusted itself

const same = (list, read) => list.every(item => JSON.stringify(read(item) ?? null) === JSON.stringify(read(list[0]) ?? null));

// The first strip in the selected rows.
function firstStripOf(groupings, groupingId, refs, stripIds) {
  const row = parseRef(refs[0]);
  if (row?.type === 'strip') return row.id;
  const layer = findLayer((groupings?.groupings || []).find(item => item.id === groupingId), row?.id);
  return (layer ? stripIdsIn(layer)[0] : stripIds[0]) || '';
}

export function AdjustRows({
  groupings, groupingId, refs = [], place = '', nameOf = () => '', stripIds = [], playlist = null, update, lookOf = null,
  focusId = null, stripNames = null, onSelect = null, onSelectFirst = null, onEditSwatch = null, nameTestId = 'adjust-name', emptyTestId = 'adjust-empty',
}) {
  const [every, setEvery] = useState(false);
  const [open, setOpen] = useState('');
  const key = `${groupingId}|${refs.join()}`;
  // A new selection starts at "only these" again: the safe one.
  useEffect(() => { setEvery(false); }, [key]);

  const options = { stripIds, playlist };
  const read = refs.length ? readAdjust(groupings, groupingId, refs, options) : { playing: [], covered: [], swatchIds: [], elsewhere: false };
  const focused = !refs.length && focusId;
  const picked = (focused ? [focusId] : read.swatchIds).map(id => swatchEntry(groupings, id)).filter(Boolean);
  const ownLook = refs.length && !picked.length && !read.covered.length && lookOf ? lookOf(firstStripOf(groupings, groupingId, refs, stripIds)) : null;
  const ownEntry = ownLook ? swatchEntry(groupings, ownLook.patternId) : null;
  const entries = ownEntry ? [{ ...ownEntry, ...Object.fromEntries(['speed', 'brightness', 'hueShift'].filter(name => Number.isFinite(ownLook[name])).map(name => [name, ownLook[name]])) }] : picked;

  if (!refs.length && !entries.length) {
    return (
      <EmptyHint className="motion-empty" testId={emptyTestId}
                 action={onSelectFirst ? { label: 'Select a layer', testId: 'motion-select-layer', onClick: onSelectFirst } : null}>Select a layer, strips or a swatch to adjust it.</EmptyHint>
    );
  }

  const covered = read.covered[0];
  const coveredNote = covered && (
    <div className="adj-covered" data-testid="adjust-covered" role="status">
      <p>{`${shortSwatchName(swatchEntry(groupings, covered.swatchId))} on ${nameOf(covered.from) || 'a group'} plays over ${read.covered.length > 1 ? 'these' : 'this'}.`}</p>
      <button type="button" className="adj-word" data-testid="adjust-uncover" onClick={() => update(current => uncoverRows(current, groupingId, read.covered))}>
        {read.covered.every(item => item.waiting === covered.waiting) ? `Play ${shortSwatchName(swatchEntry(groupings, covered.waiting))} here` : 'Play their own here'}
      </button>
      {onSelect && <button type="button" className="adj-word" data-testid="adjust-select-cover" onClick={() => onSelect(covered.from)}>{`Select ${nameOf(covered.from) || 'the group'}`}</button>}
    </div>
  );
  if (!entries.length) {
    return coveredNote
      ? <div className="adj" data-testid="adjust-rows">{coveredNote}</div>
      : <EmptyHint className="motion-empty" testId="adjust-no-pattern">{`Nothing plays on ${place || 'it'} yet. Click a pattern.`}</EmptyHint>;
  }

  const first = entries[0];
  const many = entries.length > 1;
  const names = [...new Set(entries.map(shortSwatchName))];
  const label = names.length > 1 ? `${names.length} patterns` : names[0];
  const scope = every && read.elsewhere ? 'every' : 'only';
  const edit = (patch, step = null) => update(current => (focused
    ? updateSwatch(current, focusId, patch)
    : ownEntry ? adjustOwnLook(current, groupingId, refs, ownLook, patch, { ...options, place })
    : adjustRows(current, groupingId, refs, patch, { ...options, scope, place })), step ? { history: overlayHistoryStep(`adjust:${step}:${scope}:${key}`) } : undefined);

  const pace = paceOf(first.patternId, first.speed);
  const mixedSpeed = !same(entries, item => item.speed);
  const mixedHue = !same(entries, item => item.hueShift);
  const mixedBright = !same(entries, item => item.brightness);
  const colourable = entries.filter(item => canRecolour(item.patternId));
  const oneRecipe = !many && (!focused || isBuiltPatternId(first.patternId));
  const canColour = colourable.length > 0 || oneRecipe;
  const own = item => REAL_PATTERN_BY_ID.get(item.patternId)?.pal || item.pattern.pal || [];
  // Colors by hand, character and layers live in a pattern's recipe (lib/rework.js).
  const rework = (change, step = null) => update(current => reworkEntry(ownEntry ? adjustOwnLook(current, groupingId, refs, ownLook, {}, { ...options, place }) : current,
    { groupingId, refs, entry: first, scope, focused, options: { ...options, place, palette: own(first) } }, change), step ? { history: overlayHistoryStep(`adjust:${step}:${scope}:${key}`) } : undefined);
  const slowDown = !many && pace?.busy && !pace.atGallery;

  // Flow belongs to a layer. For strips the row names the layer that has it.
  const grouping = (groupings?.groupings || []).find(item => item.id === groupingId);
  const rows = refs.map(parseRef).filter(Boolean);
  const layerIds = rows.length && rows.every(row => row.type === 'layer' && layerCanFlow(grouping, row.id)) ? rows.map(row => row.id) : [];
  const flowLayer = layerIds.length ? findLayer(grouping, layerIds[0]) : null;
  const parents = !flowLayer && rows.length && rows.every(row => row.type === 'strip') ? [...new Set(refs.map(ref => parentLayerId(grouping, ref)))] : [];
  const flowParent = parents.length === 1 && parents[0] && layerCanFlow(grouping, parents[0]) ? parents[0] : null;

  return (
    <div className="adj" data-testid="adjust-rows">
      <div className="adj-head">
        <i className="adj-chip" style={{ background: patternGradient(first.pattern, first) }} aria-hidden="true"/>
        <span className="adj-name" data-testid={nameTestId} title={first.label}>{label}</span>
        <span className="adj-place" data-testid="adjust-place" title={place}>{focused ? 'Everywhere it plays' : place}</span>
      </div>
      {!focused && (
        <div className="adj-scope" role="group" aria-label="What a change applies to">
          <button type="button" aria-pressed={scope === 'only'} data-testid="adjust-only" onClick={() => setEvery(false)}>{refs.length > 1 ? `Only these ${refs.length}` : 'Only here'}</button>
          <button type="button" aria-pressed={scope === 'every'} data-testid="adjust-every" disabled={!read.elsewhere}
                  title={read.elsewhere ? 'Change it everywhere it plays' : 'It plays nowhere else'} onClick={() => setEvery(true)}>{names.length > 1 ? 'Everywhere' : `Every ${label}`}</button>
        </div>
      )}
      {coveredNote}
      <LookSlider prefix="adj" label="Speed" testId="adjust-speed" value={lookSpeedToSliderValue(first.speed)} min={LOOK_SPEED_SLIDER_MIN} max={LOOK_SPEED_SLIDER_MAX} step={1}
                  shown={mixedSpeed ? 'Mixed' : !many && pace?.short ? pace.short : `${first.speed.toFixed(2)}×`} onChange={position => edit({ speed: sliderValueToLookSpeed(position) }, 'speed')}/>
      {slowDown && (
        <p className="adj-note"><span>Busy on a wall.</span>
          <button type="button" className="adj-word" data-testid="adjust-gallery-pace" onClick={() => edit({ speed: pace.gallerySpeed })}>Slow it down</button></p>
      )}
      <OpenRow id="colors" label="Colors" open={open === 'colors' && canColour} onToggle={canColour ? setOpen : null}
               tray={canColour && <ColorsTray entries={colourable.length ? colourable : entries} groupings={groupings} palette={own(colourable[0] || first)} resetKey={key} rework={rework} edit={edit}/>}>
      {colourable.length
        ? <ColoursRow swatch={colourable[0]} groupings={groupings} ownColours={own(colourable[0])} onEdit={edit} mixed={!same(colourable, item => item.palette)}/>
        : (
          <div className="ptn-colours is-fixed" data-testid="colours-fixed" title="This pattern keeps its own colors. Hue turns them.">
            <div className="ptn-colours-head"><span className="ptn-colours-label">Colors</span><span className="ptn-colours-now">Its own</span></div>
            <div className="ptn-colours-chips" aria-hidden="true">{own(first).slice(0, 6).map((colour, index) => <i key={index} className="adj-dot" style={{ background: colour }}/>)}</div>
          </div>
        )}
      </OpenRow>
      <LookSlider prefix="adj" label="Hue" testId="adjust-hue" value={first.hueShift} min={-128} max={128} step={1} shown={mixedHue ? 'Mixed' : String(first.hueShift)}
                  onChange={hueShift => edit({ hueShift }, 'hue')}/>
      <LookSlider prefix="adj" label="Brightness" testId="adjust-brightness" value={first.brightness} min={0.05} max={1} step={0.01} shown={mixedBright ? 'Mixed' : `${Math.round(first.brightness * 100)}%`}
                  onChange={brightness => edit({ brightness }, 'brightness')}/>
      {flowLayer && <FlowRow layer={flowLayer} layerIds={layerIds} groupingId={groupingId} update={update}/>}
      {flowParent && onSelect && (
        <div className="ptn-flow" data-testid="adjust-flow-parent"><div className="ptn-flow-row"><span className="ptn-flow-label">Flow</span>
          <button type="button" className="adj-word" title="Flow runs through all the strips of a layer" onClick={() => onSelect(layerRef(flowParent))}>{`Set on ${nameOf(layerRef(flowParent))}`}</button></div></div>
      )}
      <FeelRow swatch={first} onEdit={edit} mixed={!same(entries, item => item.feel || 'still')}/>
      <OpenRow id="sound" label="Sound" open={open === 'sound'} onToggle={setOpen} tray={<SoundTray entries={entries} edit={edit}/>}>
        <SoundRow test={false} swatch={first} onEdit={edit} mixed={!same(entries, item => item.react)} onOpenOptions={onEditSwatch}/>
      </OpenRow>
      {oneRecipe && (
        <OpenRow id="top" label="On top" open={open === 'top'} onToggle={setOpen} tray={<TopTray entry={first} groupings={groupings} palette={own(first)} rework={rework}/>}>
          <div className="adj-top"><span>On top</span><span data-testid="adjust-top-now">{topWords(groupings, first)}</span></div>
        </OpenRow>
      )}
      {!many && !focused && !ownEntry && <KeepRow entry={first} groupings={groupings} groupingId={groupingId} refs={refs} options={{ ...options, place }} stripNames={stripNames} update={update}/>}
    </div>
  );
}

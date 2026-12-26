import { useEffect, useMemo, useState } from 'react';
import { findLayer, insertStripAfter, isKaleidoscope, kaleidoscopeSidesOf, layerRef, patternStateOf, setPatternShown, stripIdsIn } from '../../../lib/groupings.js';
import { FEELS } from '../../../lib/swatchFeel.js';
import { isTwin } from '../../../lib/stripTwins.js';
import { EmptyHint } from './EmptyHint.jsx';
import { patternGradient, swatchEntry } from './PatternPanel.jsx';
import { pinName } from './WiringPanel.jsx';
import { DockBarTools, DockTitle, useDockFold } from './dock/PanelDock.jsx';
import './properties-panel.css';

// The Properties panel: what matters about the current selection, in one place, like Illustrator's.
// It only reads the selection the other panels read and calls the same actions they call.
//   Nothing selected : a hint.
//   One strip        : name, output, count, length, direction, layer and swatch, with a few quick actions.
//   One layer        : name, strips and LEDs, outputs, swatch and its Feel, mirror or Kaleidoscope, on or off.
//   Several          : how many strips, how many LEDs, which outputs.
const COLLAPSED_KEY = 'lw_layout_properties_panel_collapsed';
const chevron = <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 4 4 4-4 4"/></svg>;

const outputsText = pins => {
  const list = [...new Set(pins.filter(pin => pin != null))].sort((a, b) => a - b);
  return list.length ? list.map(pinName).join(', ') : 'None yet';
};

function Field({ label, children, testId }) {
  return (
    <div className="prop-row" data-testid={testId}>
      <span className="prop-label">{label}</span>
      <span className="prop-value">{children}</span>
    </div>
  );
}

// A boxed text field that renames on Enter or when it loses focus; Escape puts the old name back.
function NameBox({ value, label, testId, disabled, onCommit }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const finish = () => {
    const clean = draft.trim();
    if (clean && clean !== value) onCommit(clean);
    else setDraft(value);
  };
  return (
    <input className="lopt-input prop-input" type="text" value={draft} aria-label={label} data-testid={testId} disabled={disabled}
           onFocus={event => event.target.select()} onChange={event => setDraft(event.target.value)} onBlur={finish}
           onKeyDown={event => {
             if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
             if (event.key === 'Escape') { event.preventDefault(); setDraft(value); event.currentTarget.blur(); }
           }}/>
  );
}

function SwatchChip({ entry, testId }) {
  if (!entry) return <span className="prop-muted" data-testid={testId}>No pattern</span>;
  return (
    <span className="prop-swatch" data-testid={testId} title={entry.label}>
      <span className="prop-chip" style={{ background: patternGradient(entry.pattern, entry) }} aria-hidden="true"/>
      <span className="prop-text">{entry.label}</span>
    </span>
  );
}

const feelName = swatch => FEELS.find(feel => feel.id === (swatch?.feel || 'still'))?.name || 'Still';

export function PropertiesPanel({
  groupings, grouping, strips, allStrips, selectedIds, layerIds, pinOf, layerOfStrip, actionsRef, update, renameStrip, transformSelection,
  wiringLocked = false, lockedIds = [], hiddenIds = [],
}) {
  const [collapsed, setCollapsed, barDouble] = useDockFold(COLLAPSED_KEY);
  // The card actions read the project as it is now. After one runs, read again now and next frame.
  const [, setTick] = useState(0);
  const refresh = () => { setTick(count => count + 1); window.requestAnimationFrame(() => setTick(count => count + 1)); };
  const actions = actionsRef?.current || {};

  const stripList = useMemo(() => [...selectedIds].map(id => (strips || []).find(strip => strip.id === id)).filter(Boolean), [selectedIds, strips]);
  const lone = layerIds.length === 0 && stripList.length === 1 ? stripList[0] : (layerIds.length === 0 && selectedIds.size === 1 ? (allStrips || []).find(strip => strip.id === [...selectedIds][0]) || null : null);
  // Selecting a layer row also selects its strips; it still reads as one layer while every selected strip is in it.
  const picked = layerIds.length === 1 ? findLayer(grouping, layerIds[0]) : null;
  const inPicked = picked ? new Set(stripIdsIn(picked)) : null;
  const layer = picked && [...selectedIds].every(id => inPicked.has(id)) ? picked : null;
  const swatchOf = look => (look?.swatchId ? swatchEntry(groupings, look.swatchId) : null);
  const total = list => list.reduce((sum, strip) => sum + (Number(strip.pixelCount) || 0), 0);

  let body = null;
  let name = '';
  if (lone) {
    name = lone.name;
    const twinCount = (allStrips || []).filter(strip => isTwin(strip) && strip.twinOf === lone.id).length;
    const owner = layerOfStrip(lone.id);
    const own = grouping?.stripLooks?.[lone.id] || null;
    const entry = swatchOf(own) || swatchOf(owner?.look);
    const length = isTwin(lone) ? { metres: '' } : (actions.lengthInfo?.(lone.id) || { metres: '' });
    const metres = Number(length.metres);
    const density = Number(actions.densityOf?.(lone.id));
    const flip = actions.flipInfo?.(lone.id) || { flipped: false, reason: '' };
    const turnable = !hiddenIds.includes(lone.id) && !lockedIds.includes(lone.id);
    const flipOff = wiringLocked || Boolean(flip.reason) || isTwin(lone);
    body = (
      <>
        <div className="prop-group" data-testid="prop-group-strip">
          <span className="prop-caption">Strip</span>
          <Field label="Name"><NameBox value={lone.name} label={`Name of ${lone.name}`} testId="prop-name" disabled={lockedIds.includes(lone.id)} onCommit={next => renameStrip(lone.id, next)}/></Field>
          <Field label="Output" testId="prop-output"><span className="prop-text">{pinOf.get(lone.id) == null ? 'Not on an output yet' : pinName(pinOf.get(lone.id))}</span></Field>
          <Field label="LEDs" testId="prop-leds"><span className="prop-text">{Number(lone.pixelCount) || 0}</span></Field>
          {metres > 0 && <Field label="Length" testId="prop-length"><span className="prop-text">{Math.round(metres * 1000)} mm</span></Field>}
          {density > 0 && <Field label="Spacing" testId="prop-spacing"><span className="prop-text">{(1000 / density).toFixed(1)} mm per LED</span></Field>}
          {twinCount > 0 && <Field label="Twins" testId="prop-twins"><span className="prop-text">{twinCount}</span></Field>}
        </div>
        <div className="prop-group" data-testid="prop-group-direction">
          <span className="prop-caption">Direction</span>
          <Field label="LED 1" testId="prop-direction">
            <span className="prop-text">{flip.flipped ? 'At the far end' : 'At the start'}</span>
            <button type="button" className="prop-btn" data-testid="prop-flip" disabled={flipOff}
                    title={flip.reason || 'Flip direction: LED 1 moves to the other end; patterns run the other way'}
                    onClick={() => { actions.flip?.(lone.id); refresh(); }}>Flip direction</button>
          </Field>
        </div>
        <div className="prop-group" data-testid="prop-group-look">
          <span className="prop-caption">Look</span>
          <Field label="Layer" testId="prop-layer"><span className="prop-text">{owner ? owner.name : 'Not in a layer'}</span></Field>
          <Field label="Swatch"><SwatchChip entry={entry} testId="prop-swatch"/></Field>
        </div>
        <div className="prop-group" data-testid="prop-group-actions">
          <span className="prop-caption">Actions</span>
          <div className="prop-actions">
            <button type="button" className="prop-btn" data-testid="prop-rotate" disabled={!turnable}
                    title="Rotate 90 degrees: the strip turns on the artwork; its LEDs and patterns play the same"
                    onClick={() => transformSelection?.([lone.id], 'rotate-right')}>Rotate 90</button>
            <button type="button" className="prop-btn" data-testid="prop-flip-horizontal" disabled={!turnable}
                    title="Flip horizontal: the strip is mirrored left to right on the artwork; its LEDs and patterns play the same"
                    onClick={() => transformSelection?.([lone.id], 'flip-horizontal')}>Flip horizontal</button>
            <button type="button" className="prop-btn" data-testid="prop-duplicate" disabled={isTwin(lone)}
                    title="Duplicate: adds a second strip with its own LEDs after this one; it plays its own pattern"
                    onClick={() => {
                      const id = actions.duplicate?.(lone.id);
                      if (id) update(current => insertStripAfter(current, lone.id, id), { history: false });
                      refresh();
                    }}>Duplicate</button>
          </div>
        </div>
      </>
    );
  } else if (layer) {
    name = layer.name;
    const ids = stripIdsIn(layer);
    const members = ids.map(id => (strips || []).find(strip => strip.id === id)).filter(Boolean);
    const entry = swatchOf(layer.look);
    const source = layer.mirrorOf ? findLayer(grouping, layer.mirrorOf) : null;
    const on = patternStateOf(grouping, layerRef(layer.id)) === 'playing';
    body = (
      <>
        <div className="prop-group" data-testid="prop-group-layer">
          <span className="prop-caption">Layer</span>
          <Field label="Name" testId="prop-layer-name"><span className="prop-text">{layer.name}</span></Field>
          <Field label="Strips" testId="prop-strip-count"><span className="prop-text">{members.length}</span></Field>
          <Field label="LEDs" testId="prop-leds"><span className="prop-text">{total(members)}</span></Field>
          <Field label="Outputs" testId="prop-outputs"><span className="prop-text">{outputsText(members.map(strip => pinOf.get(strip.id)))}</span></Field>
        </div>
        <div className="prop-group" data-testid="prop-group-look">
          <span className="prop-caption">Look</span>
          <Field label="Swatch"><SwatchChip entry={entry} testId="prop-swatch"/></Field>
          {entry && <Field label="Feel" testId="prop-feel"><span className="prop-text">{feelName(entry)}</span></Field>}
          <Field label="Mirror" testId="prop-mirror"><span className="prop-text">{source ? `Shows ${source.name}${layer.mirrorFlip ? ', reversed' : ''}` : 'Off'}</span></Field>
          <Field label="Kaleidoscope" testId="prop-kaleidoscope"><span className="prop-text">{isKaleidoscope(layer) ? `${kaleidoscopeSidesOf(layer)} sides` : 'Off'}</span></Field>
          <Field label="Pattern" testId="prop-on">
            <span className="prop-text">{layer.look ? (on ? 'On' : 'Off') : 'None of its own'}</span>
            <button type="button" className="prop-btn" data-testid="prop-toggle-on" disabled={!layer.look} aria-pressed={on}
                    title={on ? 'Hide the pattern: what is inside or around this layer plays; its pattern is kept' : 'Show the pattern: this layer plays its own pattern again'}
                    onClick={() => update(current => setPatternShown(current, grouping.id, layerRef(layer.id), !on))}>{on ? 'Turn off' : 'Turn on'}</button>
          </Field>
        </div>
      </>
    );
  } else if (selectedIds.size + layerIds.length > 0) {
    // Several: strips picked one by one, layers and strips together, or more than one layer.
    const ids = new Set(stripList.map(strip => strip.id));
    for (const layerId of layerIds) for (const id of stripIdsIn(findLayer(grouping, layerId))) ids.add(id);
    const members = [...ids].map(id => (strips || []).find(strip => strip.id === id)).filter(Boolean);
    name = `${members.length} strips`;
    body = (
      <div className="prop-group" data-testid="prop-group-many">
        <span className="prop-caption">Selection</span>
        <Field label="Strips" testId="prop-strip-count"><span className="prop-text">{members.length}</span></Field>
        <Field label="LEDs" testId="prop-leds"><span className="prop-text">{total(members)}</span></Field>
        <Field label="Outputs" testId="prop-outputs"><span className="prop-text">{outputsText(members.map(strip => pinOf.get(strip.id)))}</span></Field>
      </div>
    );
  } else {
    body = <EmptyHint className="prop-empty" testId="prop-empty">Select a strip or a layer to see its properties.</EmptyHint>;
  }

  return (
    <section className={`ptn prop${collapsed ? ' is-collapsed' : ''}`} data-testid="properties-panel" aria-label="Properties">
      <div className="pnl-bar" data-testid="properties-titlebar" title="Double-click to fold or unfold" onDoubleClick={barDouble}>
        <button type="button" className="pnl-fold" data-testid="properties-fold" aria-expanded={!collapsed} aria-controls="properties-body"
                aria-label={collapsed ? 'Open the Properties panel' : 'Fold the Properties panel away'} title={collapsed ? 'Open the Properties panel' : 'Fold the Properties panel away'}
                onClick={() => setCollapsed(!collapsed)} onDoubleClick={event => event.stopPropagation()}>{chevron}</button>
        <DockTitle title="Properties"/>
        <DockBarTools/>
      </div>
      {!collapsed && (
        <div className="ptn-body prop-body" id="properties-body">
          {body}
          <div className="ptn-foot prop-foot" role="toolbar" aria-label="Properties tools" data-testid="properties-foot">
            {name ? <span className="ptn-target" data-testid="properties-target" title={name}>{name}</span> : <span className="pnl-fill"/>}
          </div>
        </div>
      )}
    </section>
  );
}

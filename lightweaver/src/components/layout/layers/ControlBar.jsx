import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { allLayers, findLayer, stripIdsIn } from '../../../lib/groupings.js';
import { fittedViewBox, lookForStrip, resizedViewBox } from '../../../lib/canvasChrome.js';
import { REAL_PATTERN_BY_ID } from '../../../v3/v3-data.js';
import { patternGradient } from './PatternPanel.jsx';
import { pinName } from './WiringPanel.jsx';
import { Icon, NumberField } from './StripAdvanced.jsx';
import { usePaintLive } from '../canvas/paintLiveStore.js';
import { useCompsView } from '../comps/compsGridStore.js';
import { activeColumnId, columnsOf, hasColumns } from '../../../lib/compColumns.js';
import { allComps } from '../../../lib/compGrid.js';
import { useProject } from '../../../state/ProjectContext.jsx';
import { overlaysOf } from '../../../lib/overlays.js';
import { pieceShape, squaredViewBox } from '../../../lib/pieceShape.js';
import './control-bar.css';

// The Control bar: one line across the top of the canvas that always says what
// is selected and holds its everyday settings, like Illustrator's Control bar.
// It owns no state. Every field and button calls the same action the Layers
// panel and the Advanced fold call, so both places always agree.

function lookFace(look) {
  if (!look) return null;
  const pattern = REAL_PATTERN_BY_ID.get(look.patternId);
  return {
    name: pattern?.label || pattern?.name || look.name || look.patternId || 'Pattern',
    gradient: patternGradient(pattern, look),
  };
}

function LookChip({ look, onOpen }) {
  const face = lookFace(look);
  if (!face) return <span className="cb-look is-none" data-testid="control-bar-look">No pattern</span>;
  return (
    <button type="button" className="cb-look" data-testid="control-bar-look" title={`Plays ${face.name}. Click to edit the swatch.`}
            onClick={onOpen} disabled={!onOpen}>
      <span className="cb-look-face" style={{ background: face.gradient }} aria-hidden="true"/>
      <span className="cb-look-name">{face.name}</span>
    </button>
  );
}

const Sep = () => <span className="cb-sep" aria-hidden="true"/>;

function Field({ label, children, title }) {
  return <span className="cb-field" title={title}><span className="cb-label">{label}</span>{children}</span>;
}

export function ControlBar({
  slot, strip, selectionCount = 0, selectedIds, layerId = null, grouping, resolved, stripById,
  outputNumberOf, pinOf, actionsRef, wiringLocked = false, onOptions, onLayerOptions, onEditSwatch, artboard,
  viewBox, pxPerMm, setViewBox, allStrips,
}) {
  // The actions read the project as it is now; read again after one runs.
  const [, setTick] = useState(0);
  const [message, setMessage] = useState('');
  const paint = usePaintLive();
  const compsView = useCompsView();
  const { layoutGroupings } = useProject();
  useEffect(() => setMessage(''), [strip?.id, layerId]);
  // Paint live's options take the bar over (canvas/PaintLiveBar.jsx draws them).
  if (!slot || paint.active) return null;
  const actions = actionsRef?.current || {};
  const run = result => {
    setMessage(typeof result === 'string' ? result : '');
    setTick(count => count + 1);
    window.requestAnimationFrame(() => setTick(count => count + 1));
  };

  let kind = 'none';
  let body = null;
  const layer = !strip && layerId ? findLayer(resolved || grouping, layerId) : null;

  if (strip && !strip.twinOf) {
    kind = 'strip';
    const count = Math.max(0, Math.trunc(Number(strip.pixelCount) || 0));
    const length = actions.lengthInfo?.(strip.id) || { metres: '', reason: '' };
    const lengthOff = wiringLocked || Boolean(length.reason);
    const density = actions.densityOf?.(strip.id);
    const pin = pinOf?.get?.(strip.id);
    const output = pin != null ? (outputNumberOf?.get?.(pin) ?? pin) : null;
    const flipPathReason = actions.flipPathInfo?.(strip.id) || '';
    const look = lookForStrip(resolved, strip.id);
    body = <>
      <span className="cb-kind" aria-hidden="true">Strip</span>
      <span className="cb-name" data-testid="control-bar-name" title={strip.name}>{strip.name}</span>
      <Sep/>
      <Field label="Output" title={pin != null ? pinName(pin) : 'Not on an output yet'}>
        <span className="cb-value" data-testid="control-bar-output">{output ?? '–'}</span>
      </Field>
      <Field label="LEDs">
        <NumberField value={count} testId="control-bar-leds" label={`${strip.name} LED count`} disabled={wiringLocked}
                     onCommit={next => { if (Number.isSafeInteger(next) && next >= 1) run(actions.setCount?.(strip.id, next)); }}/>
      </Field>
      <Field label="Length" title={length.reason || 'Length in meters'}>
        <NumberField value={length.metres} shown={Number.isFinite(Number(length.metres)) && length.metres !== '' ? Number(length.metres).toFixed(2) : ''}
                     step="0.01" min="0.01" testId="control-bar-length" label="Length in meters" disabled={lengthOff}
                     onCommit={metres => run(actions.setLength?.(strip.id, metres))}/>
        <span className="cb-unit">m</span>
      </Field>
      {density ? <span className="cb-value cb-quiet" title="LEDs per meter">{density}/m</span> : null}
      <Sep/>
      <LookChip look={look} onOpen={look?.swatchId && onEditSwatch ? () => onEditSwatch(look.swatchId) : null}/>
      <span className="cb-grow"/>
      <span className="cb-tools">
        <button type="button" className="cb-icon" data-testid="control-bar-first-light" disabled={wiringLocked}
                aria-label="Set first light: then click the LED that should be number 1" title="Set first light"
                onClick={() => run(actions.startFirstLightPick?.(strip.id))}>{Icon.first}</button>
        <button type="button" className="cb-icon" data-testid="control-bar-flip-path" disabled={Boolean(flipPathReason)}
                aria-label={flipPathReason || 'Flip path'} title={flipPathReason || 'Flip path'}
                onClick={() => run(actions.flipPath?.(strip.id))}>{Icon.flipPath}</button>
        <button type="button" className="cb-text" data-testid="control-bar-options" onClick={() => onOptions?.(strip.id)}>Options…</button>
      </span>
    </>;
  } else if (strip?.twinOf) {
    kind = 'twin';
    const info = actions.twinInfo?.(strip.id) || { sourceName: strip.twinOf, leds: Number(strip.pixelCount) || 0 };
    body = <>
      <span className="cb-kind" aria-hidden="true">Twin</span>
      <span className="cb-name" data-testid="control-bar-name">{strip.name}</span>
      <Sep/>
      <span className="cb-quiet">Lights exactly like {info.sourceName}. Adds no LEDs.</span>
      <span className="cb-grow"/>
      <button type="button" className="cb-text" onClick={() => onOptions?.(strip.id)}>Options…</button>
    </>;
  } else if (layer) {
    kind = 'layer';
    const ids = stripIdsIn ? stripIdsIn(layer) : [];
    const leds = ids.reduce((sum, id) => sum + (Number(stripById?.get(id)?.pixelCount) || 0), 0);
    body = <>
      <span className="cb-kind" aria-hidden="true">Layer</span>
      <span className="cb-name" data-testid="control-bar-name" title={layer.name}>{layer.name}</span>
      <Sep/>
      <Field label="Strips"><span className="cb-value">{ids.length}</span></Field>
      <Field label="LEDs"><span className="cb-value" data-testid="control-bar-layer-leds">{leds.toLocaleString()}</span></Field>
      <Sep/>
      <LookChip look={layer.look} onOpen={layer.look?.swatchId && onEditSwatch ? () => onEditSwatch(layer.look.swatchId) : null}/>
      <span className="cb-grow"/>
      <button type="button" className="cb-text" data-testid="control-bar-layer-options" onClick={() => onLayerOptions?.(layer.id)}>Layer options…</button>
    </>;
  } else if (selectionCount > 1) {
    kind = 'many';
    const leds = [...(selectedIds || [])].reduce((sum, id) => sum + (Number(stripById?.get(id)?.pixelCount) || 0), 0);
    body = <>
      <span className="cb-kind" aria-hidden="true">Mixed</span>
      <span className="cb-name" data-testid="control-bar-name">{selectionCount} strips</span>
      <Sep/>
      <Field label="LEDs"><span className="cb-value">{leds.toLocaleString()}</span></Field>
    </>;
  } else if (compsView === 'all' && grouping) {
    kind = 'all';
    body = <>
      <span className="cb-name" data-testid="control-bar-name">All comps</span>
      <span className="cb-value cb-quiet" data-testid="control-bar-comp-count">{allComps(layoutGroupings).length || columnsOf(grouping).length}</span>
    </>;
  } else {
    const layers = allLayers(grouping?.layers || []).length;
    const columns = columnsOf(grouping);
    const comp = hasColumns(grouping) ? columns.find(column => column.id === activeColumnId(grouping)) : null;
    body = <>
      {comp
        ? <><span className="cb-label">Comp</span><span className="cb-name" data-testid="control-bar-name" title={comp.name}>{comp.name}</span></>
        : <span className="cb-name cb-none" data-testid="control-bar-name">No selection</span>}
      <Sep/>
      {(() => {
        // The piece: its size in millimetres at its real size. Round when its lights sit in a circle.
        const box = String(viewBox || '').trim().split(/[\s,]+/).map(Number);
        const mm = Number(pxPerMm);
        if (!setViewBox || box.length !== 4 || !(mm > 0)) {
          return artboard ? <Field label="Piece"><span className="cb-value" data-testid="control-bar-artboard">{artboard}</span></Field> : null;
        }
        const w = Math.round(box[2] / mm); const h = Math.round(box[3] / mm);
        const round = pieceShape(allStrips, viewBox) === 'round';
        const resize = (nw, nh) => { const next = resizedViewBox(viewBox, mm, nw, nh); if (next) setViewBox(next); };
        const fit = fittedViewBox(allStrips, mm);
        const fitted = fit ? (round ? squaredViewBox(fit) : fit) : null;
        return <>
          <Field label="Piece" title="The size of the piece, in millimetres">
            <span className="cb-artboard" data-testid="control-bar-artboard" data-shape={round ? 'round' : 'rect'}>
              {round ? <>
                <span className="cb-unit">{'\u00D8'}</span>
                <NumberField value={w} min="10" testId="control-bar-artboard-w" label="Piece diameter in millimetres" onCommit={next => resize(next, next)}/>
              </> : <>
                <NumberField value={w} min="10" testId="control-bar-artboard-w" label="Piece width in millimetres" onCommit={next => resize(next, h)}/>
                <span className="cb-unit">×</span>
                <NumberField value={h} min="10" testId="control-bar-artboard-h" label="Piece height in millimetres" onCommit={next => resize(w, next)}/>
              </>}
              <span className="cb-unit">mm</span>
            </span>
          </Field>
          <button type="button" className="cb-text" data-testid="control-bar-artboard-fit" disabled={!fitted}
                  title="Fit the piece around the artwork and every LED, with 20 mm to spare" onClick={() => fitted && setViewBox(fitted)}>From artwork</button>
        </>;
      })()}
      <Field label="Layers"><span className="cb-value">{layers}</span></Field>
      {hasColumns(grouping) && <Field label="Overlays"><span className="cb-value" data-testid="control-bar-overlays">{overlaysOf(grouping).length}</span></Field>}
    </>;
  }

  return createPortal(
    <div className="lw-control-bar" data-testid="control-bar" data-kind={kind} role="toolbar" aria-label="Selection">
      {body}
      {message && <span className="cb-message" role="status">{message}</span>}
    </div>,
    slot,
  );
}

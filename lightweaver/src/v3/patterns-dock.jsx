/* The right dock of Patterns, in Layout's dock style: flat panels with a 26 px
   header. It tunes the pattern in the selected cell of the open comp, and writes
   the same swatch record Layout's Swatches panel writes (updateSwatch), so the
   two pages cannot disagree. Presentation only: no new model. */
import React from 'react';
import { LookSlider } from '../components/layout/layers/PatternPanel.jsx';
import { FeelRow } from '../components/layout/layers/FeelRow.jsx';
import { SoundRow } from '../components/layout/layers/SoundRow.jsx';
import { swatchOf, updateSwatch } from '../lib/groupings.js';
import { REAL_PATTERN_BY_ID } from './v3-data.js';
import {
  LOOK_SPEED_SLIDER_MAX, LOOK_SPEED_SLIDER_MIN, lookSpeedToSliderValue, sliderValueToLookSpeed,
} from '../lib/controlScale.js';
import { tintPaletteForLook } from '../lib/previewColorModifiers.js';
import './patterns-page.css';

// A breathe feel that is anything but "still" counts as on; the switch writes the plain pair.
const FEEL_ON = 'breathe';
const FEEL_OFF = 'still';

function Panel({ title, testId, children }) {
  return (
    <section className="pd-panel" data-testid={testId} aria-label={title}>
      <div className="pnl-bar pd-bar"><span className="pnl-title">{title}</span></div>
      <div className="pd-body">{children}</div>
    </section>
  );
}

export function PatternsDock({ groupings, swatchId, update }) {
  const swatch = swatchId ? swatchOf(groupings, swatchId) : null;
  if (!swatch) {
    return (
      <div className="pd" data-testid="comp-tune-pane">
        <Panel title="Motion" testId="patterns-motion"><p className="pd-empty">Pick a cell in the comp, then a pattern.</p></Panel>
      </div>
    );
  }
  const pattern = REAL_PATTERN_BY_ID.get(swatch.patternId);
  const look = { speed: swatch.speed, brightness: swatch.brightness, hueShift: swatch.hueShift };
  const stops = pattern?.pal?.length ? tintPaletteForLook(pattern.pal, look) : [];
  const edit = patch => update(current => updateSwatch(current, swatch.id, patch));
  const breathing = (swatch.feel || FEEL_OFF) !== FEEL_OFF;
  const gradient = stops.length > 1 ? `linear-gradient(90deg, ${stops.join(', ')})` : stops[0];
  const name = swatch.name || pattern?.label || swatch.patternId;
  return (
    <div className="pd" data-testid="comp-tune-pane">
      <Panel title="Motion" testId="patterns-motion">
        <div className="pd-name" data-testid="comp-tuning-scope"><i className="pd-chip" style={gradient ? { background: gradient } : undefined} aria-hidden="true"/><span>{name}</span></div>
        <LookSlider prefix="pd" label="Speed" value={lookSpeedToSliderValue(swatch.speed)} min={LOOK_SPEED_SLIDER_MIN} max={LOOK_SPEED_SLIDER_MAX} step={1}
                    shown={swatch.speed.toFixed(2)} onChange={position => edit({ speed: sliderValueToLookSpeed(position) })}/>
        <LookSlider prefix="pd" label="Hue" value={swatch.hueShift} min={-128} max={128} step={1} shown={String(swatch.hueShift)}
                    onChange={hueShift => edit({ hueShift })}/>
        <LookSlider prefix="pd" label="Brightness" value={swatch.brightness} min={0.05} max={1} step={0.01} shown={String(Math.round(swatch.brightness * 100))}
                    onChange={brightness => edit({ brightness })}/>
        <FeelRow swatch={swatch} update={update} bare/>
      </Panel>
      <Panel title="Colour" testId="patterns-colour">
        <div className="pd-colour">
          <span className="pd-stops" data-testid="patterns-stops">{stops.map((colour, index) => <i key={index} style={{ background: colour }}/>)}</span>
          <button type="button" role="switch" aria-checked={breathing} className={`pd-switch${breathing ? ' on' : ''}`} data-testid="patterns-breathe"
                  title="Breathe" aria-label="Breathe" onClick={() => edit({ feel: breathing ? FEEL_OFF : FEEL_ON })}>
            <span>Breathe</span><i aria-hidden="true"/>
          </button>
        </div>
      </Panel>
      <Panel title="Sound" testId="patterns-sound">
        <SoundRow swatch={swatch} update={update} bare tools/>
      </Panel>
    </div>
  );
}

// The page bar's target: the open comp, then the layer a click fills.
export function PatternsTarget({ compName, layerName, layerColour, spine = [] }) {
  return (
    <span className="pl-target" data-testid="patterns-target" aria-label={`Filling ${layerName || 'a layer'} in ${compName}`}>
      <span className="pl-target-comp" title={compName}>
        <span className="pl-target-spine" aria-hidden="true">{spine.map((colour, index) => <i key={index} style={colour ? { background: colour } : undefined}/>)}</span>
        <span className="pl-target-name">{compName}</span>
      </span>
      {layerName && <>
        <span className="pl-target-sep" aria-hidden="true">{'\u203a'}</span>
        <span className="pl-target-layer" title={layerName}><i style={layerColour ? { background: layerColour } : undefined} aria-hidden="true"/>{layerName}</span>
      </>}
    </span>
  );
}

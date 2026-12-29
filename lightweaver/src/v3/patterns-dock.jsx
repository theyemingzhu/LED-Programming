/* The right dock of Patterns: the Adjust panel, the same rows as Layout's
   (AdjustRows.jsx) on the same record, so the two pages cannot disagree. */
import React from 'react';
import { AdjustRows } from '../components/layout/layers/AdjustRows.jsx';
import './patterns-page.css';

export function PatternsDock(props) {
  return (
    <div className="pd" data-testid="comp-tune-pane">
      <section className="pd-panel" data-testid="patterns-adjust" aria-label="Adjust">
        <div className="pnl-bar pd-bar"><span className="pnl-title">Adjust</span></div>
        <AdjustRows {...props} nameTestId="comp-tuning-scope"/>
      </section>
    </div>
  );
}

// The page bar's target: the open comp, then what a click fills.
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

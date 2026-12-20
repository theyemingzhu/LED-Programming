import '../layers/layers-panel.css';
import './wire-mark.css';

// Where a layer is wired, for the comps sheet and the Timeline's layer rows: a thin
// line down the gutter's left edge in the output's colour (rows on one output join
// into one line, like a bus), a tree elbow for a layer inside a group, and the same
// boxed output chip the Layers panel shows (the output number, or "mix").
export function WireLine({ chip, join }) {
  return (
    <i className={`wire-line${join?.up ? ' is-up' : ''}${join?.down ? ' is-down' : ''}`} aria-hidden="true"
       style={chip?.colour ? { '--wire': chip.colour } : undefined}/>
  );
}

export function WireIndent({ depth = 0 }) {
  if (!depth) return null;
  return <i className="wire-indent" aria-hidden="true" style={{ '--depth': depth }}><b className="wire-elbow"/></i>;
}

export function WireChip({ chip }) {
  if (!chip || (chip.number === '' || chip.number === undefined)) return <span className="lyr-tab is-empty wire-chip" aria-hidden="true"/>;
  if (chip.mix) return <span className="lyr-tab is-mix wire-chip" title="Strips on several outputs" aria-hidden="true">mix</span>;
  return <span className="lyr-tab wire-chip" style={{ '--tab': chip.colour }} title={`Output ${chip.number}`} aria-hidden="true">{chip.number}</span>;
}

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useProject } from '../../../state/ProjectContext.jsx';
import { buildPowerPlan, formatAmps } from '../../../lib/powerPlan.js';
import { formatSupplyRange } from '../../../lib/powerRecommendation.js';
import { useWindowKeys } from '../film/useWindowKeys.js';
import { useWirePrefs } from '../wire/wireToolsStore.js';
import { PiecePlan, planFrame } from './PiecePlan.jsx';
import './repair.css';

// Marks sit beside their light, outward from the middle, and step apart when two
// feeds share a spot. Each is tied to its light by a short line.
function placeMarks(feeds, frame) {
  const middle = { x: frame.x + frame.w / 2, y: frame.y + frame.h / 2 };
  const r = frame.size * 0.021;
  const placed = [];
  for (const feed of feeds) {
    if (!feed.point) continue;
    const base = Math.atan2(feed.point.y - middle.y, feed.point.x - middle.x);
    let best = null;
    for (const reach of [2.4, 4, 5.6]) {
      for (const turn of [0, 0.6, -0.6, 1.2, -1.2, 1.9, -1.9, 2.6, -2.6, Math.PI]) {
        const spot = { x: feed.point.x + Math.cos(base + turn) * r * reach, y: feed.point.y + Math.sin(base + turn) * r * reach };
        const inside = spot.x - r > frame.x && spot.x + r < frame.x + frame.w && spot.y - r > frame.y && spot.y + r < frame.y + frame.h;
        if (inside && placed.every(other => Math.hypot(other.x - spot.x, other.y - spot.y) > r * 2.3)) { best = spot; break; }
      }
      if (best) break;
    }
    placed.push({ feed, r, ...(best || feed.point) });
  }
  return placed;
}

const list = numbers => (numbers.length < 2 ? numbers.join('') : `${numbers.slice(0, -1).join(', ')} and ${numbers.at(-1)}`);

// Power sheet (File, Power sheet): one page that shows where to feed power into
// this piece. Read only. Its numbers are advice, and it prints what it assumed.
export default function PowerSheet({ state, onClose }) {
  const { projectName, compiledWiring, standaloneController } = useProject();
  const { strips, layers, viewBox, stripDensity, starterLayoutActive } = state;
  const [behind, setBehind] = useState(useWirePrefs().fromBehind);
  const plan = useMemo(() => (starterLayoutActive ? null : buildPowerPlan({ strips, compiledWiring, controller: standaloneController, densityOf: stripDensity })),
    [strips, compiledWiring, standaloneController, stripDensity, starterLayoutActive]);
  const frame = useMemo(() => plan && planFrame(viewBox, plan.chains.flatMap(chain => chain.parts.flatMap(part => part.points.filter(point => !point.inactive))), 0.1), [plan, viewBox]);
  const marks = useMemo(() => (plan ? placeMarks(plan.feeds, frame) : []), [plan, frame]);
  const rootRef = useRef(null);
  const close = useWindowKeys(rootRef, onClose);
  // Printing shows this sheet and nothing else, but only while it is open.
  useLayoutEffect(() => {
    document.documentElement.dataset.powerSheetOpen = '';
    return () => { delete document.documentElement.dataset.powerSheetOpen; };
  }, []);

  const main = plan?.feeds.filter(feed => feed.needed) || [];
  const extra = plan?.feeds.filter(feed => !feed.needed) || [];
  const name = /^untitled( project)?$/i.test(projectName || '') ? '' : projectName;

  return createPortal(
    <div ref={rootRef} className="pws" role="dialog" aria-modal="true" aria-labelledby="pws-title" tabIndex={-1} data-testid="power-sheet">
      <header className="rpr-head">
        <h2 id="pws-title">Power sheet</h2>
        {plan && <>
          <button type="button" className="btn" aria-pressed={behind} data-testid="power-behind" onClick={() => setBehind(on => !on)}>From behind</button>
          <button type="button" className="btn primary" data-testid="power-print" onClick={() => window.print()}>Print or save as PDF</button>
        </>}
        <button type="button" className="btn" data-testid="power-close" onClick={close}>Close</button>
      </header>
      <div className="pws-desk">
        {!plan ? <p className="rpr-empty" data-testid="power-empty">There are no wired lights yet. Draw the strips in Layout and give them an output first.</p> : (
          <article className="pws-page" data-testid="power-page">
            <header>
              <h1>{name || 'Where the power goes in'}</h1>
              <p>{plan.total.toLocaleString('en')} lights. Suggested {plan.volts} volt supply: {formatSupplyRange(plan.range).replace(/ supply$/, '')}.</p>
            </header>
            <figure>
              <PiecePlan frame={frame} layers={layers} behind={behind} label={`The piece seen from ${behind ? 'behind' : 'the front'}, with ${plan.feeds.length} power points marked`}>
                {turn => <>
                  {plan.chains.flatMap(chain => chain.parts.map(part => (
                    <polyline key={`${chain.id}-${part.stripId}`} className={`pws-strip${chain.twinOf ? ' is-twin' : ''}`} vectorEffect="non-scaling-stroke"
                              points={part.points.filter(point => !point.inactive).map(turn).map(({ x, y }) => `${x},${y}`).join(' ')}/>
                  )))}
                  {marks.map(({ feed, r, ...spot }) => {
                    const from = turn(feed.point);
                    const to = turn(spot);
                    return (
                      <g key={feed.number} className={`pws-mark${feed.needed ? '' : ' is-extra'}`} data-testid="power-mark" data-extra={feed.needed ? undefined : ''}>
                        <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} vectorEffect="non-scaling-stroke"/>
                        <circle className="pws-dot" cx={from.x} cy={from.y} r={r * 0.3}/>
                        <circle cx={to.x} cy={to.y} r={r} vectorEffect="non-scaling-stroke"/>
                        <text x={to.x} y={to.y} fontSize={r * 1.15} textAnchor="middle" dominantBaseline="central">{feed.number}</text>
                      </g>
                    );
                  })}
                </>}
              </PiecePlan>
              <figcaption>Seen from {behind ? 'behind' : 'the front'}.</figcaption>
            </figure>
            <p className="pws-do" data-testid="power-do">
              <strong>Bring plus and minus to {main.length === 1 ? 'point 1' : `points ${list(main.map(feed => feed.number))}`}.</strong>
              {extra.length > 0 && ` Add ${extra.length === 1 ? 'point' : 'points'} ${list(extra.map(feed => feed.number))} (open circles) if the piece will often be all white.`}
            </p>
            <table>
              <thead><tr><th scope="col">Point</th><th scope="col">Where</th><th scope="col">Output</th><th scope="col">Carries up to</th><th scope="col">Wire</th><th scope="col">Fuse</th></tr></thead>
              <tbody>
                {plan.feeds.map(feed => (
                  <tr key={feed.number} data-testid="power-row">
                    <td><span className={`pws-key${feed.needed ? '' : ' is-extra'}`}>{feed.number}</span></td>
                    <td>{feed.words}</td><td>{feed.output}</td><td>{formatAmps(feed.amps)}</td><td>{feed.wire} mm²</td><td>{feed.fuse} A</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="pws-notes">
              <section>
                <h2>While you wire</h2>
                <ul>
                  <li>Unplug the piece first.</li>
                  <li>Every plus and minus wire goes back to the supply. Join all the minus wires, the card&apos;s too.</li>
                  <li>With two supplies, join their minus but never their plus.</li>
                  <li>Put the fuse at the supply end of each plus wire.</li>
                </ul>
              </section>
              <section>
                <h2>What this is based on</h2>
                <ul data-testid="power-assumptions">{plan.assumptions.map(text => <li key={text}>{text}</li>)}</ul>
                <p>These are suggestions, worked out and not measured. Studio does not limit or dim the lights for power.</p>
              </section>
            </div>
          </article>
        )}
      </div>
    </div>, document.body);
}

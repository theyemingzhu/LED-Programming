import { useSyncExternalStore } from 'react';
import { getCardLinkState, isCardLinkConnected, subscribeCardLink } from '../../../lib/cardLink.js';
import { MAX_FLOW_REPEATS, MIN_FLOW_REPEATS } from '../../../lib/groupings.js';
import { setFlowOnLayers } from '../../../lib/adjust.js';
import { overlayHistoryStep } from './overlayStore.js';
import { ChoiceTray, RowName, useChoiceTray } from './ChoiceCards.jsx';
import './flow-row.css';

// How light travels through the selected layer, in one row of the Pattern
// panel. Along the wire is the way a layer always played (stores nothing);
// Straight, From the centre and Around send the pattern through the artwork in
// space, so it crosses every strip whatever pin or wire order it has.

// The four one-click directions of Straight: left to right, bottom to top,
// right to left, top to bottom.
export const STRAIGHT_ANGLES = [0, 270, 180, 90];
export const STRAIGHT_NAMES = { 0: 'left to right', 270: 'bottom to top', 180: 'right to left', 90: 'top to bottom' };
const nearestAngle = angle => STRAIGHT_ANGLES.reduce((best, item) => {
  const gap = value => Math.abs(((value - angle + 540) % 360) - 180);
  return gap(item) < gap(best) ? item : best;
}, STRAIGHT_ANGLES[0]);
export const nextStraightAngle = angle => STRAIGHT_ANGLES[(STRAIGHT_ANGLES.indexOf(nearestAngle(angle)) + 1) % STRAIGHT_ANGLES.length];

export const FLOW_CHOICES = [
  { kind: null, name: 'Along the wire', note: 'The pattern runs through the strips in the order listed.' },
  { kind: 'straight', name: 'Straight', note: 'Light sweeps across the artwork in one direction.' },
  { kind: 'centre', name: 'From the centre', note: 'Light moves outward in rings from a point.' },
  { kind: 'around', name: 'Around', note: 'Light circles a point.' },
  { kind: 'path', name: 'Drawn path', note: 'Light follows a line you draw on the artwork.' },
];

const svg = path => <svg viewBox="0 0 16 16" aria-hidden="true">{path}</svg>;
const FlowIcon = {
  wire: svg(<path d="M2 11.500c2.500 0 2.500-7 5-7s2.500 7 5 7M12 11.500h2"/>),
  straight: angle => svg(<g transform={`rotate(${angle} 8 8)`}><path d="M2.500 8h10M9.500 5l3 3-3 3"/></g>),
  centre: svg(<><circle cx="8" cy="8" r="1.200"/><circle cx="8" cy="8" r="3.600"/><circle cx="8" cy="8" r="6.200"/></>),
  around: svg(<path d="M8 2.200a5.800 5.800 0 1 1-5.800 5.800M8 2.200 6 4.200M8 2.200l-2 2"/>),
  path: svg(<path d="M2.500 12.500c1.500-4.500 4-1.500 5.500-5s2.500-3 4.500-3.500M10.500 2.800l2 1.200-1.200 2"/>),
  redraw: svg(<path d="M3 13l.600-2.600L10.400 3.600a1.300 1.300 0 0 1 1.900 0l.100.100a1.300 1.300 0 0 1 0 1.900L5.600 12.400zM9.400 4.600l2 2"/>),
  reverse: svg(<path d="M2.500 5.500h10m-2.500-2.500 2.500 2.500-2.500 2.500M13.500 10.500h-10m2.500-2.500-2.500 2.500 2.500 2.500"/>),
};

export const FLOW_RECORDING_NOTE = 'This card plays Flow as a 20 second recording. Update the card to play it live.';
export const RECIPE_RECORDING_NOTE = 'This card plays built patterns as a 20 second recording. Update the card to play them live.';

// True when a card is connected, has reported what it can do, and does not
// report `capability` (layerFlow, layerRecipes). Quiet otherwise: no card, or
// no readiness yet, says nothing.
export function useCardLacks(capability) {
  const cardLink = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  return isCardLinkConnected(cardLink) && Boolean(cardLink?.readiness) && !(Number(cardLink.readiness.capabilities?.[capability]) >= 1);
}

// `layerIds`: every selected layer takes the choice; the row shows the first one's.
export function FlowRow({ layer, groupingId, update, layerIds = [layer.id] }) {
  const lacksFlow = useCardLacks('layerFlow');
  const [open, toggle, trayId, close] = useChoiceTray();
  const flow = layer.flow || null;
  const write = next => update(
    current => setFlowOnLayers(current, groupingId, layerIds, next),
    { history: overlayHistoryStep(`flow:${layer.id}`) },
  );
  // Switching kind keeps what still applies: repeats, reverse, and a chosen centre.
  const carry = { ...(flow?.repeats ? { repeats: flow.repeats } : {}), ...(flow?.reverse ? { reverse: true } : {}) };
  const choose = kind => {
    if (kind == null) { write(null); return; }
    if (kind === 'straight') {
      write({ kind, angle: flow?.kind === 'straight' ? nextStraightAngle(flow.angle || 0) : 0, ...carry });
      return;
    }
    if (flow?.kind === kind) return;
    if (kind === 'path') { write({ kind, ...carry }); return; }
    write({ kind, ...(flow?.centre && flow.kind !== 'straight' ? { centre: flow.centre } : {}), ...carry });
  };
  const drawing = flow?.kind === 'path' && !(Array.isArray(flow.path) && flow.path.length >= 2);
  const angle = flow?.kind === 'straight' ? flow.angle || 0 : 0;
  const repeats = flow?.repeats || 1;
  // The chosen way in words at the end of the row, so the icons never have to be guessed.
  const nowName = flow?.kind === 'straight'
    ? `Straight, ${STRAIGHT_NAMES[nearestAngle(angle)] || `${Math.round(angle)} degrees`}`
    : (FLOW_CHOICES.find(choice => choice.kind === (flow?.kind || null))?.name || FLOW_CHOICES[0].name);
  const setRepeats = value => {
    const next = Math.min(MAX_FLOW_REPEATS, Math.max(MIN_FLOW_REPEATS, Math.round(Number(value)) || 1));
    if (flow && next !== repeats) write({ ...flow, repeats: next });
  };
  return (
    <div className="ptn-flow" data-testid="flow-row" role="group" aria-label="Flow">
      <div className="ptn-flow-row">
        <RowName name="Flow" kind="flow" open={open} onToggle={toggle} trayId={trayId}/>
        <div className="ptn-flow-choices" role="group" aria-label="How light travels through this layer">
          {FLOW_CHOICES.map(choice => {
            const on = (flow?.kind || null) === choice.kind;
            const straight = choice.kind === 'straight';
            const hint = straight && on
              ? `Straight, ${STRAIGHT_NAMES[nearestAngle(angle)] || `${Math.round(angle)} degrees`}. Click for the next direction, or drag the arrow on the artwork.`
              : `${choice.name}. ${choice.note}`;
            return (
              <button key={choice.name} type="button" className="ptn-flow-choice" aria-pressed={on}
                      data-testid={`flow-${choice.kind || 'wire'}`} data-angle={straight && on ? String(angle) : undefined}
                      title={hint} aria-label={straight && on ? `Straight, ${STRAIGHT_NAMES[nearestAngle(angle)] || 'at an angle'}` : choice.name}
                      onClick={() => choose(choice.kind)}>
                {choice.kind == null ? FlowIcon.wire : straight ? FlowIcon.straight(on ? angle : 0) : FlowIcon[choice.kind]}
              </button>
            );
          })}
        </div>
        <span className="ptn-flow-now" data-testid="flow-now">{nowName}</span>
      </div>
      {open && (
        <ChoiceTray id={trayId} kind="flow" onClose={close} question="Which way does the light travel?"
                    hint={flow?.kind === 'straight' ? 'Press Straight again to turn it, or drag the arrow on the artwork.' : null}
                    items={FLOW_CHOICES.map(choice => ({
                      id: choice.kind || 'wire', name: choice.name, note: choice.note,
                      icon: choice.kind == null ? FlowIcon.wire : choice.kind === 'straight' ? FlowIcon.straight(flow?.kind === 'straight' ? angle : 0) : FlowIcon[choice.kind],
                    }))}
                    current={flow?.kind || 'wire'} angle={angle}
                    onChoose={id => choose(id === 'wire' ? null : id)}/>
      )}
      {flow && (
        <div className="ptn-flow-fields" data-testid="flow-fields">
          <label className="ptn-flow-repeats" title="How many times the pattern repeats along the flow">
            <span>Repeats</span>
            <input type="number" min={MIN_FLOW_REPEATS} max={MAX_FLOW_REPEATS} step={1} value={repeats} data-testid="flow-repeats"
                   aria-label="Repeats" onChange={event => setRepeats(event.target.value)}/>
          </label>
          <button type="button" className="ptn-flow-word" aria-pressed={flow.reverse === true} data-testid="flow-reverse"
                  title="Run the flow the other way" aria-label="Reverse the flow"
                  onClick={() => write({ ...flow, ...(flow.reverse ? { reverse: undefined } : { reverse: true }) })}>
            {FlowIcon.reverse}<span>Reverse</span>
          </button>
          {flow.kind === 'path' && !drawing && (
            <button type="button" className="ptn-flow-word" data-testid="flow-redraw"
                    title="Draw the path again on the artwork" aria-label="Draw the path again"
                    onClick={() => { const { path: _drop, ...rest } = flow; write(rest); }}>
              {FlowIcon.redraw}<span>Redraw</span>
            </button>
          )}
        </div>
      )}
      {drawing && <p className="ptn-flow-note" data-testid="flow-draw-note">Draw a line across the artwork. Light travels along it from where you start.</p>}
      {lacksFlow && flow && <p className="ptn-card-note" role="status" data-testid="flow-card-update">{FLOW_RECORDING_NOTE}</p>}
    </div>
  );
}

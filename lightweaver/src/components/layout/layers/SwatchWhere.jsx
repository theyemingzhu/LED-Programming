import { swatchWhere, swatchWhereList } from '../../../lib/swatchWhere.js';
import { layerRef, stripRef } from '../../../lib/groupings.js';
import './flow-row.css';

// Where a swatch is used, as names that can be pressed, and the question that
// comes before a delete. Both live in the options window itself: nothing opens
// a browser dialog. A press on a layer or strip name sends `lw:reveal` (the
// Layers panel opens the comp and selects the row); a press on a Moment sends
// `lw:timeline-reveal` (the Timeline opens and selects it).

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const send = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail }));

export function revealSwatchUse(entry) {
  if (entry.kind === 'moment') send('lw:timeline-reveal', { momentId: entry.item.momentId, groupingId: entry.item.groupingId || undefined });
  else send('lw:reveal', { groupingId: entry.item.groupingId, ref: entry.kind === 'layer' ? layerRef(entry.item.layerId) : stripRef(entry.item.stripId) });
}

export function SwatchWhereLine({ groupings, playlist = null, swatchId, stripNames = null, empty = 'Not used yet.', tail = '' }) {
  const where = swatchWhere(groupings, playlist, swatchId, { stripNames });
  if (where.total === 0) return <p className="lopt-help lopt-help-first" data-testid="swatch-usage">{empty}</p>;
  const { shown, more } = swatchWhereList(where, 4);
  return (
    <p className="lopt-help lopt-help-first swopt-where" data-testid="swatch-usage">
      <span>Used by</span>
      {shown.map((entry, at) => (
        <span key={entry.key}>
          <button type="button" className="swopt-where-name" data-testid="swatch-where-name" data-kind={entry.kind}
                  title={entry.kind === 'moment' ? 'Show this Moment in the Timeline' : 'Show this in the Layers panel'}
                  onClick={() => revealSwatchUse(entry)}>{entry.name}</button>
          {at < shown.length - 1 ? ',' : more === 0 ? '.' : ''}
        </span>
      ))}
      {more > 0 && <span data-testid="swatch-where-more">{`and ${more} more.`}</span>}
      {tail && <span>{tail}</span>}
    </p>
  );
}

// The delete question. With nothing using the swatch the button deletes at once
// (no question); otherwise `deleteWhere` says what is using it and the panel
// shows this question, which names what will change, Moments included.
export const deleteWhere = (groupings, playlist, swatchId, stripNames = null) => swatchWhere(groupings, playlist, swatchId, { stripNames });

export function DeleteQuestion({ name, where, outcome, onConfirm, onCancel }) {
  const parts = [];
  if (where.layers.length) parts.push(plural(where.layers.length, 'layer'));
  if (where.strips.length) parts.push(plural(where.strips.length, 'strip'));
  if (where.moments.length) parts.push(plural(where.moments.length, 'Moment'));
  const total = where.layers.length + where.strips.length + where.moments.length;
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0] || 'Nothing';
  return (
    <div className="swopt-ask" role="alertdialog" aria-label={`Delete ${name}?`} data-testid="swatch-delete-question">
      <p>{`Delete "${name}"? ${list} ${total === 1 ? 'uses' : 'use'} it. ${total === 1 ? 'It' : 'They'} will ${outcome}.`}</p>
      <button type="button" className="btn primary" data-testid="swatch-delete-confirm" onClick={onConfirm}>Delete</button>
      <button type="button" className="btn" data-testid="swatch-delete-cancel" autoFocus onClick={onCancel}>Keep it</button>
    </div>
  );
}

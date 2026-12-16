import './moment-arrangement.css';
import { entryArrangementId } from '../../../lib/playlistArrangements.js';
import { useTimelineStore } from './useTimelineStore.js';

/**
 * Which arrangement a pattern, saved look or recording plays on. A comp is its
 * own arrangement, so only the other kinds of Moment offer this. It was the
 * Playlist screen's per-entry "Arrangement" choice.
 */
export function MomentArrangement({ moment }) {
  const { arrangements, edit } = useTimelineStore();
  const entry = moment?.entry;
  if (!entry || moment.type === 'comp' || arrangements.groupings.length < 2) return null;
  const name = moment.label || entry.label || 'this Moment';
  return (
    <label className="tl-arrangement">
      <span>Plays on</span>
      <select value={entryArrangementId(entry, arrangements)} aria-label={`Arrangement for ${name}`} data-testid="timeline-arrangement"
              onChange={event => edit(list => list.map(item => (item.id === entry.id ? { ...item, groupingId: event.target.value } : item)))}>
        {arrangements.groupings.map(grouping => <option key={grouping.id} value={grouping.id}>{grouping.name || grouping.id}</option>)}
      </select>
    </label>
  );
}

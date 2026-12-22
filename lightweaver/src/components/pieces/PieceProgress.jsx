import { groupState, nextSentence } from '../../lib/pieceChecks.js';
import { ProjectPreview } from '../projects/ProjectPreview.jsx';
import './piece-page.css';

// The piece as its lights: the same dots as Home, lit warm on dark wood.
export function PiecePicture({ summary, large = false }) {
  return <span className={`piece-picture${large ? ' is-large' : ''}`}><ProjectPreview summary={summary} /></span>;
}

const STATE_WORDS = { done: 'done', now: 'under way', later: 'not yet' };

// Build, Test, Hand over: how far a piece is, and the way to its page.
export function PieceBar({ groups, onOpen }) {
  return (
    <button type="button" className="piece-bar" data-testid="piece-bar" onClick={onOpen}>
      <span className="piece-bar-next">{nextSentence(groups)}</span>
      <span className="piece-bar-steps">
        {groups.map(group => {
          const state = groupState(group, groups);
          return (
            <span key={group.id} className="piece-bar-step" data-state={state}>
              {group.label}<span className="sr-only">, {STATE_WORDS[state]}</span>
            </span>
          );
        })}
      </span>
    </button>
  );
}

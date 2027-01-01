import { lookPicture } from '../../lib/wallPicture.js';
import './wall.css';

// A shared installed look uses its name. A verified live pattern carries
// this discovery's exact choice, never a name that might resolve differently.
export default function WallLooks({ choices, pieces, current, pendingLook, disabled, onPick, label = 'Look for the whole wall' }) {
  const shown = choices.filter(choice => choice.onAll);
  const pendingKey = pendingLook?.trim().toLowerCase();
  if (!shown.length) return <p className="place-panel-line" data-testid="wall-looks-empty">{pieces.length > 1 ? 'The pieces have no look in common yet.' : 'This piece has no looks yet.'}</p>;
  const colorsOf = choice => {
    for (const piece of pieces) {
      const picture = lookPicture(piece, choice.livePatternId ? choice
        : piece.looks.find(look => look.name.trim().toLowerCase() === choice.key));
      if (picture) return `linear-gradient(90deg, ${picture.palette.join(', ')})`;
    }
    return undefined;
  };
  return (<>
    {shown[0].livePatternId && <span className="place-panel-line" data-testid="wall-live-patterns">Built-in patterns · Live only</span>}
    <div className="wall-looks" role="group" aria-label={label} data-testid="wall-looks">
      {shown.map(choice => (
        <button key={choice.key} type="button" className="wall-look" aria-pressed={current?.trim().toLowerCase() === choice.key}
          aria-busy={pendingKey === choice.key || undefined}
          title={choice.name} disabled={disabled} onClick={() => onPick(choice.livePatternId ? choice : { kind: 'look', name: choice.name })}>
          <span className="wall-look-colors" style={{ backgroundImage: colorsOf(choice) }} aria-hidden="true">
            {pendingKey === choice.key && <span>Checking…</span>}
          </span>
          <span className="wall-look-name">{choice.name}</span>
        </button>
      ))}
    </div>
  </>);
}

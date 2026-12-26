import { lookPicture } from '../../lib/wallPicture.js';
import './wall.css';

// The looks every found piece has, as cards: one press puts it on the whole wall.
export default function WallLooks({ choices, pieces, current, disabled, onPick }) {
  const shown = choices.filter(choice => choice.onAll);
  if (!shown.length) return <p className="place-panel-line" data-testid="wall-looks-empty">The pieces have no look in common yet.</p>;
  const colorsOf = choice => {
    for (const piece of pieces) {
      const picture = lookPicture(piece, piece.looks.find(look => look.name.trim().toLowerCase() === choice.key));
      if (picture) return `linear-gradient(90deg, ${picture.palette.join(', ')})`;
    }
    return undefined;
  };
  return (
    <div className="wall-looks" role="group" aria-label="Look for the whole wall" data-testid="wall-looks">
      {shown.map(choice => (
        <button key={choice.key} type="button" className="wall-look" aria-pressed={current?.trim().toLowerCase() === choice.key}
          title={choice.name} disabled={disabled} onClick={() => onPick(choice.name)}>
          <span className="wall-look-colors" style={{ backgroundImage: colorsOf(choice) }} aria-hidden="true" />
          <span className="wall-look-name">{choice.name}</span>
        </button>
      ))}
    </div>
  );
}

// How a selected strip looks: its lights sit together in one rounded gold frame (Adrian, 2026-12-29:
// no line beside the lights, and not a frame around every light). It is drawn under the lights, so
// their colours stay true. All the edges come first and all the insides after, so selected strips
// that touch share one frame instead of cutting into each other.
import { chipSize, pitchOf, stripDetail } from './LedStyles.jsx';

const EDGE_PX = 1.25;

// Width of the inside of the frame, in drawing units: the light and a little air on each side, more
// when every light also carries its number.
export function sleeveWidth(pixels, piece, scale, numbers = false) {
  const pitch = pitchOf(pixels || []);
  const chip = chipSize(piece, pitch, scale);
  const numbered = numbers && stripDetail(piece, pitch, scale) === 'numbered';
  const air = numbered ? Math.min(scale * 12, pitch * 0.3) * 1.7 : Math.min(chip * 0.5, scale * 9);
  return Math.max(chip + air * 2, scale * 11);
}

export function SelectedSleeves({ strips, piece, scale, numbers = false }) {
  const shapes = strips.filter(strip => strip.pathData).map(strip => ({
    id: strip.id, d: strip.pathData, move: `translate(${strip.x || 0} ${strip.y || 0})`,
    width: sleeveWidth(strip.pixels, piece, scale, numbers),
  }));
  if (!shapes.length) return null;
  return (
    <g className="lw-selected-sleeves" data-testid="selected-sleeves" fill="none" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" aria-hidden="true">
      {shapes.map(({ id, d, move, width }) => (
        <path key={`${id}-edge`} className="lw-selected-sleeve-edge" data-testid={`selected-sleeve-${id}`} d={d} transform={move} strokeWidth={width + scale * EDGE_PX * 2}/>
      ))}
      {shapes.map(({ id, d, move, width }) => (
        <path key={`${id}-inside`} className="lw-selected-sleeve-inside" d={d} transform={move} strokeWidth={width}/>
      ))}
    </g>
  );
}

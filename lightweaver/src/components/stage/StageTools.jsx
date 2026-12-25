import { TAKE_COLOURS } from '../../lib/paintTake.js';
import { PAINT_FOLDS } from '../layout/canvas/PaintLiveBar.jsx';
import { setPaintBrush, setPaintColour, setPaintFold } from '../layout/canvas/paintLiveStore.js';
import { StageIcon } from './stageIcons.jsx';

const BRUSHES = [
  { id: 'trail', label: 'Trail', title: 'Trail: a comet with a tail' },
  { id: 'glow', label: 'Glow', title: 'Glow: wide and soft' },
  { id: 'spark', label: 'Spark', title: 'Spark: short and twinkly' },
];

// Paint live's Brush, Color and Fold, upright beside the piece. Same store as the
// Control bar, and like there they hold still while a take records.
export function StageTools({ paint }) {
  const locked = paint.recording;
  return (
    <div className="stg stg-tools" data-testid="stage-tools" role="toolbar" aria-orientation="vertical" aria-label="Paint">
      <div className="stg-brushes" role="group" aria-label="Brush">
        {BRUSHES.map(brush => (
          <button key={brush.id} type="button" className="stg-btn stg-square" data-testid={`stage-brush-${brush.id}`} aria-pressed={paint.brush === brush.id}
                  disabled={locked} aria-label={brush.label} title={brush.title} onClick={() => setPaintBrush(brush.id)}>
            <StageIcon name={brush.id}/>
          </button>
        ))}
      </div>
      <span className="stg-label">Color</span>
      <div className="stg-pair" role="group" aria-label="Color">
        {TAKE_COLOURS.map(colour => (
          <button key={colour.id} type="button" className="stg-dot" data-testid={`stage-colour-${colour.id}`} aria-pressed={paint.colourId === colour.id}
                  disabled={locked} aria-label={colour.name} title={colour.name} onClick={() => setPaintColour(colour.id)}>
            <i style={{ background: `rgb(${colour.rgb.join(',')})` }} aria-hidden="true"/>
          </button>
        ))}
      </div>
      <span className="stg-label">Fold</span>
      <div className="stg-pair" role="group" aria-label="Fold">
        {PAINT_FOLDS.map(fold => (
          <button key={fold} type="button" className="stg-btn stg-square" data-testid={`stage-fold-${fold}`} aria-pressed={paint.fold === fold}
                  disabled={locked} aria-label={`Fold ${fold} ${fold === 1 ? 'way' : 'ways'}`}
                  title={fold === 1 ? 'No fold' : `Folded ${fold} ways around the middle`} onClick={() => setPaintFold(fold)}>{fold}</button>
        ))}
      </div>
    </div>
  );
}

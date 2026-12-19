import { useMemo } from 'react';
import { pinTone, PIN_LIGHTNESS } from '../shared/gpioColors.js';
import { jumperEnds, jumperLines } from '../../../lib/wireJumper.js';

// Jumpers on the artwork: faint dashed lines from each strip's last LED to the
// next strip's LED 1, in the pin's colour. With the Wire tool the strip ends
// show as rings to grab, and a drag draws the line it will make.
export function WireJumperLayer({ compiled, show, tool, drag, unit }) {
  const lines = useMemo(() => (show ? jumperLines(compiled) : []), [compiled, show]);
  const ends = useMemo(() => (tool === 'wire' ? jumperEnds(compiled) : []), [compiled, tool]);
  const pins = new Map((compiled?.outputs || []).map(output => [output.id, output.pin]));
  return (
    <g className="wb-layer" pointerEvents="none" data-testid="wire-jumper-layer">
      {lines.map(line => (
        <line key={`${line.fromRunId}>${line.toRunId}`} className="wb-line" data-testid="wire-jumper-line"
              x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2}
              stroke={pinTone(line.pin, PIN_LIGHTNESS)} strokeWidth={unit * 1.4} strokeDasharray={`${unit * 4} ${unit * 3}`}
              strokeLinecap="round" opacity="0.3"/>
      ))}
      {ends.map(end => (
        <circle key={`${end.runId}:${end.which}`} className={`wb-end${drag?.target?.runId === end.runId && drag.target.which === end.which ? ' is-target' : ''}`}
                cx={end.x} cy={end.y} r={unit * 5} fill="none" strokeWidth={unit * 1.2}
                stroke={pinTone(pins.get(end.outputId), PIN_LIGHTNESS)}/>
      ))}
      {drag && (
        <line className="wb-drag" x1={drag.from.x} y1={drag.from.y} x2={drag.to.x} y2={drag.to.y}
              strokeWidth={unit * 1.8} strokeDasharray={`${unit * 4} ${unit * 3}`} strokeLinecap="round"/>
      )}
    </g>
  );
}

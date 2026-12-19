import { useMemo } from 'react';
import { LwIcon } from '../../icons/lwIcons.jsx';
import { useProject } from '../../../state/ProjectContext.jsx';
import { pinTone, PIN_LIGHTNESS } from '../shared/gpioColors.js';
import { wireBarRows } from '../../../lib/wireJumper.js';
import { DEFAULT_CONTROLLER_POWER } from '../../../lib/controllerProfiles.js';
import { formatAmps, recommendPowerRange } from '../../../lib/powerRecommendation.js';
import { setWirePref, useWirePrefs } from './wireToolsStore.js';
import './wire-tools.css';

const hover = ids => window.dispatchEvent(new CustomEvent('lw:row-hover', { detail: { stripIds: ids } }));

// The whole wire at a glance: one thin row per output, strips in wire order,
// each as wide as its LED count, a dashed gap wherever a jumper joins two.
export function WireBar({ strips, pxPerMm, outputNumbers }) {
  const { compiledWiring, standaloneController } = useProject();
  const { wires } = useWirePrefs();
  const rows = useMemo(() => wireBarRows(compiledWiring, strips), [compiledWiring, strips]);
  const perLed = Number(standaloneController?.power?.milliampsPerPixel) || DEFAULT_CONTROLLER_POWER.milliampsPerPixel;
  if (!rows.length) return null;
  const mm = Number(pxPerMm) > 0 ? Number(pxPerMm) : 0;
  return (
    <div className="wb" data-testid="wire-bar" role="group" aria-label="Wire">
      <button type="button" className={`wb-eye${wires ? ' is-on' : ''}`} data-testid="wire-bar-eye" aria-pressed={wires}
              aria-label="Show wires on the artwork" title={wires ? 'Hide wires' : 'Show wires'} data-tooltip={wires ? 'Hide wires' : 'Show wires'}
              onClick={() => setWirePref('wires', !wires)}>
        <LwIcon name={wires ? 'eyeOpen' : 'eyeShut'} size={14}/>
      </button>
      <div className="wb-rows">
        {rows.map(row => {
          const power = recommendPowerRange({ ledCount: row.total, milliampsPerPixel: perLed });
          const number = outputNumbers?.get(row.pin);
          return (
            <div key={row.outputId} className="wb-row" data-testid="wire-bar-row" data-wire-pin={row.pin}>
              <span className="wb-chip" style={{ '--wb-pin': pinTone(row.pin, PIN_LIGHTNESS) }} title={number ? `Output ${number}` : 'Output'}>{number ?? row.pin}</span>
              <span className="wb-track">
                {row.segments.map((segment, index) => (
                  <span key={segment.runId} className="wb-piece" style={{ flexGrow: segment.count }}>
                    <span className="wb-seg" data-testid="wire-bar-seg" data-strip={segment.stripId}
                          style={{ '--wb-pin': pinTone(row.pin, PIN_LIGHTNESS) }}
                          title={`${segment.name}, ${segment.count} LEDs`}
                          onPointerEnter={() => hover([segment.stripId])} onPointerLeave={() => hover([])}/>
                    {index < row.segments.length - 1 && (
                      <i className="wb-gap" aria-hidden="true"
                         title={segment.jumpAfter && mm ? `Jumper ${Math.round(segment.jumpAfter.length / mm)} mm` : 'Jumper'}/>
                    )}
                  </span>
                ))}
              </span>
              <span className="wb-total">{row.total} {row.total === 1 ? 'LED' : 'LEDs'}{power ? ` · ${formatAmps(power.fullWhiteAmps)}` : ''}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

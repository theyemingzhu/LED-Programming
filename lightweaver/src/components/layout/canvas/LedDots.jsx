// Every LED as a plain dot carrying its own colour, drawn see-through. An owner never sees
// these: LedStyles.jsx draws the lights. They are what a tap lands on while an LED is being
// picked, and what the browser specs read an LED's colour from. Two shapes per light that
// nobody sees cost as much as two that everybody does, so they exist only for those.

import { memo } from 'react';
import { activeLedCoreAlpha, ledCssColor, restingLedAlpha } from '../../../lib/previewVisuals.js';

export const LED_DOTS_READABLE = import.meta.env?.VITE_LW_TEST_SERVER === '1';

// Under a placed look, an LED outside the frame (or between bands) is dark:
// a plain grey dot, not the strip's own warm colour, which would read as lit.
const PLACED_DARK_LED = 'oklch(46% 0.008 75)';

// A pick target may not reach past the midpoint to a neighbouring LED, so the
// light an owner sees is the light they hit. Sparse strips keep the full reach.
function ledPickRadius(pixels, i, reach, floor) {
  let gap = Infinity;
  for (const j of [i - 1, i + 1]) {
    const o = pixels[j];
    if (o) gap = Math.min(gap, Math.hypot(o.x - pixels[i].x, o.y - pixels[i].y));
  }
  return Math.min(reach, Math.max(floor, gap / 2));
}

// A card status change recreates the canvas callbacks. Only the active ones
// affect these targets. Keep them fresh without rebuilding thousands of
// unchanged SVG nodes between frames.
export function LedDots({ restingColor, onFirstLedPick, onKaleidoscopeLedPick, ...props }) {
  return <StripDots {...props}
    restingColor={props.lit ? null : restingColor}
    onFirstLedPick={props.firstLedPicker ? onFirstLedPick : null}
    onKaleidoscopeLedPick={props.kaleidoscopeEditor ? onKaleidoscopeLedPick : null}/>;
}

const StripDots = memo(function StripDots({
  strip: s, leds, selected, lit: effectiveShowLight, litActive, glowMode: effectiveGlowMode, restingColor,
  scale: annotationScale, vbScale, selectedRadius: selectedDotRadius,
  firstLedPicker, onFirstLedPick, kaleidoscopeEditor, onKaleidoscopeLedPick,
}) {
  return (
  effectiveGlowMode === 'dots' ? (
    <g opacity={0} style={{ pointerEvents: firstLedPicker?.stripId === s.id || kaleidoscopeEditor?.stripId === s.id ? 'all' : 'none' }}>
      {s.pixels.map((px, i) => {
        const ledFrame = leds?.[i];
        const ledColor = effectiveShowLight
          ? ledCssColor(ledFrame, litActive ? PLACED_DARK_LED : (s.color || 'oklch(58% 0.04 70)'))
          : restingColor(s.id, i);
        // Keep unlit LEDs clearly visible so the strip's pixels are countable at rest.
        const shellOpacity = Math.max(selected ? 0.95 : 0.62, restingLedAlpha(ledFrame, { selected }));
        const coreOpacity = activeLedCoreAlpha(ledFrame, { selected });
        return (
        <g key={i} data-testid={`strip-led-${s.id}-${i}`}
           style={{ cursor: firstLedPicker?.stripId === s.id || kaleidoscopeEditor?.mode === 'pick' ? 'crosshair' : undefined }}
           onPointerDown={event => {
             if (firstLedPicker?.stripId !== s.id && !(kaleidoscopeEditor?.stripId === s.id && kaleidoscopeEditor.mode === 'pick')) return;
             event.preventDefault();
             event.stopPropagation();
             if (firstLedPicker?.stripId === s.id) onFirstLedPick(s.id, i);
             else onKaleidoscopeLedPick(s.id, i);
           }}>
          <circle cx={px.x} cy={px.y}
                  r={selected ? selectedDotRadius : annotationScale * 5}
                  fill={ledColor} opacity={shellOpacity}
                  stroke="oklch(22% 0.025 60 / 0.9)"
                  strokeWidth={annotationScale * (selected ? 1.3 : 1)}/>
          {coreOpacity > 0 && (
            <circle cx={px.x} cy={px.y}
                    r={annotationScale * (selected ? 3.2 : 2.7)}
                    fill={ledColor} opacity={coreOpacity}/>
          )}
          {(firstLedPicker?.stripId === s.id || (kaleidoscopeEditor?.stripId === s.id && kaleidoscopeEditor.mode === 'pick')) && <circle cx={px.x} cy={px.y} r={ledPickRadius(s.pixels, i, vbScale * 20, vbScale * 2.2)}
                                                      fill="transparent" pointerEvents="all"/>}
        </g>
        );
      })}
    </g>
  ) : (
    <g opacity={0}>
    <g filter="url(#lw-led-bloom)" style={{ pointerEvents: firstLedPicker?.stripId === s.id || kaleidoscopeEditor?.stripId === s.id ? 'all' : 'none' }}>
      {s.pixels.map((px, i) => {
        const ledFrame = leds?.[i];
        const ledColor = effectiveShowLight
          ? ledCssColor(ledFrame, litActive ? PLACED_DARK_LED : (s.color || 'oklch(58% 0.04 70)'))
          : restingColor(s.id, i);
        const coreOpacity = activeLedCoreAlpha(ledFrame, { selected });
        const restOpacity = Math.max(selected ? 0.8 : 0.5, restingLedAlpha(ledFrame, { selected }));
        return (
        <g key={i} data-testid={`strip-led-${s.id}-${i}`}
           style={{ cursor: firstLedPicker?.stripId === s.id || kaleidoscopeEditor?.mode === 'pick' ? 'crosshair' : undefined }}
           onPointerDown={event => {
             if (firstLedPicker?.stripId !== s.id && !(kaleidoscopeEditor?.stripId === s.id && kaleidoscopeEditor.mode === 'pick')) return;
             event.preventDefault();
             event.stopPropagation();
             if (firstLedPicker?.stripId === s.id) onFirstLedPick(s.id, i);
             else onKaleidoscopeLedPick(s.id, i);
           }}>
          <circle cx={px.x} cy={px.y}
                  r={Math.max(vbScale * 2.2, annotationScale * 4)}
                  fill={ledColor}
                  opacity={Math.max(coreOpacity * (effectiveGlowMode === 'outward' ? 0.58 : 0.74), restOpacity)}/>
          {(firstLedPicker?.stripId === s.id || (kaleidoscopeEditor?.stripId === s.id && kaleidoscopeEditor.mode === 'pick')) && <circle cx={px.x} cy={px.y} r={ledPickRadius(s.pixels, i, vbScale * 20, vbScale * 2.2)}
                                                      fill="transparent" pointerEvents="all"/>}
        </g>
        );
      })}
    </g>
    {/* Layout is where pixels are placed and counted: with the light
        on, every pixel keeps a crisp centre over its glow. */}
    {effectiveShowLight && <g style={{ pointerEvents: 'none' }} data-testid={`led-cores-${s.id}`}>
      {s.pixels.map((px, i) => (
        <circle key={i} cx={px.x} cy={px.y} r={annotationScale * 2.4}
                fill={ledCssColor(leds?.[i], litActive ? PLACED_DARK_LED : (s.color || 'oklch(58% 0.04 70)'))}
                stroke="oklch(16% 0.018 60 / 0.85)" strokeWidth={annotationScale * 0.7}/>
      ))}
    </g>}
    </g>
  )
  );
});

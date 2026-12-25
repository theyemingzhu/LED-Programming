// The lights of a large piece on bitmaps inside the drawing, in the same places in the
// stack as the SVG shapes they stand in for (ledCanvas.js says why).

import { useLayoutEffect, useRef } from 'react';
import { paintAmbientLight, paintChipLights } from './ledCanvas.js';

function CanvasInSvg({ canvasRef, area, style, ...rest }) {
  return (
    <foreignObject x={area.x} y={area.y} width={area.w} height={area.h} pointerEvents="none"
                   style={{ pointerEvents: 'none', ...style }} aria-hidden="true" {...rest}>
      <canvas ref={canvasRef} style={{ display: 'block', width: '100%', height: '100%' }}/>
    </foreignObject>
  );
}

// `area`: the part of the drawing on screen. `scale`: drawing units per screen pixel.
export function ChipLights({ strips, frame, markers, area, piece, scale }) {
  const canvasRef = useRef(null);
  useLayoutEffect(() => {
    paintChipLights(canvasRef.current, { strips, frame, markers, area, piece, scale, density: (window.devicePixelRatio || 1) / scale });
  // Moving the pointer draws the screen again too; the bitmap only follows its own picture.
  }, [strips, frame, markers, area.x, area.y, area.w, area.h, piece, scale]); // eslint-disable-line react-hooks/exhaustive-deps
  return <CanvasInSvg canvasRef={canvasRef} area={area} data-led-lights="chips"/>;
}

// `radius` and `blur` in drawing units. `detail`: bitmap pixels per screen pixel; a blurred
// picture has nothing to show at full size.
export function AmbientLight({ name, strips, samples, frame, area, scale, radius, blur, strength, detail, ...rest }) {
  const canvasRef = useRef(null);
  const density = detail / scale;
  const margin = radius + blur * 3;
  // Whole bitmap pixels, or the picture would be stretched a little off the lights it belongs to.
  const whole = length => Math.ceil(length * density) / density;
  const wide = { x: area.x - margin, y: area.y - margin, w: whole(area.w + margin * 2), h: whole(area.h + margin * 2) };
  const filterId = `lw-canvas-${name}`;
  useLayoutEffect(() => {
    paintAmbientLight(canvasRef.current, { strips, samples, frame, area: wide, density, radius, strength, filterId });
  }, [strips, samples, frame, area.x, area.y, area.w, area.h, density, radius, blur, strength]); // eslint-disable-line react-hooks/exhaustive-deps
  return <>
    <filter id={filterId} filterUnits="userSpaceOnUse" x="0" y="0" width={Math.ceil(wide.w * density)} height={Math.ceil(wide.h * density)}>
      <feGaussianBlur stdDeviation={blur * density}/>
    </filter>
    <CanvasInSvg canvasRef={canvasRef} area={wide} style={{ mixBlendMode: 'screen' }} data-led-lights={name} {...rest}/>
  </>;
}

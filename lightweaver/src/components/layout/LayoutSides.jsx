/* Layout's two big parts, carried by their bars: the side panels go to the left or the right, the Comps bar and the
   Timeline go under the canvas or all the way across. The lit area is where it lands (v3/pane-dock.css). */
import React, { useEffect, useRef, useState } from 'react';
import { carryPanel } from '../../lib/carryPanel.js';
import { readSideLeft, readTimelineWide, setSideLeft, setTimelineWide } from '../../lib/timelineWide.js';
import '../../v3/pane-dock.css';

const BARS = { side: '.lyr-modes', bottom: '.la-bottom :is(.cg-gutter--bar, .tl-bar)' };
const NAMES = { side: 'Panels', bottom: 'Comps and Timeline' };
const BOTTOM_NEAR = 12;

// Where the part would land for a pointer there, as a box on screen and in words.
function landing(id, root, x, y) {
  const at = selector => root.querySelector(`:scope > ${selector}`).getBoundingClientRect();
  const [all, side, bottom, body] = [root.getBoundingClientRect(), at('.side'), at('.la-bottom'), at('.body')];
  if (id === 'side') {
    const left = x < all.left + all.width / 2;
    return { on: left, stays: left === readSideLeft(), words: left ? 'Down the left' : 'Down the right',
      box: { left: left ? all.left : all.right - side.width, top: side.top, width: side.width, height: side.height } };
  }
  const wide = x < body.left || x > body.right || y > all.bottom - BOTTOM_NEAR;
  return { on: wide, stays: wide === readTimelineWide(), words: wide ? 'All the way across the bottom' : 'Under the piece',
    box: { left: wide ? all.left : body.left, top: bottom.top, width: wide ? all.width : body.width, height: bottom.height } };
}

export function LayoutSides() {
  const ref = useRef(null);
  const [drag, setDrag] = useState(null);
  useEffect(() => {
    const root = ref.current.closest('.la');
    let stop = null;
    const down = event => {
      if (event.button !== 0 || stop || event.target.closest('input, [draggable="true"]')) return;
      const id = Object.keys(BARS).find(key => event.target.closest(BARS[key]));
      if (!id) return;
      let land = null;
      stop = carryPanel(event, {
        onMove: e => {
          land = landing(id, root, e.clientX, e.clientY);
          setDrag({ id, x: e.clientX, y: e.clientY, ...land });
        },
        onEnd: landed => {
          stop = null;
          setDrag(null);
          if (landed && !land.stays) (id === 'side' ? setSideLeft : setTimelineWide)(land.on);
        },
      });
    };
    root.addEventListener('pointerdown', down);
    return () => { root.removeEventListener('pointerdown', down); stop?.(); };
  }, []);
  return (
    <div ref={ref} className="pdk pdk--window">
      {drag && <>
        <div className="pdk-drop" data-testid="pane-drop" data-stays={drag.stays || undefined} style={drag.box}><span>{drag.stays ? 'Stays here' : drag.words}</span></div>
        <div className="pdk-ghost" aria-hidden="true" style={{ left: drag.x, top: drag.y }}>{NAMES[drag.id]}</div>
      </>}
    </div>
  );
}

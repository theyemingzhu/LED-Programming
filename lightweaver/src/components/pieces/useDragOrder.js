import { useEffect, useRef, useState } from 'react';
import { moveItem } from '../../lib/ownerSet.js';

const EDGE = 48;
const SPEED = 7;

// Reorder a list by its grip. `ids` is the order now; `commit(ids)` gets the
// new one once, on release. The rows are found by data-order-row. With a
// keyboard, the grip takes the arrow keys.
export function useDragOrder(ids, commit) {
  const [order, setOrder] = useState(null);
  const drag = useRef(null);
  const listRef = useRef(null);
  const shown = order || ids;
  useEffect(() => () => { cancelAnimationFrame(drag.current?.frame); drag.current = null; }, []);
  const place = held => {
    const rows = [...listRef.current.querySelectorAll('[data-order-row]')];
    const from = held.order.indexOf(held.id);
    const at = rows.findIndex(row => {
      const box = row.getBoundingClientRect();
      return held.y < box.top + box.height / 2;
    });
    const slot = at < 0 ? rows.length : at;
    const next = moveItem(held.order, from, slot > from ? slot - 1 : slot);
    if (next !== held.order) { held.order = next; setOrder(next); }
  };
  // Held near the top or the bottom of what can be seen, the list scrolls.
  const scroll = held => {
    if (drag.current !== held) return;
    const screen = listRef.current?.closest('.piece-remote');
    if (!screen) return;
    const top = screen.querySelector('.piece-remote-stage')?.getBoundingClientRect().bottom ?? 0;
    const bottom = screen.querySelector('.owner-foot')?.getBoundingClientRect().top ?? innerHeight;
    const step = held.y < top + EDGE ? -SPEED : held.y > bottom - EDGE ? SPEED : 0;
    if (step) { screen.scrollTop += step; place(held); }
    held.frame = requestAnimationFrame(() => scroll(held));
  };
  const move = event => {
    const held = drag.current;
    if (!held || held.pointerId !== event.pointerId) return;
    held.y = event.clientY;
    place(held);
  };
  const end = (event, keep) => {
    const held = drag.current;
    if (!held || held.pointerId !== event.pointerId) return;
    drag.current = null;
    cancelAnimationFrame(held.frame);
    setOrder(null);
    if (keep && held.order.join() !== ids.join()) commit(held.order);
  };
  const grip = id => ({
    onPointerDown: event => {
      if (event.button !== 0 || drag.current) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      const held = { id, pointerId: event.pointerId, order: ids, y: event.clientY, frame: 0 };
      drag.current = held;
      setOrder(ids);
      scroll(held);
    },
    onPointerMove: move,
    onPointerUp: event => end(event, true),
    onPointerCancel: event => end(event, false),
    onKeyDown: event => {
      const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const next = moveItem(ids, ids.indexOf(id), ids.indexOf(id) + step);
      if (next !== ids) commit(next);
    },
  });
  return { shown, listRef, grip, heldId: order ? drag.current?.id : '' };
}

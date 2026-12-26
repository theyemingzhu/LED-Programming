import { useEffect, useState } from 'react';
import { LIGHTS_DOWN_IDLE_MS, readLightsDown } from '../../../lib/lightsDown.js';
import { WORKSPACE_PREFS_EVENT, setLightsDownEnabled } from '../../../lib/workspacePrefs.js';

// Lights down (off unless chosen): while a look plays and nobody moves or types for a few seconds,
// the Layout chrome dims like a room going dark, so the light is what you see.
// Any pointer move or key brings it back. It never dims in the middle of a
// drag, while a menu, dialog or popover is open, or while a swatch card shows.
// The caller puts one class on the Layout root and in the portaled top bar.

const OPEN_THINGS = '[role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"], [aria-modal="true"], [data-swatch-card]';
const somethingOpen = () => Boolean(document.querySelector(OPEN_THINGS));

export function useLightsDown({ playing }) {
  const [enabled, setEnabledState] = useState(readLightsDown);
  const [dim, setDim] = useState(false);
  // Preferences writes the same setting; keep this in step with it.
  useEffect(() => {
    const sync = () => setEnabledState(readLightsDown());
    window.addEventListener(WORKSPACE_PREFS_EVENT, sync);
    return () => window.removeEventListener(WORKSPACE_PREFS_EVENT, sync);
  }, []);
  const setEnabled = on => { setEnabledState(on); setLightsDownEnabled(on); };

  useEffect(() => {
    if (!enabled || !playing) { setDim(false); return undefined; }
    let timer = 0;
    let dimmed = false;
    let pressed = false;
    let last = '';
    const show = on => { if (dimmed !== on) { dimmed = on; setDim(on); } };
    const arm = () => { window.clearTimeout(timer); timer = window.setTimeout(fire, LIGHTS_DOWN_IDLE_MS); };
    function fire() {
      if (pressed || somethingOpen()) { arm(); return; }
      show(true);
    }
    const wake = () => { show(false); arm(); };
    const onMove = event => {
      // The browser can repeat a move with no movement after a layout change; that is not a person.
      const at = `${event.clientX},${event.clientY}`;
      if (at === last) return;
      last = at;
      wake();
    };
    const onDown = () => { pressed = true; wake(); };
    const onUp = () => { pressed = false; wake(); };
    const opts = { capture: true, passive: true };
    const events = [['pointermove', onMove], ['pointerdown', onDown], ['pointerup', onUp], ['pointercancel', onUp],
      ['keydown', wake], ['wheel', wake], ['touchstart', wake]];
    events.forEach(([name, fn]) => window.addEventListener(name, fn, opts));
    arm();
    return () => {
      window.clearTimeout(timer);
      events.forEach(([name, fn]) => window.removeEventListener(name, fn, opts));
      setDim(false);
    };
  }, [enabled, playing]);

  return { dim, enabled, setEnabled };
}

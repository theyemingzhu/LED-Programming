import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { INPUT_FILE_ACCEPT, LIGHT_INPUTS, inputBandNames, lightInput } from '../../../lib/lightInputs.js';
import { soundSource } from '../../../lib/soundSourceControl.js';
import '../canvas/canvas-polish.css';

// What the reactions listen to. One button starts and stops the input (the
// microphone until another is chosen); the small arrow beside it opens the
// "Listens to" menu: room, a music or video file, a video's picture, the camera,
// a brainwave headband, the generated Drift, or a shared browser tab. The choice is the session's,
// like the microphone was: it is not saved in the project.

const svg = path => <svg viewBox="0 0 16 16" aria-hidden="true">{path}</svg>;
export const INPUT_ICON = {
  mic: svg(<><rect x="6" y="1.800" width="4" height="7" rx="2"/><path d="M3.500 7.500a4.500 4.500 0 0 0 9 0M8 12v2.200"/></>),
  file: svg(<><path d="M6 12.200V3.200l7-1.400v9"/><circle cx="4.300" cy="12.200" r="1.700"/><circle cx="11.300" cy="10.800" r="1.700"/></>),
  picture: svg(<><rect x="1.800" y="3.500" width="12.400" height="9" rx="1.200"/><path d="M6.500 6l3.500 2-3.500 2z"/></>),
  camera: svg(<><path d="M2 5.200h2.500l1.200-1.700h4.600l1.200 1.700H14v7.300H2z"/><circle cx="8" cy="8.700" r="2.200"/></>),
  brain: svg(<path d="M1.500 9c1.200 0 1.200-3 2.400-3s1.200 5 2.400 5 1.200-7 2.400-7 1.200 6 2.400 6 1.200-2 2.400-2"/>),
  tab: svg(<><rect x="1.800" y="3" width="12.400" height="10" rx="1.200"/><path d="M1.800 6h12.400M4 4.500h2"/></>),
  drift: svg(<path d="M1.500 10c2.200 0 2.800-4 5.200-4s2.600 4 4.800 4c1.300 0 1.800-1 3-1"/>),
};
const CARET = svg(<path d="M5 6.500l3 3 3-3"/>);

const isInput = mode => Boolean(lightInput(mode));

export function InputMenu() {
  const source = useSyncExternalStore(soundSource.subscribe, soundSource.getState, soundSource.getState);
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState('mic');
  const rootRef = useRef(null);
  const caretRef = useRef(null);
  const fileRef = useRef(null);
  const pendingRef = useRef(null);
  const listRef = useRef(null);
  const [place, setPlace] = useState(null);
  const on = isInput(source.mode);
  const shown = on ? source.mode : chosen;
  const input = lightInput(shown);

  useEffect(() => {
    if (!open) return undefined;
    listRef.current?.querySelector('[role^="menuitem"]')?.focus();
    const away = event => { if (!rootRef.current?.contains(event.target) && !listRef.current?.contains(event.target)) setOpen(false); };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open]);

  const close = (returnFocus = true) => { setOpen(false); if (returnFocus) caretRef.current?.focus(); };
  const onMenuKey = event => {
    const items = [...listRef.current.querySelectorAll('[role^="menuitem"]:not(:disabled)')];
    const at = items.indexOf(document.activeElement);
    const move = index => { event.preventDefault(); items[(index + items.length) % items.length]?.focus(); };
    if (event.key === 'ArrowDown') move(at + 1);
    else if (event.key === 'ArrowUp') move(at - 1);
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
    else if (event.key === 'Tab') close(false);
  };

  const begin = id => {
    setChosen(id);
    if (INPUT_FILE_ACCEPT[id]) {
      pendingRef.current = id;
      const picker = fileRef.current;
      if (picker) { picker.accept = INPUT_FILE_ACCEPT[id]; picker.value = ''; picker.click(); }
      return;
    }
    void soundSource.startInput(id);
  };
  const onFile = event => {
    const file = event.target.files?.[0];
    const id = pendingRef.current;
    pendingRef.current = null;
    if (file && id) void soundSource.startInput(id, { file });
  };
  const press = () => {
    if (on) { soundSource.stop(); return; }
    begin(chosen);
  };
  const bands = inputBandNames(shown).join(', ');
  const name = on && source.label ? `${input.name}: ${source.label}` : input.name;
  // The row has no room for a line of its own, so the button says what the
  // lights follow and what its three levels mean.
  const pressTitle = on ? `Following ${name}: ${bands}. Press to stop.` : `${input.hint} Levels: ${bands}.`;

  return (
    <span className="lw-zoom-menu ptn-input-menu" ref={rootRef}>
      <button type="button" className="ptn-sound-tool" aria-pressed={on} data-testid="sound-listen" data-input={shown}
              title={pressTitle} aria-label={on ? `Following ${name}. Stop` : `Listen to ${input.name}`} onClick={press}>
        {INPUT_ICON[shown]}
      </button>
      <button type="button" ref={caretRef} className="ptn-sound-tool ptn-input-caret" data-testid="sound-input"
              aria-haspopup="menu" aria-expanded={open} aria-label="Listens to" title="Listens to"
              onClick={() => {
                // The menu floats above the page (panels clip what overflows
                // them) and opens upward when the row sits low on the screen.
                const rect = caretRef.current?.getBoundingClientRect();
                if (rect) {
                  const right = Math.max(4, window.innerWidth - rect.right);
                  setPlace(rect.bottom > window.innerHeight * 0.55
                    ? { right, top: 'auto', bottom: window.innerHeight - rect.top + 4 }
                    : { right, top: rect.bottom + 4 });
                }
                setOpen(value => !value);
              }}>
        {CARET}
      </button>
      <input ref={fileRef} type="file" hidden data-testid="sound-input-chooser" onChange={onFile}/>
      {open && createPortal(
        <div ref={listRef} className="lw-zoom-menu-list ptn-input-list" role="menu" aria-label="Listens to" onKeyDown={onMenuKey}
             style={{ position: 'fixed', ...(place || {}) }}>
          {LIGHT_INPUTS.map(item => (
            <button key={item.id} type="button" role="menuitemradio" aria-checked={source.mode === item.id} tabIndex={-1}
                    data-testid={`sound-input-${item.id}`} title={item.hint}
                    onClick={() => { close(false); begin(item.id); }}>
              <span className="ptn-input-item">{INPUT_ICON[item.id]}{item.menu}</span>
              <span className="lw-zoom-check" aria-hidden="true">{source.mode === item.id ? '✓' : ''}</span>
            </button>
          ))}
          {source.mode !== 'off' && <>
            <span className="lw-zoom-menu-sep" role="separator"/>
            <button type="button" role="menuitem" tabIndex={-1} data-testid="sound-input-stop"
                    onClick={() => { close(); soundSource.stop(); }}>
              <span>Stop</span>
            </button>
          </>}
        </div>,
        document.body,
      )}
    </span>
  );
}

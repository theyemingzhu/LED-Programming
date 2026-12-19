// Whether Layout draws the artboard (the piece's own rectangle on a darker pasteboard).
// A view setting: it changes nothing in the project. On by default.
export const ARTBOARD_KEY = 'lw_layout_artboard_v1';
export const ARTBOARD_EVENT = 'lw:artboard';

export function readArtboardShown() {
  try { return localStorage.getItem(ARTBOARD_KEY) !== '0'; } catch { return true; }
}

export function writeArtboardShown(shown) {
  try { localStorage.setItem(ARTBOARD_KEY, shown ? '1' : '0'); } catch { /* keep it for this page */ }
  window.dispatchEvent(new CustomEvent(ARTBOARD_EVENT, { detail: { shown: !!shown } }));
  return !!shown;
}

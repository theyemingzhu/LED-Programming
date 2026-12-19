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

// Whether Wiring shows its wire marks: each LED's number along the data line,
// the chevrons between LEDs and each strip's order dot. They are for checking
// the wiring, so Arrange never draws them; in Wiring they can be turned off
// once everything is aligned. On by default.
export const WIRE_NUMBERS_KEY = 'lw_layout_wire_numbers_v1';

export function readWireNumbersShown() {
  try { return localStorage.getItem(WIRE_NUMBERS_KEY) !== '0'; } catch { return true; }
}

export function writeWireNumbersShown(shown) {
  try { localStorage.setItem(WIRE_NUMBERS_KEY, shown ? '1' : '0'); } catch { /* keep it for this page */ }
  return !!shown;
}

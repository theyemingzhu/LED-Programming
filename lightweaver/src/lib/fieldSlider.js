// A slider under a number field, the way Illustrator's fields open one: any
// number box with a known range (min and max) shows a thin slider beneath it
// while it has focus. Dragging the slider moves the value live; letting go keeps
// it, as Enter does. Typing, the arrow keys and label scrubbing are unchanged
// (lib/fieldFeel.js). Delegated from the document, so no field needs wiring.
// A field opts out with data-no-slider.

import { clampTo, decimalsOf, fieldStep } from './fieldFeel.js';

// The value at x pixels along a slider `width` wide, snapped to the field's step.
export function sliderValue({ x, width, min, max, step }) {
  const share = width > 0 ? Math.min(1, Math.max(0, x / width)) : 0;
  const unit = fieldStep(step);
  const raw = min + share * (max - min);
  const snapped = Math.round((raw - min) / unit) * unit + min;
  const places = decimalsOf(unit);
  return clampTo(Number(snapped.toFixed(Math.min(places, 8))), min, max);
}

// Where the thumb sits, 0 to 1, for a value.
export function sliderShare(value, min, max) {
  if (!(max > min) || !Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, (value - min) / (max - min)));
}

const range = input => {
  const min = Number(input.getAttribute('min'));
  const max = Number(input.getAttribute('max'));
  if (input.getAttribute('min') === null || input.getAttribute('max') === null) return null;
  return Number.isFinite(min) && Number.isFinite(max) && max > min ? { min, max } : null;
};
const wants = node => node?.tagName === 'INPUT' && node.type === 'number' && !node.disabled && !node.readOnly
  && !node.hasAttribute('data-no-slider') && Boolean(range(node));

function setValue(input, value) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(input, String(value));
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

export function installFieldSlider(doc = document) {
  let field = null;
  let box = null;
  const thumbOf = () => box?.querySelector('.lw-field-slider-thumb');
  const paint = () => {
    if (!field || !box) return;
    const r = range(field);
    if (!r) return;
    thumbOf().style.setProperty("--at", String(sliderShare(Number(field.value), r.min, r.max)));
  };
  const place = () => {
    if (!field || !box) return;
    const rect = field.getBoundingClientRect();
    const w = Math.max(rect.width, 120);
    box.style.left = `${Math.max(4, Math.min(rect.left, window.innerWidth - w - 4))}px`;
    box.style.top = `${rect.bottom + 4}px`;
    box.style.width = `${w}px`;
  };
  const hide = () => { box?.remove(); box = null; field = null; };
  const show = input => {
    hide();
    field = input;
    box = doc.createElement('div');
    box.className = 'lw-field-slider';
    box.setAttribute('data-testid', 'field-slider');
    box.setAttribute('aria-hidden', 'true');
    box.innerHTML = '<span class="lw-field-slider-track"></span><span class="lw-field-slider-thumb"></span>';
    doc.body.appendChild(box);
    place();
    paint();
    box.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !field) return;
      event.preventDefault(); // the field keeps focus
      const target = field;
      const r = range(target);
      const rect = box.getBoundingClientRect();
      const at = e => {
        const next = sliderValue({ x: e.clientX - rect.left, width: rect.width, min: r.min, max: r.max, step: target.getAttribute('step') });
        if (String(next) !== target.value) setValue(target, next);
        paint();
      };
      at(event);
      const move = e => at(e);
      const up = () => {
        window.removeEventListener('pointermove', move, true);
        window.removeEventListener('pointerup', up, true);
        window.removeEventListener('pointercancel', up, true);
        target.blur(); // letting go keeps the value, as Enter does
      };
      window.addEventListener('pointermove', move, true);
      window.addEventListener('pointerup', up, true);
      window.addEventListener('pointercancel', up, true);
    });
  };
  doc.addEventListener('focusin', event => { if (wants(event.target)) show(event.target); else if (field) hide(); });
  doc.addEventListener('focusout', event => { if (event.target === field) hide(); });
  doc.addEventListener('input', event => { if (event.target === field) paint(); });
  window.addEventListener('scroll', () => { if (field) place(); }, true);
  window.addEventListener('resize', () => { if (field) place(); });
}

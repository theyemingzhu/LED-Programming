// How number and name fields feel, set once for the whole app.
//
// - Up and Down step by the field's own step; Shift is ten steps, Alt a tenth
//   of a step (on a field with decimals). The value stays inside min and max.
// - Clicking into a field selects what is in it, on the focusing click only.
// - Enter keeps the value and leaves the field. Escape puts the old value back.
// - Pressing a field's label and dragging sideways scrubs the value, the way
//   Illustrator and Figma do. Shift is ten times as fast. One drag is one change.
//
// The handlers are delegated from the document, so a field gets all of it
// without wiring. A field that handles a key itself (and says so with
// preventDefault or stopPropagation) is left alone. Pure helpers come first so
// they can be tested without a browser.

const SELECT_ALL_SELECTOR = [
  'input[type="number"]', 'input[data-select-all]', 'input.lyr-name-field', 'input.tl-rename',
  'input[aria-label^="New name for"]',
].join(',');
const SCRUB_PX_PER_STEP = 4;
const SCRUB_START_PX = 3;

export function decimalsOf(step) {
  const text = String(step);
  if (text.includes('e-')) return Number(text.split('e-')[1]);
  const at = text.indexOf('.');
  return at < 0 ? 0 : text.length - at - 1;
}

export function clampTo(value, min, max) {
  let next = value;
  if (Number.isFinite(min)) next = Math.max(min, next);
  if (Number.isFinite(max)) next = Math.min(max, next);
  return next;
}

function round(value, places) {
  const scale = 10 ** Math.min(places, 8);
  return Math.round(value * scale) / scale;
}

// The field's step: its step attribute, or 1 when it has none or says "any".
export function fieldStep(step) {
  const n = Number(step);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

// One keyboard step. direction is 1 or -1. Alt is a tenth of a step and only
// applies to a field with decimals.
export function stepValue({ value, step, min, max, direction, shift = false, alt = false }) {
  const unit = fieldStep(step);
  const places = decimalsOf(unit);
  const decimals = places > 0;
  let amount = unit;
  if (shift) amount = unit * 10;
  else if (alt && decimals) amount = unit / 10;
  const base = Number.isFinite(value) ? value : (Number.isFinite(min) ? min : 0);
  const digits = Math.max(places, alt && decimals ? places + 1 : 0);
  return clampTo(round(base + direction * amount, digits), min, max);
}

// A scrub: dx pixels of sideways drag from the starting value.
export function scrubValue({ start, dx, step, min, max, fast = false }) {
  const unit = fieldStep(step);
  const places = decimalsOf(unit);
  const steps = Math.round(dx / SCRUB_PX_PER_STEP) * (fast ? 10 : 1);
  return clampTo(round(start + steps * unit, places), min, max);
}

function limit(input, name) {
  const raw = input.getAttribute(name);
  if (raw === null || raw === '') return NaN;
  return Number(raw);
}

function setFieldValue(input, value) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(input, String(value));
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

const isNumberField = node => node?.tagName === 'INPUT' && node.type === 'number' && !node.disabled && !node.readOnly;
const wantsSelectAll = node => node?.tagName === 'INPUT' && !node.disabled && node.matches?.(SELECT_ALL_SELECTOR);

function scrubTarget(node) {
  const label = node?.closest?.('label, [data-scrub-for]');
  if (!label) return null;
  let control = label.control || null;
  if (!control && label.dataset?.scrubFor) control = document.getElementById(label.dataset.scrubFor);
  // A label wrapping more than one control is not a scrub handle.
  if (control && label.querySelectorAll?.('input, select, textarea').length > 1) return null;
  return isNumberField(control) && !control.contains(node) ? { label, control } : null;
}

export function installFieldFeel(doc = document) {
  if (typeof window === 'undefined' || window.__lwFieldFeel) return;
  window.__lwFieldFeel = true;
  const originals = new WeakMap();
  let focusingClick = null;

  doc.addEventListener('focusin', event => {
    const node = event.target;
    if (node?.tagName === 'INPUT') originals.set(node, node.value);
    if (focusingClick && focusingClick === node && wantsSelectAll(node)) {
      node.select();
      // The release of the same click would put the caret back; swallow it once.
      const keep = up => { up.preventDefault(); };
      node.addEventListener('mouseup', keep, { once: true });
      window.setTimeout(() => node.removeEventListener('mouseup', keep), 400);
    }
    focusingClick = null;
  });

  doc.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    const node = event.target;
    focusingClick = wantsSelectAll(node) && doc.activeElement !== node ? node : null;
    const scrub = scrubTarget(node);
    if (scrub) beginScrub(event, scrub);
  }, true);

  // Mark scrub labels so the pointer shows what they do.
  doc.addEventListener('pointerover', event => {
    const scrub = scrubTarget(event.target);
    if (scrub && !scrub.label.dataset.scrub) scrub.label.dataset.scrub = 'true';
  }, true);

  function beginScrub(event, { label, control }) {
    const startX = event.clientX;
    const pointerId = event.pointerId;
    const step = control.getAttribute('step');
    const min = limit(control, 'min');
    const max = limit(control, 'max');
    const start = Number(control.value);
    const origin = Number.isFinite(start) ? start : (Number.isFinite(min) ? min : 0);
    const before = control.value;
    let scrubbing = false;
    let latest = null;
    const move = ev => {
      if (ev.pointerId !== pointerId) return;
      const dx = ev.clientX - startX;
      if (!scrubbing) {
        if (Math.abs(dx) < SCRUB_START_PX) return;
        scrubbing = true;
        try { label.setPointerCapture(pointerId); } catch { /* The pointer is already gone. */ }
        doc.body.classList.add('is-scrubbing');
        window.dispatchEvent(new CustomEvent('lw:scrub', { detail: { phase: 'start' } }));
      }
      ev.preventDefault();
      latest = scrubValue({ start: origin, dx, step: fieldStep(step), min, max, fast: ev.shiftKey });
      // Only the shown number moves while the pointer is down; the change is made once, at the end.
      control.value = String(latest);
    };
    const finish = (ev, cancelled) => {
      if (ev.pointerId !== pointerId) return;
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', cancel, true);
      if (!scrubbing) return; // A click: the label's own behaviour focuses the field.
      try { label.releasePointerCapture(pointerId); } catch { /* Already released. */ }
      doc.body.classList.remove('is-scrubbing');
      // The click that ends a drag must not focus the field a second time.
      const swallow = click => { click.preventDefault(); click.stopPropagation(); };
      label.addEventListener('click', swallow, { capture: true, once: true });
      window.setTimeout(() => label.removeEventListener('click', swallow, true), 60);
      if (cancelled || latest === null || String(latest) === before) {
        control.value = before;
      } else {
        control.value = before;
        control.focus({ preventScroll: true });
        setFieldValue(control, latest);
        control.blur();
      }
      window.dispatchEvent(new CustomEvent('lw:scrub', { detail: { phase: 'end', changed: !cancelled && latest !== null } }));
    };
    const up = ev => finish(ev, false);
    const cancel = ev => finish(ev, true);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', cancel, true);
  }

  doc.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing) return;
    const node = event.target;
    if (node?.tagName !== 'INPUT' || node.disabled) return;
    const number = isNumberField(node);
    const nameField = !number && wantsSelectAll(node);
    if (!number && !nameField) return;
    if (number && (event.key === 'ArrowUp' || event.key === 'ArrowDown') && (event.shiftKey || event.altKey) && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      const next = stepValue({
        value: Number(node.value), step: node.getAttribute('step'), min: limit(node, 'min'), max: limit(node, 'max'),
        direction: event.key === 'ArrowUp' ? 1 : -1, shift: event.shiftKey, alt: event.altKey,
      });
      setFieldValue(node, next);
      return;
    }
    if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      node.blur();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      const old = originals.get(node);
      if (old !== undefined && old !== node.value) setFieldValue(node, old);
      node.blur();
    }
  });
}

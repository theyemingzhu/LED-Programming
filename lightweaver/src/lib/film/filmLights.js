// The colour of every LED at any moment of a film, worked out one picture at a time and
// never against the clock, so a saved film is smooth however slow the computer is. It uses
// the same pattern renderer, Timeline and overlays as the Layout canvas.
import { PART_FADE } from './filmParts.js';
import { createPatternFrameService } from '../patternFrameIsolation.js';
import { renderIsolatedLayoutFrame } from '../../components/layout/hooks/useIsolatedLayoutFrame.js';
import { createOverlayTrails, mixOverlays, visibleOverlays } from '../overlays.js';
import { timelineStateAt } from '../timeline.js';
import { lightLines, mixFrames, resolvedGroupingForSource, stripLayerMap, timelinePreviewPlan } from '../timelinePreview.js';

const FIRST_SECOND = 8.75; // where the still previews start, well into a pattern

const blend = (a, b, k) => {
  const out = new Map();
  for (const [id, frame] of b) {
    const was = a?.get(id)?.leds || [];
    out.set(id, { ...frame, leds: Array.from(frame.leds || [], (led, i) => {
      const x = was[i]; const y = led;
      const at = key => (Number(x?.[key]) || 0) * (1 - k) + (Number(y?.[key]) || 0) * k;
      return { r: at('r'), g: at('g'), b: at('b') };
    }) });
  }
  return out;
};

/**
 * `source`     { kind: 'look', grouping } the open arrangement, resolved, or
 *              { kind: 'timeline', moments, end, parts }
 * `buildInputs(resolved, { patternId, savedLook })` is the Layout canvas's own.
 * Returns `{ frameAt(t), dispose() }`. Ask for one frame at a time.
 */
export function createFilmLights({ source, buildInputs, groupings, savedLooks = [], strips = [], hidden = {}, symmetry = null, stripCurve = null, wiringOrder = null }) {
  const showing = strips.filter(strip => !hidden[strip.id] && !strip.twinOf);
  const built = new Map();
  const services = new Map();
  // Each picture keeps a pattern service of its own, because changing patterns restarts one.
  const picture = async (key, make, t) => {
    if (!built.has(key)) {
      const made = make();
      built.set(key, { ...made, trails: createOverlayTrails(), overlays: made.resolved ? visibleOverlays(made.resolved) : [] });
    }
    const { inputs, resolved, overlays, trails } = built.get(key);
    if (services.has(key)) { const service = services.get(key); services.delete(key); services.set(key, service); }
    else {
      services.set(key, createPatternFrameService({ deadlineMs: 5000, startupMs: 15000 }));
      if (services.size > 4) { const [oldest, service] = services.entries().next().value; service.dispose(); services.delete(oldest); }
    }
    const frame = await renderIsolatedLayoutFrame({ inputs, t, previewTime: t }, services.get(key));
    if (!overlays.length) return frame;
    return mixOverlays({ baseByStrip: frame, overlays, strips: showing, t, symmetry, grouping: resolved, trails, stripCurve });
  };
  const fromSource = (from, t) => {
    const resolved = from.kind === 'comp' || from.kind === 'pattern' ? resolvedGroupingForSource(groupings, from) : null;
    const savedLook = from.kind === 'look' ? savedLooks.find(look => look.id === from.lookId) || null : null;
    const build = () => ({ resolved, inputs: buildInputs(resolved, { patternId: from.kind === 'pattern' ? from.patternId : undefined, savedLook }) });
    return { resolved, frame: picture(JSON.stringify(from), build, t) };
  };

  async function timelineAt(ms) {
    const state = timelineStateAt(source.moments, ms, { end: source.end === 'hold' ? 'hold' : 'repeat' });
    const plan = timelinePreviewPlan(source.moments, state, ms);
    if (!plan) return new Map();
    const b = fromSource(plan.b, plan.tB);
    const frameB = await b.frame;
    // The same comp on both sides of a change is one picture at two times: ask in turn.
    const frameA = plan.a ? await fromSource(plan.a, plan.tA).frame : null;
    return mixFrames(frameA, frameB, plan, b.resolved ? stripLayerMap(b.resolved, wiringOrder) : new Map(), b.resolved ? lightLines(b.resolved, wiringOrder) : null);
  }

  let busy = Promise.resolve();
  async function make(t) {
    if (source.kind !== 'timeline') return picture('look', () => ({ resolved: source.grouping, inputs: buildInputs(source.grouping) }), t + FIRST_SECOND);
    const at = Math.max(0, source.parts.findIndex(part => t < part.to));
    const part = t >= source.parts.at(-1).to ? source.parts.at(-1) : source.parts[at];
    const now = await timelineAt(part.start + (t - part.from) * 1000);
    const before = source.parts[source.parts.indexOf(part) - 1];
    if (!before || t - part.from >= PART_FADE) return now;
    const k = (t - part.from) / PART_FADE;
    return blend(await timelineAt(before.start + (t - before.from) * 1000), now, k * k * (3 - 2 * k));
  }
  return {
    frameAt(t) { const next = busy.catch(() => {}).then(() => make(t)); busy = next; return next; },
    dispose() { services.forEach(service => service.dispose()); services.clear(); built.clear(); },
  };
}


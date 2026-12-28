// Plays a grouping in the Studio preview. The preview already renders a list of
// "segments" (one per section), each a line of physical pixels. A PLAYER layer
// becomes one segment whose line runs through its strips in listed order, so
// the pattern flows from one strip into the next. A MIRROR layer renders no
// segment of its own: its pixels are "echoes" that borrow the colour of the
// pixel they mirror, in whichever segment draws that pixel. A strip with its
// own look gets its own `strip:<id>` segment, in a layer or not. Other strips
// in no layer keep the segment they had. A KALEIDOSCOPE group chains its strips
// into one line and cuts it into equal parts: part 1 is a `kaleido:<group>`
// segment, and every pixel of the other parts is an echo of it (reflected or
// repeated), like a mirror. Pass a RESOLVED grouping
// (`resolveGrouping`): a look is read as its swatch's pattern and settings.
import { flowIndexes, flowSamplePositions, flowSampleCount } from './layerFlow.js';
import { groupingLines, kaleidoscopeParts, lookWithPattern, mirrorSource, playedGrouping, playsOwnLook } from './groupings.js';
import { recolouredPreviewId } from './lookPalette.js';

const pixelKey = pixel => `${pixel.stripId}:${pixel.sourceLed}`;

// Flipped strips play the way the card plays them. The card renders a line in
// its LOGICAL order (each strip from its first LED), then copies every reversed
// run onto the LEDs back to front. A segment says the same with `playbackOrder`:
// "pixel i shows the colour rendered for pixel order[i]". So a new line keeps
// the pixels in logical order and carries each strip's flip as its own order,
// applied to the finished colours. Reordering the pixels instead would move
// index patterns but leave every x/y pattern (aurora, plasma...) unflipped.
function showsMap(segments) {
  const shows = new Map();
  for (const segment of segments) {
    const pixels = segment.pixels || [];
    const order = segment.playbackOrder;
    if (!Array.isArray(order) || order.length !== pixels.length) continue;
    order.forEach((from, index) => {
      if (pixels[index] && pixels[from] && from !== index) shows.set(pixelKey(pixels[index]), pixelKey(pixels[from]));
    });
  }
  return shows;
}

function orderFor(line, shows) {
  const at = new Map(line.map((pixel, index) => [pixelKey(pixel), index]));
  const order = line.map((pixel, index) => at.get(shows.get(pixelKey(pixel))) ?? index);
  return order.some((from, index) => from !== index) ? order : undefined;
}

// A look laid over a segment: the same way for a layer and for a single strip.
function giveLook(segment, template, look, { paletteForPattern, resolvePatternId }) {
  // The card's pattern ids are not always the preview engine's; ask which to draw.
  segment.patternId = (typeof resolvePatternId === 'function' && resolvePatternId(look.patternId)) || look.patternId;
  segment.sourcePatternId = look.patternId;
  segment.speed = look.speed;
  segment.brightness = look.brightness;
  // The swatch id says where the settings came from; the preview needs only the values.
  const { swatchId: _swatch, ...values } = look;
  segment.visualLook = { ...template.visualLook, ...values };
  const palette = typeof paletteForPattern === 'function' ? paletteForPattern(look.patternId) : null;
  if (palette) segment.palette = palette;
  // A bank pattern in other colours plays its own maths with those stops.
  if (Array.isArray(look.palette)) {
    segment.patternId = recolouredPreviewId(look.patternId, { stops: look.palette });
    segment.palette = look.palette;
  }
}

// `flows: false` plays every layer along the wire, for a preview that cannot
// follow echoes (the Patterns screen's comp tile).
export function applyGroupingToPreviewSegments(segments, stored, { paletteForPattern = null, resolvePatternId = null, flows = true } = {}) {
  // Preserve every physical pixel for streaming and overlays. An explicit
  // Clear all suppresses both the inherited section look and its effects.
  if (stored?.patternsCleared) return segments.map(segment => ({
    ...segment, patternsCleared: true, patternId: null, sourcePatternId: null, visualLook: null,
  }));
  // The segments run in wiring order, which is the order a whole-piece pattern plays in.
  const grouping = playedGrouping(stored || { layers: [] }, [...new Set(segments.flatMap(segment => (segment.pixels || []).map(pixel => pixel.stripId)))]);
  const { players, mirrors, strips: ownStrips, kaleidoscopes } = groupingLines(grouping);
  const placed = new Set();
  for (const layer of grouping?.layers || []) collectStrips(layer, placed);
  if (!placed.size && !ownStrips.length) return segments;
  // Strips with their own look leave their segment even when they sit in no layer.
  for (const { stripId } of ownStrips) placed.add(stripId);
  for (const { stripIds } of kaleidoscopes) stripIds.forEach(stripId => placed.add(stripId));

  const shows = showsMap(segments);
  const lineByStrip = new Map();
  const segmentByStrip = new Map();
  const kept = [];
  for (const segment of segments) {
    const line = segment.pixels || [];
    for (const pixel of line) {
      if (!placed.has(pixel.stripId)) continue;
      if (!lineByStrip.has(pixel.stripId)) { lineByStrip.set(pixel.stripId, []); segmentByStrip.set(pixel.stripId, segment); }
      lineByStrip.get(pixel.stripId).push(pixel);
    }
    const rest = line.filter(pixel => !placed.has(pixel.stripId));
    if (rest.length === line.length) kept.push(segment);
    else if (rest.length) kept.push({ ...segment, pixels: rest.map((pixel, index) => ({ ...pixel, index })), playbackOrder: orderFor(rest, shows) });
  }

  const lineOf = stripIds => stripIds.flatMap(stripId => lineByStrip.get(stripId) || []);
  const rendered = new Map(); // pixel -> the output segment drawing it, and which led of it
  const echoes = new Map(); // output segment -> echo entries
  const playerSegments = players.flatMap(({ layer, stripIds }) => {
    const line = lineOf(stripIds);
    const template = stripIds.map(stripId => segmentByStrip.get(stripId)).find(Boolean);
    if (!line.length || !template) return [];
    const look = playsOwnLook(layer) ? lookWithPattern(layer.look) : null;
    if (flows && layer.flow) {
      const flowed = flowSegment({ layer, line, template, look, shows, rendered, echoes, giveLookTo: segment => look && giveLook(segment, template, look, { paletteForPattern, resolvePatternId }) });
      if (flowed) return [flowed];
    }
    const segment = {
      ...template,
      id: `layer:${layer.id}`,
      label: layer.name,
      layerId: layer.id,
      run: { before: 0, length: line.length },
      pixels: line.map((pixel, index) => ({ ...pixel, index })),
      playbackOrder: orderFor(line, shows),
      echo: undefined,
    };
    if (look) giveLook(segment, template, look, { paletteForPattern, resolvePatternId });
    line.forEach((pixel, ledIndex) => rendered.set(pixelKey(pixel), { segment, ledIndex }));
    return [segment];
  });
  const stripSegments = ownStrips.flatMap(({ stripId, look }) => {
    const line = lineByStrip.get(stripId) || [];
    const template = segmentByStrip.get(stripId);
    if (!line.length || !template) return [];
    const segment = {
      ...template,
      id: `strip:${stripId}`,
      label: template.label,
      run: { before: 0, length: line.length },
      pixels: line.map((pixel, index) => ({ ...pixel, index })),
      playbackOrder: orderFor(line, shows),
      echo: undefined,
    };
    giveLook(segment, template, look, { paletteForPattern, resolvePatternId });
    line.forEach((pixel, ledIndex) => rendered.set(pixelKey(pixel), { segment, ledIndex }));
    return [segment];
  });
  // A Kaleidoscope group: its line is cut into parts; part 0 plays, the others
  // echo it. Part k of a different length stretches onto part 0 as a mirror does.
  const kaleidoscopeEchoes = [];
  const kaleidoscopeSegments = kaleidoscopes.flatMap(({ groupId, groupName, layer, stripIds, sides, reflect, look }) => {
    const line = lineOf(stripIds);
    const template = stripIds.map(stripId => segmentByStrip.get(stripId)).find(Boolean);
    const parts = kaleidoscopeParts(line.length, sides);
    if (!line.length || !template || !parts.length) return [];
    const head = line.slice(parts[0].start, parts[0].start + parts[0].count);
    // Flow first, then the fold: a flow runs through the source part and the
    // other parts copy what it shows.
    if (flows && layer.flow) {
      const flowed = flowSegment({ layer, line: head, template, look, shows, rendered, echoes, key: groupId, giveLookTo: flowSeg => look && giveLook(flowSeg, template, look, { paletteForPattern, resolvePatternId }) });
      if (flowed) { queueEchoes(groupId, parts, line, head, reflect, shows, kaleidoscopeEchoes); return [flowed]; }
    }
    const segment = {
      ...template,
      id: `kaleido:${groupId}`,
      label: groupName,
      layerId: layer.id,
      run: { before: 0, length: head.length },
      pixels: head.map((pixel, index) => ({ ...pixel, index })),
      playbackOrder: orderFor(head, shows),
      echo: undefined,
    };
    if (look) giveLook(segment, template, look, { paletteForPattern, resolvePatternId });
    head.forEach((pixel, ledIndex) => rendered.set(pixelKey(pixel), { segment, ledIndex }));
    queueEchoes(groupId, parts, line, head, reflect, shows, kaleidoscopeEchoes);
    return [segment];
  });
  for (const { pixel, from } of kaleidoscopeEchoes) {
    const hit = from && rendered.get(pixelKey(from));
    if (!hit) continue;
    if (!echoes.has(hit.segment)) echoes.set(hit.segment, []);
    echoes.get(hit.segment).push({ stripId: pixel.stripId, sourceLed: pixel.sourceLed, ledIndex: hit.ledIndex });
  }

  // A mirror copies its source's LOGICAL colours (before any flip), and then
  // its own flipped strips reverse on their LEDs, as on the card. An echo's
  // `ledIndex` therefore names the source pixel in render order; the frame
  // mapper reads it before the segment's playbackOrder moves the colours.
  for (const { stripIds, sourceStripIds, flip } of mirrors) {
    const copy = lineOf(stripIds);
    const source = lineOf(sourceStripIds);
    const position = new Map(copy.map((pixel, index) => [pixelKey(pixel), index]));
    copy.forEach(pixel => {
      const p = position.get(shows.get(pixelKey(pixel))) ?? position.get(pixelKey(pixel));
      // A flipped mirror plays from its other end: a reflection, not a copy.
      const from = source[mirrorSource(flip ? copy.length - 1 - p : p, copy.length, source.length)];
      const hit = from && rendered.get(pixelKey(from));
      if (!hit) return;
      if (!echoes.has(hit.segment)) echoes.set(hit.segment, []);
      echoes.get(hit.segment).push({ stripId: pixel.stripId, sourceLed: pixel.sourceLed, ledIndex: hit.ledIndex });
    });
  }
  for (const [segment, echo] of echoes) segment.echo = echo;
  return [...kept, ...playerSegments, ...kaleidoscopeSegments, ...stripSegments];
}

// The other parts of a Kaleidoscope group copy the source part, flipped on
// every odd part when it reflects.
function queueEchoes(_groupId, parts, line, head, reflect, shows, into) {
  parts.slice(1).forEach((part, at) => {
    const copy = line.slice(part.start, part.start + part.count);
    const flip = reflect && (at + 1) % 2 === 1;
    const position = new Map(copy.map((pixel, index) => [pixelKey(pixel), index]));
    copy.forEach(pixel => {
      const p = position.get(shows.get(pixelKey(pixel))) ?? position.get(pixelKey(pixel));
      into.push({ pixel, from: head[mirrorSource(flip ? copy.length - 1 - p : p, copy.length, head.length)] });
    });
  });
}

// A layer with a flow plays on a short VIRTUAL line (a stripId that matches no
// real strip, so the frame mapper skips it) and every real light of the layer
// is an echo of the virtual sample at its place along the flow. No playback
// order: flipping a strip must not change a spatial flow.
function flowSegment({ layer, line, template, shows, rendered, echoes, giveLookTo, key = layer.id }) {
  const where = line.map(pixel => ({ x: Number(pixel.x) || 0, y: Number(pixel.y) || 0 }));
  const samples = flowSampleCount(line.length);
  const stripId = `flow:${key}`;
  const positions = flowSamplePositions(layer.flow, where, samples);
  const segment = {
    ...template,
    id: `layer:${key}`,
    label: layer.name,
    layerId: layer.id,
    run: { before: 0, length: samples },
    pixels: positions.map((at, index) => ({ stripId, sourceLed: index, index, x: at.x, y: at.y })),
    playbackOrder: undefined,
    echo: undefined,
  };
  giveLookTo(segment);
  const indexes = flowIndexes(layer.flow, where, samples);
  const echo = line.map((pixel, at) => ({ stripId: pixel.stripId, sourceLed: pixel.sourceLed, ledIndex: indexes[at] }));
  // Anything that mirrors this layer copies the sample each light shows.
  line.forEach((pixel, at) => rendered.set(pixelKey(pixel), { segment, ledIndex: indexes[at] }));
  echoes.set(segment, echo);
  return segment;
}

function collectStrips(layer, into) {
  for (const node of layer.children) {
    if (typeof node.stripId === 'string') into.add(node.stripId);
    else collectStrips(node, into);
  }
}

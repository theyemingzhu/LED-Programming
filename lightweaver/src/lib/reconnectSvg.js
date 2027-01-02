import { isCardPlaceholderStrip } from './cardPlaceholderStrip.js';
import { isCardLinkConnected } from './cardConnectionFlow.js';
import { canReadWithoutControl, cardControlGeneration } from './cardController.js';
import { libraryVersionForPartial, verifyLibraryVersion } from './cardProjectLink.js';
import { cardProjectFingerprintVariants } from './cardProjectResolver.js';
import { installedProjectIdFromCardStatus } from './cardReadiness.js';
import { cardHoldsDesign, readKeepOwed } from './keepOnPiece.js';
import { projectCopyKind } from './projectCopyLabel.js';
import { currentInstallation, hasUnsavedChanges } from './projectLifecycle.js';
import { isTwin, physicalStrips } from './stripTwins.js';
import { wifiJoinPending } from './wifiJoinPending.js';
import { validateWiring } from './wiringModel.js';

// File.text() drops the UTF-8 marker. XML also normalises line endings.
// Keep everything else, including whitespace inside the drawing.
const svgContent = value => value.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
export function sameSvg(current, incoming) {
  return typeof current === 'string' && typeof incoming === 'string' && Boolean(current.trim())
    && (current === incoming || svgContent(current) === svgContent(incoming));
}

// Capture the same published record that Card offers to open. File selection
// and the read can each outlive a card switch, edit or account change.
export function svgImportTarget(library, link, partial) {
  const cardId = link?.card?.id;
  const status = link?.readiness;
  const installedId = installedProjectIdFromCardStatus(status);
  const session = library?.session;
  const account = session?.accountId || session?.id || session?.username;
  const record = partial && account && installedId === partial.id && isCardLinkConnected(link)
    && cardId && status?.cardId === cardId && status.bootId && status.bootId === link.validatedBootId
    && !link.missedPings && !wifiJoinPending(status.wifi)
    ? libraryVersionForPartial(library, cardId, partial) : null;
  const key = JSON.stringify([
    account, session?.status, session?.role, cardId, status?.cardId, status?.bootId, link?.validatedBootId,
    installedId, status?.projectHead, status?.projectRevision, status?.projectFingerprint,
    link?.host, link?.transport, link?.operationGeneration, link?.disconnectGeneration,
    record?.id, record?.revision, record?.hash, record?.title, record?.createdBy, record?.boundCardId, record?.boundCardRevision,
    record?.summary?.art,
  ]);
  return { key, cardId, record };
}

// A picker opened during a slow automatic lookup takes precedence even if
// cancelled. Only this in-memory set of strips is affected, never a reopen.
const fileSelections = new WeakSet();
export function chooseSvgFile(project) {
  const strips = project?.layout?.strips;
  if (strips) fileSelections.add(strips);
}

// A take and release can finish while the library is answering. Older
// cards have only the browser generation. Newer cards also report theirs.
export function svgRecoveryControl(link) {
  return { local: cardControlGeneration(link?.card?.id), reported: link?.readiness?.controller?.generation };
}

// An ID match alone can be an unsent draft. Require the installation receipt
// reverified for this physical project, including the current Studio structure.
export function canRecoverSvg(project, link, lifecycle, control = svgRecoveryControl(link)) {
  const cardId = link?.card?.id;
  const readiness = link?.readiness;
  const installation = currentInstallation(lifecycle);
  const layout = project?.layout;
  return Boolean(cardId && readiness?.knownGoodProject && readiness.commandReady && readiness.outputReady
    && !link.requiresStableRevalidation && !readiness.provisionalSetup && !readiness.safeMode
    && !readiness.productionJobId && !readiness.productionJobDigest && readiness.projectFingerprint
    && project?.origin?.kind === 'card-partial' && project.origin.cardId === cardId
    && (!project.cardBinding || (project.cardBinding.cardId === cardId
      && project.cardBinding.projectRevision === readiness.projectRevision))
    && layout?.strips?.length && !layout.svgText && !layout.layers?.length && !layout.backgroundImage
    && !fileSelections.has(layout.strips) && (layout.strips.every(isCardPlaceholderStrip) || placedArtwork(layout.strips))
    && lifecycle?.editedRevision === 0 && !hasUnsavedChanges(lifecycle) && !readKeepOwed().includes(project.id)
    // Pending claims have no new generation yet.
    && !readiness.controller?.active && !readiness.controller?.busy && canReadWithoutControl(link)
    && control.local === cardControlGeneration(cardId) && control.reported === readiness.controller?.generation
    && cardHoldsDesign({ installation, readiness, cardId, projectId: project.id })
    && cardProjectFingerprintVariants(project, readiness.capabilities).includes(installation.studioFingerprint));
}

// File import supplies its own exact SVG. Automatic recovery takes both the
// SVG and its positions from the same checked response, without opening it.
export async function readSvgConnection({ target, partial, library, current }, text) {
  const { record, cardId } = target;
  if (!record || !current()) return null;
  let remote;
  try { remote = await library.readCardProjectCandidate(record.id); }
  catch { return null; }
  if (!current() || !verifyLibraryVersion(record, remote, cardId)) return null;
  const svg = text ?? remote.document.layout?.svgText;
  const strips = reconnectSvgStrips(partial, remote.document, svg);
  if (!strips) return null;
  // The saved calibration and artboard can differ from the original SVG
  // export. Only the exact matching drawing can supply those measurements.
  const { viewBox, pxPerMm, layerOrder } = remote.document.layout;
  const box = typeof viewBox === 'string' && viewBox.trim().split(/[\s,]+/).map(Number);
  const result = { text: svg, strips };
  if (Number.isFinite(pxPerMm) && pxPerMm > 0) result.pxPerMm = pxPerMm;
  if (box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0) result.viewBox = viewBox;
  if (Array.isArray(layerOrder)) result.order = layerOrder.map(item => ({ type: item?.type, id: item?.id }));
  return result;
}

export function connectedSvgArtwork(parsed, layout, drawing) {
  if (!drawing) return parsed;
  return {
    ...parsed,
    viewBox: drawing.viewBox ?? parsed.viewBox,
    pxPerMm: drawing.pxPerMm ?? parsed.pxPerMm,
    layerOrder: recoveredSvgOrder({ ...layout, strips: drawing.strips }, parsed.layerOrder, drawing.order),
  };
}

export function recoveredSvgOrder(layout, measured, saved = []) {
  const valid = new Map([
    ['layer', new Set(measured.map(item => item.id))],
    ['strip', new Set(layout.strips.map(strip => strip.id))],
    ['group', new Set(layout.layerGroups?.map(group => group.groupId))],
  ]);
  const current = layout.layerOrder?.length ? layout.layerOrder : saved;
  const order = [];
  for (const { type, id } of [...current, ...measured]) {
    if (id && valid.get(type)?.delete(id)) order.push({ type, id });
  }
  return order;
}

// The card can omit empty GPIO rows and list its strips in wire order.
// Compare runs by their place on a wire, never by their row in the drawing.
function wiredRuns({ strips, wiring }) {
  if (!Array.isArray(wiring?.runs) || !Array.isArray(wiring.outputs)
    || wiring.outputs.some(output => !Array.isArray(output?.runIds))) return null;
  const outputs = wiring.outputs.filter(output => output.runIds.length);
  if (!outputs.length || outputs.some(output => !Number.isSafeInteger(output.pin))) return null;
  const runs = new Map();
  const covered = new Set();
  for (const run of wiring.runs) {
    const source = run?.source;
    if (!run?.id || run.type !== 'strip' || !source?.stripId || !Number.isSafeInteger(source.from)
      || !Number.isSafeInteger(source.to) || !run.physicalDirection) return null;
    runs.set(run.id, [run.id, source.stripId, source.from, source.to, run.physicalDirection, run.seamLed ?? null]);
    covered.add(source.stripId);
  }
  if (physicalStrips(strips).some(strip => !covered.has(strip.id))
    || !validateWiring({ ...wiring, outputs }, strips).ok) return null;
  return JSON.stringify(outputs.map(output => [output.pin, output.runIds.map(id => runs.get(id))]));
}

function hasPlacement(strip) {
  return Boolean(strip?.id) && !strip.generatedLayout && !isCardPlaceholderStrip(strip) && !strip.traceCheck
    && typeof strip.pathData === 'string' && /^\s*[Mm]/.test(strip.pathData)
    && Number.isFinite(strip.svgLength) && strip.svgLength > 0
    && Number.isFinite(strip.x ?? 0) && Number.isFinite(strip.y ?? 0)
    && Number.isSafeInteger(strip.pixelCount) && strip.pixelCount > 0
    && Array.isArray(strip.pixels) && strip.pixels.length === strip.pixelCount
    && strip.pixels.every(point => Number.isFinite(point?.x) && Number.isFinite(point?.y));
}

function placedArtwork(strips) {
  return strips.every(strip => hasPlacement(strip) && (isTwin(strip) || strip.calibratedFromArtwork === true
    || strip.sourceLayerId || strip.sourcePathId || strip.svgWiringLayerId));
}

function samePlacement(strip, source) {
  return source && ['twinOf', 'sourceLayerId', 'sourcePathId', 'svgWiringLayerId', 'pathData', 'svgLength', 'pixelCount']
    .every(key => (strip[key] ?? null) === (source[key] ?? null))
    && (strip.calibratedFromArtwork === true) === (source.calibratedFromArtwork === true)
    && (strip.closed ?? strip.isClosed ?? false) === (source.closed ?? source.isClosed ?? false)
    && (strip.reversed ?? false) === (source.reversed ?? false)
    && (strip.x ?? 0) === (source.x ?? 0) && (strip.y ?? 0) === (source.y ?? 0)
    && strip.pixels.every(({ x, y }, index) => source.pixels[index].x === x && source.pixels[index].y === y);
}

// Use the measured positions in their saved order, as Undo does. The
// reconstructed strip's reversed flag comes from the physical run direction
// and need not equal the drawing's Flip flag. Never flip these points twice.
function placement(strip) {
  return {
    pathData: strip.pathData, svgLength: strip.svgLength, x: strip.x ?? 0, y: strip.y ?? 0,
    closed: (strip.closed ?? strip.isClosed) === true,
    sourceLayerId: strip.sourceLayerId ?? null, sourcePathId: strip.sourcePathId ?? null,
    calibratedFromArtwork: true,
    pixels: strip.pixels.map(({ x, y }, index) => ({ x, y, index })),
  };
}

// The caller verifies the library record and the live selection. Only
// positions can cross from that document. No partial matches or size guesses.
export function reconnectSvgStrips(partial, saved, svgText) {
  const cardId = partial?.origin?.cardId;
  if (!cardId || projectCopyKind(partial) !== 'card-partial' || !partial.id || partial.id !== saved?.id
    || (partial.cardBinding && partial.cardBinding.cardId !== cardId)
    || (saved.cardBinding && saved.cardBinding.cardId !== cardId)
    || (saved.origin?.cardId && saved.origin.cardId !== cardId)
    || !sameSvg(saved.layout?.svgText, svgText)) return null;
  const current = partial.layout?.strips;
  const drawing = saved.layout.strips;
  if (!Array.isArray(current) || !current.length || !Array.isArray(drawing) || !placedArtwork(drawing)) return null;
  const placeholders = current.every(isCardPlaceholderStrip);
  if (!placeholders && !placedArtwork(current)) return null;
  const sources = new Map(current.map(strip => [strip.id, strip]));
  const paths = new Map(drawing.map(strip => [strip.id, strip]));
  const physical = physicalStrips(current);
  if (!physical.length || sources.size !== current.length || paths.size !== drawing.length || physicalStrips(drawing).length !== physical.length
    || physical.some(strip => isTwin(paths.get(strip.id)) || paths.get(strip.id)?.pixelCount !== strip.pixelCount)) return null;
  const route = wiredRuns(partial.layout);
  if (!route || route !== wiredRuns(saved.layout)) return null;
  const twins = drawing.filter(isTwin);
  for (const twin of twins) {
    const source = sources.get(twin.twinOf);
    if (!source || isTwin(source) || source.pixelCount !== twin.pixelCount) return null;
  }
  if (!placeholders) {
    return current.length === drawing.length && current.every(strip => samePlacement(strip, paths.get(strip.id))) ? current : null;
  }
  const result = current.map(strip => ({ ...strip, ...placement(paths.get(strip.id)) }));
  for (const twin of twins) {
    const source = sources.get(twin.twinOf);
    result.push({
      id: twin.id, name: twin.name, twinOf: twin.twinOf, pixelCount: source.pixelCount,
      color: source.color, reversed: twin.reversed === true, ...placement(twin),
    });
  }
  return result;
}

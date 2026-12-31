// Firmware gives an installed look ID precedence over a compiled pattern.
// These procedural IDs play without an installed recipe or a stand-in.
// Keep them separate from looks: they are never a mood or a resume record.
import { supportsExactCardWrites } from './cardExactWrites.js';
import { wifiJoinPending } from './wifiJoinPending.js';

const names = { aurora: 'Aurora', fire: 'Fire', ocean: 'Ocean', plasma: 'Plasma', ripple: 'Ripple', 'warm-fade': 'Warm Fade' };
const key = value => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
const project = report => report?.projectId || report?.piece?.id;
const supports = (report, id) => id !== 'warm-fade' || report.capabilities?.warmFade === 1;

// The bank is the versioned capability. Require the exact delivery and
// inventory contracts verified on build 3500, and the same release throughout.
function livePatternReady(report) {
  return report?.app === 'Lightweaver' && report.ok !== false && supportsExactCardWrites(report)
    && report.capabilities.patternBank === 4 && Number.isSafeInteger(report.buildNumber) && report.buildNumber >= 3500
    && !!report.firmwareVersion && !!report.buildId && /^lw-[a-f0-9]{12}$/.test(report.cardId) && !!report.bootId
    && !!project(report) && (!report.piece?.id || report.piece.id === project(report))
    && Number.isSafeInteger(report.projectRevision) && report.projectRevision >= 0 && !!report.projectFingerprint
    && report.knownGoodProject === true && report.configValid === true && report.provisionalSetup === false
    && report.commandReady === true && report.outputReady === true && report.playbackReady === true
    && report.safeMode === false && !report.wiringProbation?.active && !wifiJoinPending(report.wifi);
}

export function livePatternCandidate(status, patterns, zones) {
  const entries = patterns?.patterns;
  return livePatternReady(status) && Array.isArray(entries) && entries.length > 0
    && entries.every(look => typeof look?.id === 'string' && key(look.id)
      && typeof look.label === 'string' && key(look.label))
    && new Set(entries.map(look => key(look.id))).size === entries.length
    && [patterns, zones].every(read => read && read.ok !== false
      && (read.cardId === undefined || read.cardId === status.cardId)
      && (read.bootId === undefined || read.bootId === status.bootId))
    && Array.isArray(zones.zones) && zones.zones.length > 0 && zones.blackout === false
    && zones.zones.every(zone => zone?.id && !zone.blackout)
    && typeof patterns.currentId === 'string' && patterns.currentId === status.currentPatternId
    && status.currentLookId === status.currentPatternId;
}

export function sameLiveProject(piece, report, choice) {
  return livePatternReady(report) && supports(report, choice?.livePatternId)
    && report.cardId === piece.cardId && report.bootId === piece.bootId
    && report.firmwareVersion === piece.firmwareVersion && report.buildNumber === piece.firmwareBuild
    && report.buildId === piece.buildId && project(report) === piece.projectId
    && report.projectRevision === piece.projectRevision && report.projectFingerprint === piece.projectFingerprint;
}

// A token belongs to this discovery and only to these linked installations.
// A new discovery, partial selection or changed target retires the buttons.
const membership = pieces => JSON.stringify(pieces.map(piece => [
  piece.artworkId, piece.cardId, piece.host, piece.bootId, piece.projectId, piece.projectRevision,
  piece.projectFingerprint, piece.projectHead, piece.buildId,
]).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));

export function availableLivePatterns(pieces) {
  const group = pieces[0]?.liveGroup;
  return group && pieces.every(piece => piece.reachable && piece.liveGroup === group && !piece.blackout)
    && group.members === membership(pieces) ? group.choices : [];
}

export async function checkLivePatterns(pieces, readInfo) {
  const first = pieces[0];
  if (pieces.length < 2 || new Set(pieces.map(p => p.cardId)).size !== pieces.length
    || new Set(pieces.map(p => p.artworkId)).size !== pieces.length
    || !pieces.every(p => p.reachable && p.firmwareVersion && !p.blackout && !p.lookConflict
      && p.firmwareVersion === first.firmwareVersion && p.buildId === first.buildId && p.firmwareBuild === first.firmwareBuild)) return null;
  const taken = new Set(pieces.flatMap(p => p.looks.flatMap(look => [key(look.id), key(look.name)])));
  const choices = Object.entries(names)
    .filter(([id, name]) => !taken.has(id) && !taken.has(key(name)) && pieces.every(piece => supports(piece, id)))
    .map(([livePatternId, name]) => Object.freeze({ kind: 'look', key: key(name), name, livePatternId, onAll: true, missing: [] }));
  if (!choices.length) return null;
  // /api/status does not carry the installed count. A short /api/patterns
  // reply could hide the exact ID of an installed look with different colors.
  const verified = await Promise.all(pieces.map(async piece => {
    try {
      const info = await readInfo(piece);
      return sameLiveProject(piece, info) && info.lookCount === piece.looks.length ? info.capabilities : null;
    } catch { return null; }
  }));
  if (!verified.every(Boolean)) return null;
  const common = choices.filter(choice => verified.every(capabilities => supports({ capabilities }, choice.livePatternId)));
  return common.length ? { members: membership(pieces), choices: common } : null;
}

export function activeLivePattern(piece) {
  return piece?.liveGroup?.choices.find(choice => choice.livePatternId === piece.currentLookId);
}

// A fresh read can omit live choices while the card still reports a built-in.
// Only an exact installed ID takes precedence and can be restored by a mood.
export function livePatternBlocksMood(piece) {
  const id = piece?.currentLookId;
  return piece?.reachable === true && typeof id === 'string' && Object.hasOwn(names, id)
    && !piece.looks?.some(look => look.id === id);
}

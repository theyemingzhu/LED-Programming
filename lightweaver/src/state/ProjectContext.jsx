import { retainCardPhysicalVerification } from '../lib/cardVerificationRetention.js';
import { createContext, useContext, useState, useCallback, useEffect, useLayoutEffect, useRef, useMemo, useReducer, useSyncExternalStore } from 'react';
import { useWled } from '../hooks/useWled.js';
import { useUsbLed } from '../hooks/useUsbLed.js';
import { samplePath } from '../lib/mapper.js';
import { normalizeStripPixelCount, shouldRebuildStripPixels } from '../lib/stripPixels.js';
import {
  createDefaultProject,
  isNewLayoutEmpty,
  DEFAULT_SYM_SETTINGS,
  defaultStandaloneController,
  migrateProject,
  normalizeCardBinding,
  PROJECT_VERSION,
  resolveStartupProject,
  sidesMirroredPatternFields,
  symmetryLayoutFields,
  groupingsLayoutFields,
} from '../lib/projectModel.js';
import { defaultPortRoles, normalizePortRoles } from '../lib/portRoles.js';
import { easeCrossfade } from '../lib/motionSmoothing.js';
import { PATTERNS } from '../lib/patterns-library.js';
import { createDefaultPatchBoard, normalizePatchBoard } from '../lib/patchBoard.js';
import { compileProjectWiring } from '../lib/projectWiring.js';
import { deriveSectionTargets, normalizeSectionVisualLook } from '../lib/sectionLookModel.js';
import { invalidateWiringVerification, makeDefaultWiring, migrateWiring, physicalChangeKindForCompatField, prepareWiringForPhysicalEdit, reconcileWiringToStrips, standaloneControllerPhysicalChangeKind, updateWiring as mutateWiring } from '../lib/wiringModel.js';
import {
  createLayoutState,
  createLayoutHistory,
  layoutReducer,
  layoutActions,
  makeLayoutSnapshot,
  applyLayoutSnapshot,
  LAYOUT_HISTORY_LIMIT,
} from './layoutReducer.js';
import { isTwin, physicalStrips } from '../lib/stripTwins.js';
import { normalizeSymmetry, removeStripsFromSymmetry } from '../lib/pieceSymmetry.js';
import { groupingsForProject } from '../lib/groupings.js';
import { resolveRotaryInputAction, selectFreshUsbRotaryEvents } from '../lib/usbRotaryInput.js';
import {
  clearAutosaveQuarantine,
  createProjectLibraryRecord,
  deferAutosaveForSavedLibraryRestore,
  listProjectLibraryRecords,
  readActiveProjectLibraryRecordId,
  saveProjectLibraryRecord,
  quarantineAutosavePayload,
  readAutosaveQuarantine,
  readOnlineCardHandoffDraft,
  writeOnlineCardHandoffDraft,
  readProjectLifecycleRecord,
  readPreferredStartupProject,
  readRestorableProjectJson,
  writeProjectLifecycleRecord,
  writeRestorableProjectJsonWithBackup,
} from '../lib/projectStorage.js';
import {
  createProjectLifecycle,
  currentInstallation,
  hasUnsavedChanges,
  lifecycleForRestoredProject,
  lifecycleLabel,
  lifecycleRecordFromState,
  markEdited,
  markInstalled,
  markPersisted,
  markRestored,
  repositoryPersistenceMarker,
  reverifyInstallation,
  replaceProjectLifecycle,
  replaceProjectSafely,
} from '../lib/projectLifecycle.js';
import { studioFingerprintForCard, studioFingerprintsForCard, cardWiringCapabilities, cardWiringLimits } from '../lib/cardCapabilityEvidence.js';
import { useCardTableLimits } from '../lib/useCardTableLimits.js';
import { getCardLinkState, subscribeCardLink } from '../lib/cardLink.js';
import { useStudioFingerprintReader } from '../hooks/useStudioFingerprints.js';
import { ensureLibraryRecordFor, rememberCardProject } from '../lib/cardProjectMemory.js';
import { isPassivePickerView, matchingPickupRecords } from '../lib/cardPickup.js';
import { readKeepOwed } from '../lib/keepOnPiece.js';
import { confirmCardStudioDraft, writeCardStudioDraft } from '../lib/cardStudioDraft.js';
import { stagePatternEditHandoff } from '../lib/patternEditSession.js';
import { saveAutosaveProjectSnapshot } from '../lib/projectAutosaveRepository.js';
import { applyExpressionScenesUpdate } from '../lib/sceneExpressionProject.js';
import { migrateRunSectionReferences } from '../lib/sectionRunConversion.js';
import { embedCustomPatterns, restoreEmbeddedCustomPatterns } from '../lib/embeddedCustomPatterns.js';
import {
  addDesignedLook, designedLooksProjectFields, normalizeDesignedLooks, removeDesignedLook,
  renameDesignedLook, replaceDesignedLook,
} from '../lib/designedLooks.js';

const LS_AUTOSAVE_KEY = 'lw_autosave_v3';
const LS_AUTOSAVE_BACKUP_KEY = 'lw_autosave_v3_backup';
const LS_AUTOSAVE_LEGACY_KEY = 'lw_autosave_v1';
const LS_LAYOUT_LEGACY_KEY = 'lw-layout-autosave';

const ProjectContext = createContext(null);

function restoreStripPixels(strips = []) {
  if (typeof document === 'undefined') return strips;
  return strips.map(strip => {
    if (!shouldRebuildStripPixels(strip)) return strip;
    const pathEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    pathEl.setAttribute('d', strip.pathData);
    let pixels = samplePath(pathEl, normalizeStripPixelCount(strip));
    if (strip.reversed) pixels = pixels.slice().reverse();
    const dx = strip.x || 0;
    const dy = strip.y || 0;
    if (dx || dy) pixels = pixels.map(pixel => ({ ...pixel, x: pixel.x + dx, y: pixel.y + dy }));
    return { ...strip, pixelCount: normalizeStripPixelCount(strip), pixels };
  });
}

// ── Layout slice reducer (state consolidation) ────────────────────────────
// The layout slice lives in a useReducer so undo/redo is a single snapshot
// stack shared across strip + patch-board edits. `_history` rides on the same
// state object; makeLayoutSnapshot ignores it (it picks named fields) and the
// undo/redo/reset handlers overwrite it explicitly.

// Rebuild a single strip's pixels when applying a snapshot (DOM-backed sampler).
function rebuildSnapshotStrip(strip) {
  const [rebuilt] = restoreStripPixels([strip]);
  return rebuilt;
}

function pushSnapshotStack(stack, snapshot) {
  const next = [...stack, snapshot];
  return next.length > LAYOUT_HISTORY_LIMIT ? next.slice(next.length - LAYOUT_HISTORY_LIMIT) : next;
}

function makeInitialLayoutState(layout) {
  return {
    ...createLayoutState({
      strips: layout.strips,
      starterPending: layout.starterPending,
      layers: layout.layers,
      layerGroups: layout.layerGroups,
      groupings: layout.groupings,
      symmetry: layout.symmetry,
      symmetryOfferDismissed: layout.symmetryOfferDismissed,
      sectionFamilies: layout.sectionFamilies,
      layerOrder: layout.layerOrder,
      woodStack: layout.woodStack,
      editCounts: layout.editCounts,
      stripCountOverrides: layout.stripCountOverrides,
      stripDensities: layout.stripDensities,
      hidden: layout.hidden || {},
      projectWarnings: layout.projectWarnings || [],
      svgText: layout.svgText ?? null,
      viewBox: layout.viewBox || '0 0 640 400',
      density: layout.density,
      pxPerMm: layout.pxPerMm,
      patchBoard: normalizePatchBoard(layout.patchBoard, layout.strips),
    }),
    wiring: migrateWiring(layout.wiring, layout.strips, layout.patchBoard),
    _history: createLayoutHistory(),
  };
}

// Every path that installs a wiring next to its strips passes through here, so
// the plan can never leave a strip unaddressed or point at one that is gone.
const wholeWiring = (wiring, strips) => (
  wiring && typeof wiring === 'object' ? reconcileWiringToStrips(wiring, strips) : wiring
);
const sameWiring = (a, b) => a === b || (a && b && JSON.stringify(a) === JSON.stringify(b));

function layoutRootReducer(state, action) {
  const physicalChangeKinds = {
    'layout/addStrip': 'geometry',
    'layout/addStrips': 'geometry',
    'layout/removeStrip': 'geometry',
    'layout/removeStrips': 'geometry',
    'layout/reverseStrip': 'direction',
    'layout/duplicateStrip': 'geometry',
    'layout/mergeStrips': 'route',
    'layout/updateStrip': 'geometry',
    'layout/setStripOffset': 'geometry',
    'layout/setStripCountOverrides': 'led-count',
    'layout/setArtwork': 'geometry',
    'layout/deleteLayer': 'geometry',
    'layout/setDensity': 'led-count',
    'layout/setScale': 'geometry',
    'layout/calibrate': 'geometry',
    'layout/updatePatchBoard': 'route',
    'layout/replaceGeometry': 'geometry',
  };
  let physicalChangeKind = action.changeKind ||
    (action.type === 'compat/set' ? physicalChangeKindForCompatField(action.field) : physicalChangeKinds[action.type]);
  // A twin is only a drawing: moving, turning or naming one, or adding one,
  // changes no wiring, so it must not unlock or unverify the physical plan.
  if (action.type === 'compat/set' && action.field === 'strips' && physicalChangeKind === 'geometry') {
    const before = physicalStrips(state.strips);
    const afterAll = typeof action.value === 'function' ? action.value(state.strips) : action.value;
    const after = physicalStrips(afterAll);
    if (Array.isArray(before) && Array.isArray(after) && before.length === after.length
      && before.every((strip, index) => strip === after[index])
      && (state.strips.some(isTwin) || (afterAll || []).some(isTwin))) physicalChangeKind = null;
  }
  const boundary = prepareWiringForPhysicalEdit(state.wiring, { kind: physicalChangeKind, runIds: action.runIds });
  if (!boundary.ok) return state;
  const finishMutation = next => {
    const stripsChanged = next.strips !== state.strips;
    const boundaryWiring = stripsChanged
      ? reconcileWiringToStrips(boundary.wiring, physicalStrips(next.strips))
      : boundary.wiring;
    // prepareWiringForPhysicalEdit hands back a fresh copy every time; only a
    // real change should make a new state.
    const withWiring = !sameWiring(boundaryWiring, state.wiring) ? { ...next, wiring: boundaryWiring } : next;
    const withBoardOnly = stripsChanged
      ? { ...withWiring, patchBoard: normalizePatchBoard(withWiring.patchBoard, physicalStrips(withWiring.strips)) }
      : withWiring;
    // Whatever path removed a strip (delete, merge, split, replace), its id
    // leaves its side here. A side left empty stays (the owner can refill it).
    const liveIds = new Set(physicalStrips(withBoardOnly.strips).map(strip => strip.id));
    const withBoard = stripsChanged
      && (withBoardOnly.symmetry?.sides || []).some(side => side.stripIds.some(id => !liveIds.has(id)))
      ? { ...withBoardOnly, symmetry: normalizeSymmetry(withBoardOnly.symmetry, withBoardOnly.strips) }
      : withBoardOnly;
    return physicalChangeKind ? { ...withBoard, starterPending: false } : withBoard;
  };
  switch (action.type) {
    // Compat setter — mirrors a single useState field; never records history.
    case 'compat/set': {
      const current = state[action.field];
      const value = typeof action.value === 'function' ? action.value(current) : action.value;
      if (value === current) return state;
      return finishMutation({ ...state, [action.field]: value });
    }
    // Snapshot current state as one undo entry (called before a mutation).
    case 'layout/pushHistory':
      return {
        ...state,
        _history: { past: pushSnapshotStack(state._history.past, { ...makeLayoutSnapshot(state), wiring: state.wiring }), future: [] },
      };
    // Layer groupings edit with an explicit value (the useGroupings hook works
    // the new record out itself, because the panel's change callbacks have side
    // effects and must not run inside a reducer). One action is one undo step:
    // the snapshot is taken here, before the change, so Undo steps through
    // layers with every other layout edit. A value that saves the same as what
    // the project already holds does nothing and records nothing.
    case 'layout/updateGroupings': {
      const stored = groupingsForProject(action.value, state.strips) || null;
      const before = groupingsForProject(state.groupings, state.strips) || null;
      if (JSON.stringify(stored) === JSON.stringify(before)) return state;
      const next = { ...state, groupings: stored };
      return action.history === false
        ? next
        : {
          ...next,
          _history: { past: pushSnapshotStack(state._history.past, { ...makeLayoutSnapshot(state), wiring: state.wiring }), future: [] },
        };
    }
    // Patch-board edit (mutating callback over a normalized board copy).
    case 'layout/updatePatchBoard': {
      const board = normalizePatchBoard(state.patchBoard, state.strips);
      action.mutate(board);
      return finishMutation({ ...state, patchBoard: normalizePatchBoard(board, state.strips) });
    }
    case 'layout/setWiring':
      return { ...state, wiring: action.wiring };
    case 'layout/mapArtworkStrips': {
      if (action.artwork && state.strips !== action.originalStrips) return state;
      const snapshot = { ...makeLayoutSnapshot(state), wiring: state.wiring };
      const next = {
        ...state,
        ...action.artwork,
        strips: action.strips,
        nextStripSeq: action.strips.reduce((sequence, strip) => {
          const match = /^strip-(\d+)$/.exec(strip.id);
          return match ? Math.max(sequence, Number(match[1]) + 1) : sequence;
        }, state.nextStripSeq),
        patchBoard: action.replace ? createDefaultPatchBoard(action.strips) : state.patchBoard,
        ...(action.replace ? { layerGroups: state.layerGroups.filter(group => group.type !== 'strip'), sectionFamilies: [], symmetry: null, groupings: null } : {}),
        starterPending: false,
      };
      return {
        ...finishMutation(next),
        wiring: wholeWiring(action.wiring, next.strips),
        // An import that wires itself is one step for Undo: the import already recorded it.
        _history: action.history === false ? state._history : { past: pushSnapshotStack(state._history.past, snapshot), future: [] },
      };
    }
    case 'layout/convertRunSections': {
      const result = action.result;
      const snapshot = { ...makeLayoutSnapshot(state), strips: state.strips, wiring: state.wiring, runConversion: {
        identityMap: result.identityMap, patchIdentityMap: result.patchIdentityMap,
      } };
      return {
        ...state,
        strips: result.strips, wiring: wholeWiring(result.wiring, result.strips), patchBoard: result.patchBoard,
        layerGroups: result.layerGroups, sectionFamilies: result.sectionFamilies,
        // Separating a strip retires its id; it leaves its side.
        symmetry: removeStripsFromSymmetry(state.symmetry || null, Object.keys(result.identityMap || {})),
        stripDensities: result.stripDensities, stripCountOverrides: result.stripCountOverrides,
        hidden: result.hidden, layerOrder: result.layerOrder,
        _history: { past: pushSnapshotStack(state._history.past, snapshot), future: [] },
      };
    }
    case 'layout/replaceGeometry': {
      const snapshot = { ...makeLayoutSnapshot(state), wiring: state.wiring };
      return {
        ...state,
        strips: action.strips,
        starterPending: false,
        hidden: {},
        editCounts: {},
        stripCountOverrides: {},
        stripDensities: {},
        layerGroups: [],
        groupings: null,
        symmetry: null,
        sectionFamilies: [],
        layerOrder: [],
        woodStack: null,
        patchBoard: action.patchBoard,
        wiring: wholeWiring(action.wiring, action.strips),
        selection: { kind: 'none', ids: [], entries: [], name: '' },
        nextStripSeq: action.nextStripSeq,
        _history: {
          past: pushSnapshotStack(state._history.past, snapshot),
          future: [],
        },
      };
    }
    case 'layout/undo': {
      if (!state._history.past.length) return state;
      const past = state._history.past.slice();
      const snap = past.pop();
      const future = pushSnapshotStack(state._history.future, { ...makeLayoutSnapshot(state), wiring: state.wiring,
        ...(snap.runConversion ? { runConversion: snap.runConversion } : {}),
      });
      const applied = applyLayoutSnapshot(state, snap, rebuildSnapshotStrip);
      return { ...applied, wiring: wholeWiring(snap.wiring || state.wiring, applied.strips), _history: { past, future } };
    }
    case 'layout/redo': {
      if (!state._history.future.length) return state;
      const future = state._history.future.slice();
      const snap = future.pop();
      const past = pushSnapshotStack(state._history.past, { ...makeLayoutSnapshot(state), wiring: state.wiring,
        ...(snap.runConversion ? { runConversion: snap.runConversion } : {}),
      });
      const applied = applyLayoutSnapshot(state, snap, rebuildSnapshotStrip);
      return { ...applied, wiring: wholeWiring(snap.wiring || state.wiring, applied.strips), _history: { past, future } };
    }
    // Load a project: reset the slice AND clear history (not undoable back).
    case 'layout/reset': {
      const created = createLayoutState(action.init);
      return { ...created, wiring: wholeWiring(action.init.wiring, created.strips), _history: createLayoutHistory() };
    }
    // Selection + any structured layout action flow through the pure reducer
    // (selection actions never create undo entries).
    default:
      return finishMutation(layoutReducer(state, action));
  }
}

function projectLifecycleReducer(state, action) {
  if (action.type === 'edited') return markEdited(state);
  if (action.type === 'persisted') {
    if (Number.isSafeInteger(action.generation) && action.generation !== state.generation) return state;
    return markPersisted(state, action.destination, action.revision);
  }
  if (action.type === 'installed') return markInstalled(state, action.installation);
  if (action.type === 'reverified') return reverifyInstallation(state, action.evidence);
  if (action.type === 'replaced') return replaceProjectLifecycle(state);
  if (action.type === 'boot') return action.lifecycle;
  return state;
}

// ── Interpolate automation lane value at a given time ─────────────────────
export function sampleLane(lane, t) {
  const keys = lane.keys;
  if (!keys || keys.length === 0) return 0;
  if (t <= keys[0][0]) return keys[0][1];
  if (t >= keys[keys.length - 1][0]) return keys[keys.length - 1][1];
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i][0]) {
      const [t0, v0] = keys[i - 1];
      const [t1, v1] = keys[i];
      const f = (t - t0) / (t1 - t0);
      return v0 + (v1 - v0) * f;
    }
  }
  return 0;
}

// ── Resolve active pattern + blend from playhead ──────────────────────────
export function resolveTimelinePlayback(playhead, clips, transitions) {
  const track0Clips = clips.filter(c => (c.track ?? 0) === 0 && (!c.target || c.target === 'all'));
  const active = track0Clips.find(c => playhead >= c.start && playhead <= c.end) || null;
  const trans  = transitions.find(t => playhead >= t.start && playhead <= t.end) || null;

  const rawBlend = trans && trans.end > trans.start
    ? Math.max(0, Math.min(1, (playhead - trans.start) / (trans.end - trans.start)))
    : 0;
  const blend = trans ? easeCrossfade(rawBlend, trans.curve || 'linear') : 0;
  const nextClip = trans ? clips.find(c => c.id === trans.clipB && (!c.target || c.target === 'all')) : null;

  return {
    patternId:      active?.patternId || null,
    blendPatternId: nextClip?.patternId || null,
    blendAmount:    blend,
    transType:      trans?.type || null,
    transCurve:     trans?.curve || 'linear',
  };
}

export function resolveTimelineTargets(playhead, clips, strips = []) {
  const active = clips
    .filter(c => playhead >= c.start && playhead <= c.end)
    .sort((a, b) => (a.track ?? 0) - (b.track ?? 0) || a.start - b.start);
  const globalClip = active.find(c => (c.track ?? 0) === 0 || c.target === 'all') || null;
  const byStripId = {};
  for (const clip of active) {
    if (!clip.target || clip.target === 'all') continue;
    if (clip.target === 'strip-group' && clip.group) {
      for (const strip of strips) {
        if (strip.group === clip.group || strip.layerName === clip.group || strip.name === clip.group) {
          byStripId[strip.id] = clip.patternId;
        }
      }
      continue;
    }
    byStripId[clip.target] = clip.patternId;
  }
  return { globalClip, byStripId };
}

export function ProjectProvider({ children, repository = null, initialProjectEnvelope = null, cardDraft = null, restoreOnlineCardHandoff = false, autosaveEnabled = true }) {
  const defaults = createDefaultProject();
  const projectSnapshotContributorsRef = useRef(new Set());
  const repositoryHeadRef = useRef(null);
  const repositoryQueueRef = useRef(Promise.resolve());
  const replacementFocusRef = useRef(null);
  const replacementResolutionRef = useRef(null);
  const keepEditingRef = useRef(null);
  const replacementDialogRef = useRef(null);
  const replacementBackdropRef = useRef(null);
  const [pendingReplacement, setPendingReplacement] = useState(null);

  const dismissReplacement = useCallback((replace) => {
    const resolve = replacementResolutionRef.current;
    replacementResolutionRef.current = null;
    setPendingReplacement(null);
    resolve?.(replace === true);
    window.requestAnimationFrame(() => replacementFocusRef.current?.focus?.());
  }, []);

  const requestReplacementConfirmation = useCallback(({ currentName, incomingName }) => {
    replacementResolutionRef.current?.(false);
    replacementFocusRef.current = document.activeElement;
    setPendingReplacement({
      currentName: String(currentName || 'Untitled Project'),
      incomingName: String(incomingName || 'Untitled Project'),
    });
    return new Promise(resolve => { replacementResolutionRef.current = resolve; });
  }, []);

  // The first visible replacement prompt must already own the keyboard.
  // A file read can finish between frames, before a passive effect runs.
  useLayoutEffect(() => {
    if (!pendingReplacement) return undefined;
    keepEditingRef.current?.focus();
    const backdrop = replacementBackdropRef.current;
    const background = [...(backdrop?.parentElement?.children || [])]
      .filter(element => element !== backdrop)
      .map(element => ({
        element,
        inert: element.inert,
        ariaHidden: element.getAttribute('aria-hidden'),
      }));
    for (const { element } of background) {
      element.inert = true;
      element.setAttribute('aria-hidden', 'true');
    }
    const onKeyDown = event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        dismissReplacement(false);
        return;
      }
      if (event.key !== 'Tab') return;
      const controls = [...(replacementDialogRef.current?.querySelectorAll(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ) || [])].filter(element => !element.hidden);
      if (!controls.length) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && (document.activeElement === first || !replacementDialogRef.current?.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !replacementDialogRef.current?.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      for (const { element, inert, ariaHidden } of background) {
        element.inert = inert;
        if (ariaHidden === null) element.removeAttribute('aria-hidden');
        else element.setAttribute('aria-hidden', ariaHidden);
      }
    };
  }, [dismissReplacement, pendingReplacement]);

  useEffect(() => () => replacementResolutionRef.current?.(false), []);

  // ── Layout (single reducer over the whole slice; undo/redo is one shared
  //    snapshot stack across strip + patch-board edits) ────────────────────
  const [layout, dispatchLayout] = useReducer(layoutRootReducer, defaults.layout, makeInitialLayoutState);
  const [projectRevision,   setProjectRevision]   = useState(0);
  const [confirmedCardLook, setConfirmedCardLook] = useState(null);
  const projectLifecycleRef = useRef(null);
  if (!projectLifecycleRef.current) projectLifecycleRef.current = createProjectLifecycle();
  const [projectLifecycle, dispatchProjectLifecycleState] = useReducer(
    projectLifecycleReducer,
    projectLifecycleRef.current,
  );
  const dispatchProjectLifecycle = useCallback(action => {
    const next = projectLifecycleReducer(projectLifecycleRef.current, action);
    projectLifecycleRef.current = next;
    dispatchProjectLifecycleState(action);
    return next;
  }, []);
  const projectFingerprintRef = useRef('');
  const svgRecoveryRef = useRef(null);
  // A non-edit belongs to the render that applies it. A flag waiting for
  // the next different document would swallow the user's first edit after
  // reopening a byte-identical project or committing unchanged metadata.
  const [baselineRevision, commitBaseline] = useReducer(value => value + 1, 0);
  const observedBaselineRef = useRef(0);

  // Live values read straight off the reducer state.
  const {
    strips: allStrips,
    viewBox,
    svgText,
    hidden,
    projectWarnings,
    layers: layoutLayers,
    density: layoutDensity,
    pxPerMm: layoutPxPerMm,
    editCounts: layoutEditCounts,
    stripCountOverrides: layoutStripCountOverrides,
    stripDensities: layoutStripDensities,
    layerGroups: layoutLayerGroups,
    groupings: layoutGroupings,
    symmetry: layoutSymmetry,
    symmetryOfferDismissed: layoutSymmetryOfferDismissed,
    sectionFamilies,
    layerOrder: layoutLayerOrder,
    woodStack,
    patchBoard,
    wiring,
    starterPending,
    selection,
  } = layout;

  // `strips` is the hardware: twins (strips that only mirror another strip's
  // drawing) are left out, so every count, wiring list, export and card write
  // that reads it ignores them. Anything that DRAWS the piece reads `allStrips`
  // and paints the twins with their source's light (lib/stripTwins.js, twinRuns).
  // The same array when there are no twins, so old projects change nothing.
  const strips = useMemo(() => physicalStrips(allStrips), [allStrips]);
  // The starter's preview strips are not part of the layout until the maker
  // adds lights. Renaming the project alone must not make it installable.
  const previewOnly = starterPending && !svgText && !layoutLayers.length && !wiring.locked;
  const layoutHasLights = !previewOnly && strips.some(strip => Number(strip.pixelCount) > 0);

  // Compat setters — same signatures as the old useState setters (value or
  // updater fn) so every existing screen keeps compiling unchanged.
  const setLayoutField = useCallback((field, value) => dispatchLayout({ type: 'compat/set', field, value }), []);
  const setStrips            = useCallback(value => setLayoutField('strips', value), [setLayoutField]);
  const setViewBox           = useCallback(value => setLayoutField('viewBox', value), [setLayoutField]);
  const setSvgText           = useCallback(value => setLayoutField('svgText', value), [setLayoutField]);
  const setHidden            = useCallback(value => setLayoutField('hidden', value), [setLayoutField]);
  const setLayoutLayers      = useCallback(value => setLayoutField('layers', value), [setLayoutField]);
  const setLayoutDensity     = useCallback(value => setLayoutField('density', value), [setLayoutField]);
  const setLayoutPxPerMm     = useCallback(value => setLayoutField('pxPerMm', value), [setLayoutField]);
  const setLayoutEditCounts  = useCallback(value => setLayoutField('editCounts', value), [setLayoutField]);
  const setLayoutStripCountOverrides = useCallback(value => setLayoutField('stripCountOverrides', value), [setLayoutField]);
  const setLayoutStripDensities = useCallback(value => setLayoutField('stripDensities', value), [setLayoutField]);
  const setLayoutLayerGroups = useCallback(value => setLayoutField('layerGroups', value), [setLayoutField]);
  // Layer groupings: the raw record, or null when it carries no choice
  // (lib/groupings.js). Like the others this does NOT record history; the
  // useGroupings hook pushes history first, one step per change.
  const setLayoutGroupings = useCallback(value => setLayoutField('groupings', value), [setLayoutField]);
  // One call is one Undo step; `history: false` is for adopting an old value.
  const updateLayoutGroupings = useCallback((value, { history = true } = {}) => (
    dispatchLayout({ type: 'layout/updateGroupings', value, history })
  ), []);
  // Symmetry: pass the whole value, null (None), or an updater. Normalized
  // here. Like the other compat setters this does NOT record history; call
  // pushLayoutHistory() first when the edit should be undoable.
  const setLayoutSymmetry     = useCallback(value => setLayoutField(
    'symmetry',
    typeof value === 'function'
      ? current => normalizeSymmetry(value(current))
      : normalizeSymmetry(value),
  ), [setLayoutField]);
  const setLayoutSymmetryOfferDismissed = useCallback(value => setLayoutField('symmetryOfferDismissed', value === true), [setLayoutField]);
  const setSectionFamilies    = useCallback(value => setLayoutField('sectionFamilies', value), [setLayoutField]);
  const setWoodStack          = useCallback(value => setLayoutField('woodStack', value), [setLayoutField]);
  const setLayoutLayerOrder  = useCallback(value => setLayoutField('layerOrder', value), [setLayoutField]);
  const setPatchBoard        = useCallback(value => setLayoutField('patchBoard', value), [setLayoutField]);

  // Undo history controls (single stack, shared by strip + patch-board edits).
  const pushLayoutHistory = useCallback(() => dispatchLayout({ type: 'layout/pushHistory' }), []);
  const [layoutHistoryError, setLayoutHistoryError] = useState('');
  const layoutHistLen     = layout._history.past.length;
  const layoutFutLen      = layout._history.future.length;

  // Patch-board mutation that joins the undo stack (patch edits are undoable).
  const updatePatchBoard = useCallback((mutate) => {
    dispatchLayout({ type: 'layout/pushHistory' });
    dispatchLayout({ type: 'layout/updatePatchBoard', mutate });
  }, []);
  const updateWiring = useCallback((mutate, options = {}) => {
    const { recordHistory = true, ...mutationOptions } = options;
    const result = mutateWiring(wiring, mutate, { strips, ...mutationOptions });
    if (!result.ok) return result;
    if (recordHistory) dispatchLayout({ type: 'layout/pushHistory' });
    dispatchLayout({ type: 'layout/setWiring', wiring: result.wiring });
    return result;
  }, [wiring, strips]);
  const updateStripKaleidoscope = useCallback((id, kaleidoscope, { recordHistory = true, reflectionPointDraft = null } = {}) => {
    if (recordHistory) dispatchLayout({ type: 'layout/pushHistory' });
    dispatchLayout(layoutActions.updateKaleidoscope(id, kaleidoscope, reflectionPointDraft));
  }, []);
  const replaceLayoutGeometry = useCallback((nextStrips, options = {}) => {
    const normalized = Array.isArray(nextStrips) ? nextStrips : [];
    dispatchLayout({
      type: 'layout/replaceGeometry',
      strips: normalized,
      patchBoard: options.patchBoard || createDefaultPatchBoard(normalized),
      wiring: options.wiring || makeDefaultWiring(normalized),
      nextStripSeq: normalized.reduce((max, strip) => {
        const match = /^strip-(\d+)$/.exec(strip?.id || '');
        return match ? Math.max(max, Number(match[1]) + 1) : max;
      }, 1),
    });
  }, []);
  const mapArtworkStrips = useCallback((strips, wiring, { replace = false, history = true } = {}) => {
    dispatchLayout({ type: 'layout/mapArtworkStrips', strips, wiring, replace, history });
  }, []);
  // Layout's arrangements ride on the compiled wiring so every save-to-card
  // path plays the active one (lib/cardArrangement.js).
  // A strip with reflection points may join a symmetry side only for a card that
  // reports `sideReflections`; the compile follows the connected card. This reads
  // the firmware's own report from the link (a blank card counts too: it is not
  // "command ready", but its firmware is just as able). The push re-checks the
  // exact card before anything is written (assertCardSymmetrySupport).
  const cardLinkForCompile = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const sideReflections = (cardLinkForCompile?.state === 'connected-direct' || cardLinkForCompile?.state === 'connected-bridge')
    && Number(cardLinkForCompile?.readiness?.capabilities?.sideReflections) >= 1;
  const { limits: cardTableLimits, connected: cardTablesConnected } = useCardTableLimits();
  const [standaloneController, setStandaloneControllerRaw] = useState(defaults.devices.standaloneController || defaultStandaloneController());
  const compiledWiring = useMemo(() => compileProjectWiring({ layerNames: layoutLayers, patchBoard, savedLooks: standaloneController?.looks, wiring, strips, groups: layoutLayerGroups, symmetry: layoutSymmetry, groupings: layoutGroupings || null, sideReflections, capabilities: cardWiringCapabilities(cardWiringLimits({ limits: cardTableLimits, connected: cardTablesConnected })) }), [wiring, strips, layoutLayerGroups, layoutSymmetry, layoutGroupings, sideReflections, cardTableLimits, cardTablesConnected, layoutLayers, patchBoard, standaloneController?.looks]);

  // Selection dispatchers (LayoutScreen's single selection model rides on these).
  const selectStrip       = useCallback(id => dispatchLayout(layoutActions.selectStrip(id)), []);
  const selectStrips      = useCallback(ids => dispatchLayout(layoutActions.selectStrips(ids)), []);
  const toggleStripSel    = useCallback(id => dispatchLayout(layoutActions.toggleStrip(id)), []);
  const selectLayer       = useCallback(layerId => dispatchLayout(layoutActions.selectLayer(layerId)), []);
  const selectPaths       = useCallback(entries => dispatchLayout(layoutActions.selectPaths(entries)), []);
  const togglePathSel     = useCallback(entry => dispatchLayout(layoutActions.togglePath(entry)), []);
  const clearLayoutSelection = useCallback(() => dispatchLayout(layoutActions.clearSelection()), []);
  const renameLayoutSelection = useCallback(name => dispatchLayout(layoutActions.renameSelection(name)), []);

  // ── Pattern ──────────────────────────────────────────────────────────────
  const [activePatternId,  setActivePatternId]  = useState('aurora');
  const [palette,          setPalette]          = useState(defaults.pattern.palette);
  const [masterSpeed,      setMasterSpeed]      = useState(1.0);
  const [masterBrightness, setMasterBrightness] = useState(1.0);
  const [masterSaturation, setMasterSaturation] = useState(1.0);
  const [gammaEnabled,     setGammaEnabled]     = useState(false);
  const [gammaValue,       setGammaValue]       = useState(2.2);
  const [masterHueShift,   setMasterHueShift]   = useState(0); // -0.5 to 0.5, added to all hues
  const [patternParams,    setPatternParams]     = useState({});
  const [bpm,              setBpm]              = useState(120);
  const [projectId,        setProjectId]        = useState(defaults.id);
  const [projectName,      setProjectName]      = useState('Untitled Project');
  // Defect C1c: `origin` marks a project reconstructed from a card's own
  // readback (Setup's "Use this card's project") as not-a-complete-copy — see
  // projectCopyLabel.js's `projectCopyKind`, the one place this is read back
  // into a display label. Tracked here (not derived) so it survives exactly
  // like every other project field: set from the loaded project in
  // `applyProject`, emitted by `serializeProject`, and cleared to `null` the
  // moment `projectCopyKind`'s own artwork check stops treating it as partial
  // (no separate clearing action needed — see projectCopyLabel.js).
  const [origin,           setOrigin]           = useState(null);
  // The card this project was last saved to (see normalizeCardBinding).
  const [cardBinding,      setCardBinding]      = useState(null);
  const [expressionScenes, setExpressionScenesRaw] = useState(defaults.expressionScenes);
  // Looks the owner kept from the look designer: Studio only, stored beside the
  // project and never read by anything that builds the card's files. The ref
  // always holds the latest list, so each action can report its own result.
  const [designedLooks, setDesignedLooksRaw] = useState([]);
  const designedLooksRef = useRef([]);
  const commitDesignedLooks = useCallback(next => { designedLooksRef.current = next; setDesignedLooksRaw(next); }, []);
  const keepDesignedLook = useCallback(input => {
    const result = addDesignedLook(designedLooksRef.current, input);
    if (result.ok) commitDesignedLooks(result.looks);
    return result;
  }, [commitDesignedLooks]);
  const replaceKeptLook = useCallback((id, input) => {
    const result = replaceDesignedLook(designedLooksRef.current, id, input);
    if (result.ok) commitDesignedLooks(result.looks);
    return result;
  }, [commitDesignedLooks]);
  const renameKeptLook = useCallback((id, name) => commitDesignedLooks(renameDesignedLook(designedLooksRef.current, id, name)), [commitDesignedLooks]);
  const removeKeptLook = useCallback(id => commitDesignedLooks(removeDesignedLook(designedLooksRef.current, id)), [commitDesignedLooks]);
  const setExpressionScenes = useCallback(update => {
    setExpressionScenesRaw(current => applyExpressionScenesUpdate(current, update));
  }, []);
  const [motionSmoothing,  setMotionSmoothing]  = useState(defaults.pattern.motionSmoothing);
  // Live choice for the look being edited: do the sides mirror each other, or
  // play their own patterns. Saved with each look; only meaningful when the
  // piece has symmetry.
  const [sidesMirrored,    setSidesMirroredRaw] = useState(defaults.pattern.sidesMirrored !== false);
  const setSidesMirrored = useCallback(value => setSidesMirroredRaw(current => (
    (typeof value === 'function' ? value(current) : value) !== false
  )), []);

  // ── Timeline / show ──────────────────────────────────────────────────────
  const [showDuration,     setShowDuration]     = useState(600);
  const [timelinePlaying,  setTimelinePlaying]  = useState(false);
  const [timelinePlayhead, setTimelinePlayhead] = useState(52);

  // ── Live recording ────────────────────────────────────────────────────────
  const [liveRecording, setLiveRecording] = useState(false);
  const [liveQuantize,  setLiveQuantize]  = useState('free'); // 'free' | 'beat' | 'bar'

  // ── Symmetry settings ────────────────────────────────────────────────────
  const [symSettings, setSymSettings] = useState({
    ...DEFAULT_SYM_SETTINGS,
  });

  // ── Device/project hardware config ───────────────────────────────────────
  const [wledSegmentMap, setWledSegmentMap] = useState(defaults.devices.segmentMap || {});
  const [physicalControls, setPhysicalControls] = useState(defaults.devices.physicalControls);
  const [controllerProfiles, setControllerProfiles] = useState(defaults.devices.controllerProfiles || []);
  const [activeControllerId, setActiveControllerId] = useState(defaults.devices.activeControllerId || '');
  const applyRunSectionConversion = useCallback(result => {
    if (!result?.ok) return { ok: false, error: result?.error || 'The sections could not be separated.' };
    setLayoutHistoryError('');
    const migrated = migrateRunSectionReferences({
      controller: standaloneController, expressionScenes,
      patchIdentityMap: result.patchIdentityMap, identityMap: result.identityMap,
    });
    const sourceId = Object.keys(result.identityMap)[0];
    const newIds = result.identityMap[sourceId];
    const sourceDensity = layout.stripDensities?.[sourceId];
    const nextDensities = { ...layout.stripDensities };
    if (sourceDensity != null) newIds.forEach(id => { nextDensities[id] = sourceDensity; });
    const nextOverrides = { ...layout.stripCountOverrides };
    if (nextOverrides[sourceId]) newIds.forEach(id => { nextOverrides[id] = true; });
    const nextHidden = { ...layout.hidden };
    if (nextHidden[sourceId]) newIds.forEach(id => { nextHidden[id] = true; });
    const nextOrder = layout.layerOrder.flatMap(item => item.type === 'strip' && item.id === sourceId
      ? newIds.map(id => ({ ...item, id })) : [item]);
    dispatchLayout({ type: 'layout/convertRunSections', result: {
      ...result, stripDensities: nextDensities, stripCountOverrides: nextOverrides,
      hidden: nextHidden, layerOrder: nextOrder,
    } });
    setStandaloneControllerRaw(migrated.controller);
    setExpressionScenesRaw(migrated.expressionScenes);
    return { ok: true, identityMap: result.identityMap, patchIdentityMap: result.patchIdentityMap };
  }, [layout, standaloneController, expressionScenes]);
  const undoLayout = useCallback(() => {
    const migration = layout._history.past.at(-1)?.runConversion;
    if (migration) {
      try {
        const refs = migrateRunSectionReferences({
          controller: standaloneController, expressionScenes,
          ...migration, reverse: true,
        });
        setStandaloneControllerRaw(refs.controller);
        setExpressionScenesRaw(refs.expressionScenes);
      } catch (error) {
        setLayoutHistoryError(error.message);
        return { ok: false, error: error.message };
      }
    }
    setLayoutHistoryError('');
    dispatchLayout({ type: 'layout/undo' });
    return { ok: true };
  }, [layout, standaloneController, expressionScenes]);
  const redoLayout = useCallback(() => {
    const migration = layout._history.future.at(-1)?.runConversion;
    if (migration) {
      const refs = migrateRunSectionReferences({ controller: standaloneController, expressionScenes, ...migration });
      setStandaloneControllerRaw(refs.controller);
      setExpressionScenesRaw(refs.expressionScenes);
    }
    setLayoutHistoryError('');
    dispatchLayout({ type: 'layout/redo' });
    return { ok: true };
  }, [layout, standaloneController, expressionScenes]);
  const setStandaloneController = useCallback((value, { physicalColorConfirmed = false } = {}) => {
    const next = typeof value === 'function' ? value(standaloneController) : value;
    const kind = standaloneControllerPhysicalChangeKind(standaloneController, next);
    const boundary = invalidateWiringVerification(wiring, { kind });
    if (!boundary.ok) return boundary;
    const retained = retainCardPhysicalVerification({ wiring, nextWiring: boundary.wiring, standaloneController, nextStandaloneController: next, physicalColorConfirmed });
    if (retained.wiring !== wiring) dispatchLayout({ type: 'layout/setWiring', wiring: retained.wiring });
    setStandaloneControllerRaw(retained.standaloneController);
    return { ok: true, wiring: retained.wiring, errors: [] };
  }, [standaloneController, wiring]);
  // The section list is derived ONCE here, from the project's own strips,
  // patch board and compiled wiring, so every screen shows the same sections
  // in the same order under the same names. Screens that need a different
  // fallback look (Patterns warms an unknown default pattern) call
  // deriveProjectSectionTargets with their look; the structural inputs are
  // still this one set, which is what keeps the lists identical.
  const deriveProjectSectionTargets = useCallback(
    (defaultLook) => deriveSectionTargets({ strips, patchBoard, wiring, compiledWiring, symmetry: layoutSymmetry, sidesMirrored, defaultLook }),
    [strips, patchBoard, wiring, compiledWiring, layoutSymmetry, sidesMirrored],
  );
  const projectDefaultLookKey = JSON.stringify(normalizeSectionVisualLook(standaloneController?.defaultLook));
  const sectionTargets = useMemo(
    () => deriveProjectSectionTargets(normalizeSectionVisualLook(standaloneController?.defaultLook)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [deriveProjectSectionTargets, projectDefaultLookKey],
  );
  const [portRoles, setPortRolesRaw] = useState(defaults.portRoles || defaultPortRoles());
  const setPortRoles = useCallback(value => {
    const next = typeof value === 'function' ? value(portRoles) : value;
    setPortRolesRaw(normalizePortRoles(next));
  }, [portRoles]);

  // ── Audio bands (0–1, updated by useAudio hook) ──────────────────────────
  const [audioBands, setAudioBands] = useState({ bass: 0, mid: 0, hi: 0, energy: 0 });

  // ── WLED ──────────────────────────────────────────────────────────────────
  const {
    ip: wledIp,
    setIp: setWledIp,
    connected: wledConnected,
    transport: wledTransport,
    error: wledError,
    connect: wledConnect,
    disconnect: wledDisconnect,
    push: wledPush,
    getInfo: wledGetInfo,
    getState: wledGetState,
  } = useWled();

  // ── Direct USB LED controller ────────────────────────────────────────────
  const {
    connected: usbLedConnected,
    connecting: usbLedConnecting,
    status: usbLedStatus,
    lastError: usbLedLastError,
    colorOrder: usbLedColorOrder,
    connect: usbLedConnect,
    disconnect: usbLedDisconnect,
    command: usbLedCommand,
    applyColorOrder: usbLedApplyColorOrder,
    calibrateColorOrder: usbLedCalibrateColorOrder,
    cycleColorOrder: usbLedCycleColorOrder,
    applyPixelCount: usbLedApplyPixelCount,
    push: usbLedPush,
    refreshStatus: usbLedRefreshStatus,
  } = useUsbLed();

  const pushOutputFrame = useCallback((pixels) => {
    wledPush(pixels);
    usbLedPush(pixels);
  }, [usbLedPush, wledPush]);

  const knownPatternIds = useMemo(() => new Set(PATTERNS.map(pattern => pattern.id)), []);
  const usbRotaryLastEventIdRef = useRef(0);
  const usbRotaryStartedAtRef = useRef(Date.now());

  useEffect(() => {
    const events = Array.isArray(usbLedStatus?.inputEvents) ? usbLedStatus.inputEvents : [];
    if (!events.length) return;
    const fresh = selectFreshUsbRotaryEvents(events, {
      lastEventId: usbRotaryLastEventIdRef.current,
      startedAt: usbRotaryStartedAtRef.current,
    });
    usbRotaryLastEventIdRef.current = fresh.lastEventId;
    if (!fresh.events.length) return;

    let brightnessCursor = masterBrightness;
    let patternCursor = activePatternId;
    for (const event of fresh.events) {
      const action = resolveRotaryInputAction({
        event,
        currentBrightness: brightnessCursor,
        currentPatternId: patternCursor,
        playlist: standaloneController.playlist,
        physicalControls,
        knownPatternIds,
        requireEnabled: false,
      });
      if (action?.type === 'brightness') {
        brightnessCursor = action.brightness;
        setMasterBrightness(action.brightness);
      } else if (action?.type === 'pattern') {
        patternCursor = action.patternId;
        setActivePatternId(action.patternId);
      }
    }
  }, [
    activePatternId,
    knownPatternIds,
    masterBrightness,
    physicalControls,
    setActivePatternId,
    setMasterBrightness,
    standaloneController.playlist,
    usbLedStatus?.inputEvents,
  ]);

  const lastUsbLedPixelCountRef = useRef(0);
  useEffect(() => {
    if (!usbLedConnected) return undefined;
    const totalPixels = strips.reduce((sum, strip) => (
      sum + (strip.pixels?.length || strip.pixelCount || 0)
    ), 0);
    if (totalPixels < 1) return undefined;
    const maxPixels = usbLedStatus?.maxPixels || 300;
    const controllerPixels = Math.max(1, Math.min(maxPixels, totalPixels));
    if (lastUsbLedPixelCountRef.current === controllerPixels) return undefined;

    const timer = setTimeout(() => {
      usbLedApplyPixelCount(controllerPixels)
        .then(() => { lastUsbLedPixelCountRef.current = controllerPixels; })
        .catch(() => {});
    }, 250);
    return () => clearTimeout(timer);
  }, [strips, usbLedApplyPixelCount, usbLedConnected, usbLedStatus?.maxPixels]);

  // ── Auto-save state ───────────────────────────────────────────────────────
  const [lastSaved, setLastSaved] = useState(null);
  const [autosaveRestoredFrom, setAutosaveRestoredFrom] = useState(null);
  const [autosaveQuarantine, setAutosaveQuarantine] = useState(null);
  const registerProjectSnapshotContributor = useCallback((contributor) => {
    if (typeof contributor !== 'function') return () => {};
    projectSnapshotContributorsRef.current.add(contributor);
    return () => {
      projectSnapshotContributorsRef.current.delete(contributor);
    };
  }, []);

  const applyProject = useCallback((rawProject) => {
    const data = migrateProject(rawProject);
    if (!data) return false;
    // Bring back custom patterns this browser lacks; existing ones are never replaced.
    restoreEmbeddedCustomPatterns(data.embeddedCustomPatterns);
    const { layout, pattern, show, live, devices } = data;
    const shouldSeedDefaultLayout = !isNewLayoutEmpty(layout) && !layout.svgText && !(layout.layers || []).length && !(layout.strips || []).length;
    const sourceStrips = shouldSeedDefaultLayout ? defaults.layout.strips : (layout.strips || []);
    const restoredStrips = restoreStripPixels(sourceStrips);
    setProjectId(data.id || defaults.id);
    setProjectName(data.name || defaults.name);
    setOrigin(data.origin ?? null);
    setCardBinding(data.cardBinding ?? null);
    setExpressionScenesRaw(data.expressionScenes);
    commitDesignedLooks(normalizeDesignedLooks(data.designedLooks).looks);
    // Reset the whole layout slice AND clear undo history — loading a project is
    // not undoable back into the previous project.
    dispatchLayout({
      type: 'layout/reset',
      init: {
        strips: restoredStrips,
        starterPending: layout.starterPending === true,
        viewBox: layout.viewBox || defaults.layout.viewBox,
        svgText: layout.svgText ?? null,
        hidden: layout.hidden || {},
        projectWarnings: layout.projectWarnings || [],
        layers: layout.layers || [],
        density: layout.density || defaults.layout.density,
        pxPerMm: layout.pxPerMm || defaults.layout.pxPerMm,
        editCounts: layout.editCounts || {},
        stripCountOverrides: layout.stripCountOverrides || {},
        stripDensities: layout.stripDensities || {},
        layerGroups: layout.layerGroups || [],
        groupings: layout.groupings || null,
        symmetry: layout.symmetry || null,
        symmetryOfferDismissed: layout.symmetryOfferDismissed === true,
        sectionFamilies: layout.sectionFamilies || [],
        layerOrder: layout.layerOrder || [],
        woodStack: layout.woodStack || null,
        patchBoard: normalizePatchBoard(shouldSeedDefaultLayout ? defaults.layout.patchBoard : layout.patchBoard, restoredStrips),
        wiring: migrateWiring(layout.wiring, restoredStrips, layout.patchBoard),
      },
    });
    setActivePatternId(pattern.activePatternId || defaults.pattern.activePatternId);
    setPalette(pattern.palette?.length ? pattern.palette : defaults.pattern.palette);
    setMasterSpeed(pattern.masterSpeed ?? defaults.pattern.masterSpeed);
    setMasterBrightness(pattern.masterBrightness ?? defaults.pattern.masterBrightness);
    setMasterSaturation(pattern.masterSaturation ?? defaults.pattern.masterSaturation);
    setMasterHueShift(pattern.masterHueShift ?? defaults.pattern.masterHueShift);
    setGammaEnabled(pattern.gammaEnabled ?? defaults.pattern.gammaEnabled);
    setGammaValue(pattern.gammaValue ?? defaults.pattern.gammaValue);
    setPatternParams(pattern.patternParams || {});
    setBpm(pattern.bpm || defaults.pattern.bpm);
    setMotionSmoothing(pattern.motionSmoothing || defaults.pattern.motionSmoothing);
    setSidesMirroredRaw(pattern.sidesMirrored !== false);
    setShowDuration(show.duration || defaults.show.duration);
    setLiveRecording(!!live.recording);
    setLiveQuantize(live.quantize || defaults.live.quantize);
    setSymSettings({ ...DEFAULT_SYM_SETTINGS, ...(pattern.symSettings || {}) });
    setWledSegmentMap(devices.segmentMap || {});
    setPhysicalControls(devices.physicalControls || defaults.devices.physicalControls);
    setControllerProfiles(devices.controllerProfiles || []);
    setActiveControllerId(devices.activeControllerId || '');
    setStandaloneControllerRaw(defaultStandaloneController(devices.standaloneController));
    setPortRolesRaw(normalizePortRoles(data.portRoles));
    setWledIp(devices.wledIp || '');
    setProjectRevision(v => v + 1);
    return true;
  }, [setWledIp]);

  useEffect(() => {
    setPatchBoard(prev => normalizePatchBoard(prev, strips));
  }, [strips]);

  // ── Auto-load from localStorage on mount ─────────────────────────────────
  const didLoadRef = useRef(false);
  const [projectLoading, setProjectLoading] = useState(true);
  const onlineHandoffRef = useRef(false);
  const restoredFromLibraryRef = useRef(false);
  const recoveryBaselineRef = useRef(null);
  useEffect(() => {
    if (didLoadRef.current) return;
    didLoadRef.current = true;
    try {
      recoveryBaselineRef.current = {
        primary: localStorage.getItem(LS_AUTOSAVE_KEY),
        backup: localStorage.getItem(LS_AUTOSAVE_BACKUP_KEY),
      };
    } catch { /* no reliable baseline for an unload write */ }
    try {
      if (initialProjectEnvelope?.project && initialProjectEnvelope?.contentHash) {
        repositoryHeadRef.current = {
          projectId: initialProjectEnvelope.projectId,
          contentHash: initialProjectEnvelope.contentHash,
        };
        commitBaseline();
        applyProject(cardDraft?.project || initialProjectEnvelope.project);
        setAutosaveRestoredFrom('card');
        dispatchProjectLifecycle({
          type: 'boot',
          lifecycle: cardDraft?.project ? markRestored(createProjectLifecycle()) : markPersisted(createProjectLifecycle(), 'card'),
        });
        return;
      }
      if (cardDraft?.cardId) {
        // The exact card reported an empty project head. Shared browser recovery
        // belongs to a different editing session and cannot seed this editor.
        dispatchProjectLifecycle({ type: 'boot', lifecycle: createProjectLifecycle() });
        return;
      }
      const handoff = restoreOnlineCardHandoff ? readOnlineCardHandoffDraft() : null;
      if (handoff) {
        onlineHandoffRef.current = true;
        commitBaseline();
        applyProject(handoff);
        setAutosaveRestoredFrom('online-handoff');
        dispatchProjectLifecycle({ type: 'boot', lifecycle: markRestored(createProjectLifecycle()) });
        return;
      }
      // Try each stored copy and keep the raw payload + reason when nothing
      // restores (parse failure, forward/unknown version, invalid shape).
      const { payload: savedProject, restoredFrom: savedCopy, failure, primaryFailure } =
        readPreferredStartupProject(LS_AUTOSAVE_KEY, LS_AUTOSAVE_BACKUP_KEY);

      // B-2: quarantine an unrestorable autosave payload NOW — synchronously,
      // before the first debounced flush can overwrite both live copies with
      // the default project. Never runs when a copy restored (failure is null),
      // including the corrupt-primary / healthy-backup case.
      const unrestorable = primaryFailure || failure;
      const quarantineRecord = unrestorable
        ? quarantineAutosavePayload(unrestorable.raw, { reason: unrestorable.reason })
        : readAutosaveQuarantine();
      if (quarantineRecord) {
        setAutosaveQuarantine({ at: quarantineRecord.at, reason: quarantineRecord.reason });
      }

      const legacyProject = savedProject ? null : readRestorableProjectJson(LS_AUTOSAVE_LEGACY_KEY).payload;
      const legacyLayoutProject = readRestorableProjectJson(LS_LAYOUT_LEGACY_KEY).payload;
      const project = resolveStartupProject({
        savedProject,
        legacyProject,
        legacyLayoutProject,
      });

      const restoredFrom = savedCopy === 'primary' ? 'autosave'
        : savedCopy === 'backup' ? 'backup'
          : savedCopy === 'library' ? 'library'
          : (migrateProject(legacyProject) || migrateProject(legacyLayoutProject)) ? 'legacy'
            : null;
      restoredFromLibraryRef.current = restoredFrom === 'library';

      // B-1: a startup restore is not an edit — suppress the fingerprint
      // change applyProject is about to cause, then set the truthful boot
      // lifecycle explicitly instead of letting it fall out as false-dirty.
      commitBaseline();
      applyProject(project);
      setAutosaveRestoredFrom(restoredFrom === 'library' ? null : restoredFrom);

      // The persisted lifecycle record only describes the v3 autosave payload;
      // legacy restores (and quarantined boots) never trust it.
      const lifecycleRecord = restoredFrom === 'autosave' || restoredFrom === 'backup'
        ? readProjectLifecycleRecord()
        : null;
      dispatchProjectLifecycle({
        type: 'boot',
        lifecycle: restoredFrom === 'library'
          ? markPersisted(createProjectLifecycle(), 'browser')
          : restoredFrom
            ? lifecycleForRestoredProject(lifecycleRecord)
            : createProjectLifecycle(),
      });
    } catch {} finally {
      // Publish the selected project and readiness in the same render,
      // including a new document or a startup with no recoverable copy.
      setProjectLoading(false);
    }
  }, [applyProject, cardDraft, initialProjectEnvelope, restoreOnlineCardHandoff]);

  // ── Debounced auto-save ───────────────────────────────────────────────────
  const saveTimerRef = useRef(null);
  const serializeProject = useCallback(() => {
    const savedPatchBoard = normalizePatchBoard(patchBoard, strips);
    // The wiring owns the output count. Save matching metadata for older readers.
    savedPatchBoard.dataWireCount = wiring.outputs.length || savedPatchBoard.dataWireCount;
    let project = {
      version: PROJECT_VERSION,
      id: projectId,
      name: projectName,
      origin,
      ...(cardBinding ? { cardBinding } : {}),
      expressionScenes,
      portRoles,
      // Only written when the owner has kept a look, so a project without one saves exactly as before.
      ...designedLooksProjectFields(designedLooks),
      layout: {
        strips: allStrips, starterPending, viewBox, svgText, hidden, projectWarnings,
        layers: layoutLayers,
        density: layoutDensity,
        pxPerMm: layoutPxPerMm,
        editCounts: layoutEditCounts,
        stripCountOverrides: layoutStripCountOverrides,
        stripDensities: layoutStripDensities,
        layerGroups: layoutLayerGroups,
        // Only written when set, so a project without symmetry saves (and
        // hashes) exactly as it did before symmetry existed.
        ...symmetryLayoutFields(layoutSymmetry, layoutSymmetryOfferDismissed),
        sectionFamilies,
        layerOrder: layoutLayerOrder,
        patchBoard: savedPatchBoard,
        wiring,
        // Layers: only written when they carry a choice (groupingsLayoutFields),
        // so a project without layers saves exactly as it did before.
        ...groupingsLayoutFields(groupingsForProject(layoutGroupings, strips) || null),
        // Only written once the owner has set it, so other projects save exactly as before.
        ...(woodStack?.length ? { woodStack } : {}),
      },
      pattern: {
        activePatternId, palette, masterSpeed, masterBrightness, masterSaturation,
        masterHueShift, gammaEnabled, gammaValue, patternParams, bpm, symSettings,
        motionSmoothing, ...sidesMirroredPatternFields(sidesMirrored),
      },
      show: {
        duration: showDuration,
      },
      live: {
        recording: liveRecording,
        quantize: liveQuantize,
      },
      devices: {
        wledIp,
        segmentMap: wledSegmentMap,
        physicalControls,
        controllerProfiles,
        activeControllerId,
        standaloneController,
      },
    };

    for (const contributor of projectSnapshotContributorsRef.current) {
      try {
        const nextProject = contributor(project);
        if (nextProject && typeof nextProject === 'object') project = nextProject;
      } catch (error) {
        console.warn('Lightweaver project snapshot contributor failed', error);
      }
    }

    // Carry a copy of each custom pattern this project uses, so it opens
    // elsewhere with its looks intact. Absent when it uses none.
    return embedCustomPatterns(project);
  }, [
    projectId, projectName, origin, cardBinding, expressionScenes, designedLooks, strips, allStrips, starterPending, viewBox, svgText, hidden, projectWarnings, patchBoard, wiring,
    layoutLayers, layoutDensity, layoutPxPerMm, layoutEditCounts, layoutStripCountOverrides, layoutStripDensities, layoutLayerGroups, layoutGroupings, layoutSymmetry, layoutSymmetryOfferDismissed, sectionFamilies, layoutLayerOrder, woodStack,
    activePatternId, palette, masterSpeed, masterBrightness, masterSaturation,
    masterHueShift, gammaEnabled, gammaValue, patternParams, bpm, symSettings,
    motionSmoothing, sidesMirrored,
    showDuration,
    liveRecording, liveQuantize, wledIp, wledSegmentMap, physicalControls, controllerProfiles, activeControllerId, standaloneController,
    portRoles,
  ]);

  const snapshotCurrent = useCallback((link, generation, revision) =>
    link === getCardLinkState() && !projectSnapshotContributorsRef.current.size
      && generation === projectLifecycleRef.current.generation
      && revision === projectLifecycleRef.current.editedRevision, []);
  const readStudioFingerprints = useStudioFingerprintReader(
    serializeProject, autosaveEnabled ? cardLinkForCompile : null, projectLifecycle, snapshotCurrent,
  );

  // Commit the edited revision with the render that changed the document.
  // Otherwise pagehide can see a newer lifecycle ref than the exit handler
  // and correctly reject the stale handler before its replacement exists.
  useLayoutEffect(() => {
    const fingerprint = JSON.stringify(serializeProject());
    const previous = projectFingerprintRef.current;
    const baselineChanged = observedBaselineRef.current !== baselineRevision;
    observedBaselineRef.current = baselineRevision;
    projectFingerprintRef.current = fingerprint;
    // A verified drawing is part of opening the layout. Exempt only this
    // exact transition so a simultaneous edit can never lose its dirty flag.
    const svg = svgRecoveryRef.current;
    if (svg && svg.before === previous && svg.after === fingerprint
      && svg.generation === projectLifecycleRef.current.generation) return;
    if (svg && (svg.after !== fingerprint || svg.generation !== projectLifecycleRef.current.generation)) {
      svgRecoveryRef.current = null;
    }
    if (!previous || baselineChanged || previous === fingerprint) return;
    dispatchProjectLifecycle({ type: 'edited' });
  }, [baselineRevision, serializeProject]);

  // Keep the persisted lifecycle record in sync with the live lifecycle so a
  // reload can distinguish "Saved in browser" from restored-unsaved work. The
  // first run is skipped: it still sees the pre-boot placeholder state and
  // must not clobber the record the boot effect just read. (Declared after
  // `serializeProject` because its deps reference it.)
  const lifecycleRecordWriteReadyRef = useRef(false);
  const pickupRecoveryRef = useRef(null);
  useEffect(() => {
    if (!lifecycleRecordWriteReadyRef.current) {
      lifecycleRecordWriteReadyRef.current = true;
      return;
    }
    if (!autosaveEnabled || onlineHandoffRef.current || cardDraft?.cardId) return;
    // Never place a verified receipt beside the preceding project's recovery
    // copies if storage was full or a different tab replaced them.
    if (pickupRecoveryRef.current?.pending && pickupRecoveryRef.current.generation === projectLifecycle.generation) return;
    // Hydration adds editor defaults to a card read. Remember exactly that
    // first view so a later switch can prove it still has the original copy.
    const pickup = pickupRecoveryRef.current;
    if (pickup?.source && !pickup.firstView && pickup.generation === projectLifecycle.generation
      && pickup.revision === projectLifecycle.editedRevision) {
      const initial = serializeProject();
      if (initial.id === pickup.source.id && initial.origin?.cardId === pickup.source.origin.cardId
        && initial.name === pickup.source.name) pickup.firstView = JSON.stringify(initial);
    }
    // The current structural fingerprint is supplied lazily: it is what lets a
    // verified installation record survive look edits into the persisted
    // record (structurallyInstalledRecord's condition), and it is only
    // computed when such a survived record actually needs proving.
    writeProjectLifecycleRecord(lifecycleRecordFromState(
      projectLifecycle,
      () => readStudioFingerprints?.(serializeProject, getCardLinkState(), projectLifecycle)
        ?? studioFingerprintsForCard(serializeProject()),
    ));
  }, [autosaveEnabled, cardDraft, projectLifecycle, serializeProject]);

  const saveBrowserRecovery = useCallback((expectedCopies, project = serializeProject()) => {
    if (onlineHandoffRef.current) return writeOnlineCardHandoffDraft(project);
    if (cardDraft?.cardId) {
      return !hasUnsavedChanges(projectLifecycleRef.current)
        || writeCardStudioDraft(cardDraft.cardId, repositoryHeadRef.current, project);
    }
    const current = projectLifecycleRef.current;
    // A delayed automatic flush is still part of the same pickup until the
    // first edit. Recheck both copies even after the first write succeeded.
    const pickup = pickupRecoveryRef.current;
    const guarded = pickup?.generation === current.generation && (pickup.pending || pickup.revision === current.editedRevision);
    if (guarded && pickup.id !== project.id) return false;
    const saved = writeRestorableProjectJsonWithBackup(LS_AUTOSAVE_KEY, LS_AUTOSAVE_BACKUP_KEY, project, {
      expectedCopies: guarded && expectedCopies === undefined ? recoveryBaselineRef.current : expectedCopies,
      onMirrored: text => { recoveryBaselineRef.current = { primary: text, backup: text }; },
    });
    if (saved && guarded && pickup.pending) {
      pickup.pending = !writeProjectLifecycleRecord(lifecycleRecordFromState(current, () => studioFingerprintsForCard(project)));
    }
    return saved;
  }, [cardDraft, serializeProject]);

  const prepareOnlineCardHandoff = useCallback(() => {
    const project = serializeProject();
    if (!stagePatternEditHandoff(project.id) || !writeOnlineCardHandoffDraft(project)) return false;
    onlineHandoffRef.current = true;
    clearTimeout(saveTimerRef.current);
    saveTimerRef.current = null;
    return true;
  }, [serializeProject]);

  const stageProjectAutosave = useCallback(({ forNavigation = false, protectRecovery = false } = {}) => {
    clearTimeout(saveTimerRef.current);
    saveTimerRef.current = null;
    try {
      let expected = protectRecovery ? recoveryBaselineRef.current : undefined;
      // A missing primary can be repaired if its identical backup is still
      // present. The conditional write below rechecks both slots before saving.
      if (expected?.primary && expected.primary === expected.backup
        && !cardDraft?.cardId && !onlineHandoffRef.current
        && localStorage.getItem(LS_AUTOSAVE_KEY) === null) {
        expected = { primary: null, backup: expected.backup };
      }
      const saved = saveBrowserRecovery(expected);
      if (saved) setLastSaved(Date.now());
      let repositorySave;
      const pendingCardEdit = !cardDraft?.cardId || hasUnsavedChanges(projectLifecycleRef.current);
      if ((saved || (forNavigation && cardDraft?.cardId)) && repository?.save && pendingCardEdit) {
        const project = serializeProject();
        const lifecycleSnapshot = projectLifecycleRef.current;
        const persistenceMarker = repositoryPersistenceMarker(repository, lifecycleSnapshot);
        repositorySave = repositoryQueueRef.current
          .then(async () => {
            const previousHead = repositoryHeadRef.current;
            repositoryHeadRef.current = await saveAutosaveProjectSnapshot({
              repository,
              project,
              head: previousHead,
              localRevision: Math.max(1, lifecycleSnapshot.editedRevision + 1),
            });
            if (cardDraft?.cardId) confirmCardStudioDraft(cardDraft.cardId, previousHead, repositoryHeadRef.current, project);
            setLastSaved(Date.now());
            if (persistenceMarker) {
              dispatchProjectLifecycle({ type: 'persisted', ...persistenceMarker });
            }
          });
        repositoryQueueRef.current = repositorySave.catch(error => console.warn('Lightweaver project repository save failed', error));
      }
      return { saved, repositorySave, pendingCardEdit };
    } catch {
      return { saved: false };
    }
  }, [cardDraft, repository, saveBrowserRecovery, serializeProject]);

  const flushProjectAutosave = useCallback(() => stageProjectAutosave().saved, [stageProjectAutosave]);
  // A stalled screen can outlive a newer draft in a different tab. Compare
  // both recovery copies, cancel the pending timer and refuse a stale reload.
  const saveBeforeStudioReload = useCallback(() => {
    // The first welcome screen has no editor. Saving its placeholder before
    // Google redirects would turn a first visit into an unsaved draft and
    // could replace a project opened since then in another tab.
    if (!autosaveEnabled && !cardDraft?.cardId && !onlineHandoffRef.current
      && !initialProjectEnvelope && !autosaveRestoredFrom && !hasUnsavedChanges(projectLifecycleRef.current)) return true;
    return stageProjectAutosave({ protectRecovery: true }).saved;
  }, [autosaveEnabled, autosaveRestoredFrom, cardDraft, initialProjectEnvelope, stageProjectAutosave]);
  const flushProjectAutosaveForNavigation = useCallback(async () => {
    const fingerprint = projectFingerprintRef.current;
    const { saved, repositorySave, pendingCardEdit } = stageProjectAutosave({ forNavigation: true });
    if (pendingCardEdit && cardDraft?.cardId && !repositorySave) return { ok: false };
    if (!saved && !repositorySave) return { ok: false };
    try {
      await repositorySave;
      return { ok: fingerprint === projectFingerprintRef.current };
    } catch (error) {
      return { ok: false, error };
    }
  }, [cardDraft, stageProjectAutosave]);

  useEffect(() => {
    if (!autosaveEnabled) return undefined;
    // A saved library copy recovered over an unreadable primary must not
    // immediately erase the old primary and backup merely by being opened.
    if (deferAutosaveForSavedLibraryRestore(restoredFromLibraryRef.current, projectLifecycle)) return undefined;
    restoredFromLibraryRef.current = false;
    // Opening Account or Card can race an edit in another tab. Until this
    // tab actually edits or replaces the project, its delayed startup save
    // may only refresh the two recovery copies it originally read.
    const protectRecovery = projectLifecycle.generation === 0 && projectLifecycle.editedRevision === 0;
    saveTimerRef.current = setTimeout(() => stageProjectAutosave({ protectRecovery }), 500);
    const savePendingRecovery = () => {
      const current = projectLifecycleRef.current;
      // A project opened moments ago (from a card, a file, the library) has no
      // edits, but a reload before its first save would bring back the old one.
      const justOpened = current.generation > 0;
      if (saveTimerRef.current === null || (!hasUnsavedChanges(current) && !justOpened)
        || current.generation !== projectLifecycle.generation
        || current.editedRevision !== projectLifecycle.editedRevision) return;
      // Only the current browser draft can be saved synchronously on exit.
      // Leave the repository queue and its conflict handling to the normal flush.
      try {
        if (saveBrowserRecovery(recoveryBaselineRef.current)) return;
        // A page held in the back/forward cache must not later run the same
        // stale timer against a newer draft it already declined to overwrite.
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      } catch { /* previous recovery copies remain */ }
    };
    window.addEventListener('pagehide', savePendingRecovery);
    return () => {
      window.removeEventListener('pagehide', savePendingRecovery);
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    };
  }, [autosaveEnabled, stageProjectAutosave, projectLifecycle, saveBrowserRecovery]);

  const loadProject = useCallback((data) => {
    return applyProject(data);
  }, [applyProject]);

  const newProject = useCallback(() => {
    applyProject(createDefaultProject());
  }, [applyProject]);

  const replaceProject = useCallback(async (candidate, options = {}) => {
    let replacementMarker = null;
    const result = await replaceProjectSafely({
      candidate,
      validate: value => migrateProject(value),
      dirty: hasUnsavedChanges(projectLifecycleRef.current),
      canApply: options.canApply,
      confirmDiscard: options.confirmDiscard || (validated => requestReplacementConfirmation({
        currentName: projectName,
        incomingName: validated?.name,
      })),
      apply: validated => {
        commitBaseline();
        applyProject(validated);
        const nextLifecycle = dispatchProjectLifecycle({ type: 'replaced' });
        replacementMarker = {
          generation: nextLifecycle.generation,
          revision: nextLifecycle.editedRevision,
        };
        // A replacement can render before this promise settles. Park an
        // existing preview only on commit, before it can see the new picture.
        options.onReplaced?.();
      },
    });
    return result.ok ? { ...result, marker: replacementMarker } : result;
  }, [applyProject, dispatchProjectLifecycle, projectName, requestReplacementConfirmation]);

  const replaceWithNewProject = useCallback(options => replaceProject(createDefaultProject({ emptyLayout: true }), options), [replaceProject]);
  const dismissQuarantine = useCallback(() => {
    clearAutosaveQuarantine();
    setAutosaveQuarantine(null);
  }, []);
  // Shell-facing autosave status: when the project last flushed, where the
  // boot restore came from, and whether an unrestorable payload was
  // quarantined (lw_autosave_v3_quarantine) instead of being overwritten.
  const autosaveStatus = useMemo(() => ({
    lastSavedAt: lastSaved,
    restoredFrom: autosaveRestoredFrom,
    quarantine: autosaveQuarantine,
    dismissQuarantine,
  }), [lastSaved, autosaveRestoredFrom, autosaveQuarantine, dismissQuarantine]);
  const markProjectPersisted = useCallback((destination, marker = {}) => dispatchProjectLifecycle({
    type: 'persisted',
    destination,
    generation: marker?.generation,
    revision: marker?.revision,
  }), []);
  const markProjectEdited = useCallback(() => dispatchProjectLifecycle({ type: 'edited' }), []);
  const isProjectLifecycleMarkerCurrent = useCallback(marker => (
    Number.isSafeInteger(marker?.generation)
      && marker.generation === projectLifecycleRef.current.generation
      && Number.isSafeInteger(marker?.revision)
      && marker.revision === projectLifecycleRef.current.editedRevision
  ), []);
  const recoverCardArtwork = useCallback((project, marker, artwork, strips) => {
    if (!isProjectLifecycleMarkerCurrent(marker) || marker.revision !== 0) return;
    const before = JSON.stringify(project);
    if (before !== projectFingerprintRef.current) return;
    const connected = { ...project, layout: { ...project.layout, ...artwork, strips } };
    const installed = currentInstallation(projectLifecycleRef.current);
    if (!installed?.verified || !studioFingerprintsForCard(connected).includes(installed.studioFingerprint)) return;
    // Keep the installed receipt and card wiring. All saves and exports
    // include the drawing, while an untouched departure still knows the
    // exact partial it opened and need not create a new library version.
    svgRecoveryRef.current = { generation: marker.generation, before, after: JSON.stringify(connected), project };
    dispatchLayout({ type: 'layout/mapArtworkStrips', artwork, originalStrips: project.layout.strips,
      strips, wiring: project.layout.wiring, history: false });
  }, [isProjectLifecycleMarkerCurrent]);
  // Every install to a card also leaves two notes of which project the card
  // plays: a binding inside the project itself (so a signed-in library carries
  // it to any browser) and a local map entry (the fallback for a wiped card).
  // `options.project` is for a caller that has just replaced the open project
  // in the same tick, when serializeProject() still names the old one.
  const markProjectInstalled = useCallback((installation, options = {}) => {
    const before = projectLifecycleRef.current;
    const result = dispatchProjectLifecycle({ type: 'installed', installation });
    // A late receipt may be for a project that was closed or edited while
    // the card was writing. Never attach that card to the replacement, in
    // the online library or in this browser's recovery history.
    if (result === before || !currentInstallation(result)?.verified) return result;
    try {
      if (installation?.cardId && installation.verified !== false) {
        const adopted = options.adoptedProject;
        let project = adopted || options.project || serializeProject();
        const binding = normalizeCardBinding({
          cardId: installation.cardId,
          projectRevision: installation.projectRevision,
          at: Date.now(),
        });
        // Not an edit: the binding rides along with the install it records.
        // Skipped when it already says the same, so it never churns autosave.
        if (binding && !options.project && (adopted || cardBinding?.cardId !== binding.cardId
          || cardBinding?.projectRevision !== binding.projectRevision)) {
          commitBaseline();
          setCardBinding(binding);
        }
        if (adopted && binding) {
          // Until the next render, serializeProject still reads the starter.
          // Keep the accepted replacement and its receipt together on reload.
          project = { ...adopted, cardBinding: binding };
          if (autosaveEnabled && !onlineHandoffRef.current && !cardDraft?.cardId) {
            clearTimeout(saveTimerRef.current);
            saveTimerRef.current = null;
            pickupRecoveryRef.current = { generation: result.generation, revision: result.editedRevision, id: project.id, pending: true,
              source: project.origin?.kind === 'card-partial' ? project : null };
            saveBrowserRecovery(recoveryBaselineRef.current, project);
          }
        }
        rememberCardProject(installation.cardId, {
          projectId: project.id,
          name: project.name,
          fingerprint: installation.studioFingerprint || studioFingerprintForCard(project),
          libraryRecordId: ensureLibraryRecordFor(project, {
            listRecords: adopted && project.origin?.kind === 'card-partial'
              ? () => matchingPickupRecords(project, listProjectLibraryRecords()) : listProjectLibraryRecords,
            createRecord: createProjectLibraryRecord,
            saveRecord: saveProjectLibraryRecord,
          }),
        });
      }
    } catch { /* the notes are a convenience; the install already succeeded */ }
    return result;
  }, [serializeProject, cardBinding, autosaveEnabled, cardDraft, saveBrowserRecovery]);
  const hasSavedCardPickup = useCallback(({ project, marker }, { fresh = false } = {}) => {
    if (project?.origin?.kind !== 'card-partial' || marker.revision !== 0 || !isProjectLifecycleMarkerCurrent(marker)) return false;
    const svg = svgRecoveryRef.current;
    if (!fresh && svg?.generation === marker.generation && svg.after === projectFingerprintRef.current
      && svg.after === JSON.stringify(project)) project = svg.project;
    const pickup = pickupRecoveryRef.current;
    const original = pickup?.source && !pickup.pending && pickup.generation === marker.generation
      && pickup.revision === marker.revision && pickup.firstView === JSON.stringify(project);
    if (fresh && (!original || pickup.firstView !== projectFingerprintRef.current)) return false;
    const records = listProjectLibraryRecords();
    const matches = matchingPickupRecords(original ? pickup.source : project, records, { leaving: !fresh });
    // An offline layout can already have several identical, unbound copies.
    // Leaving that untouched view needs no new slot. Never pick one of those
    // records for editing or use this shortcut as fresh installation evidence.
    if (!fresh && !original && !project.cardBinding && matches.length > 1) {
      // An untouched tab view may share its complete contents with both a
      // clean recovery and an edited draft. Only the clean recovery counts.
      const clean = row => Number.isSafeInteger(row.createdAt) && row.createdAt > 0 && row.createdAt === row.updatedAt;
      return !pickup?.pending && !projectLifecycleRef.current.restored && !hasUnsavedChanges(projectLifecycleRef.current)
        && !readKeepOwed().includes(project.id) && !readActiveProjectLibraryRecordId()
        && (projectFingerprintRef.current === JSON.stringify(project) || svg?.project === project)
        && project.layout && !project.layout.svgText && !project.layout.layers?.length && !project.layout.backgroundImage
        && new Set(matches.map(row => row.id)).size === matches.length
        && matches.every(row => row.id)
        && (matches.every(clean) || (matches.some(clean) && isPassivePickerView(readProjectLifecycle, project, marker)));
    }
    if (matches.length || fresh) return matches.length === 1;
    // Opening an older partial directly can add its first verified binding.
    // After a reload this receipt alone must not fork the active document.
    // It never makes the unbound record a destination for future edits.
    const installed = currentInstallation(projectLifecycleRef.current);
    const { cardBinding: binding, ...unbound } = project;
    if (!installed?.verified || !binding || binding.cardId !== project.origin.cardId
      || binding.cardId !== installed.cardId || binding.projectRevision !== installed.projectRevision) return false;
    const prior = matchingPickupRecords(unbound, records, { leaving: true });
    return prior.length === 1 && !prior[0].project.cardBinding && prior[0].id === readActiveProjectLibraryRecordId();
  }, [isProjectLifecycleMarkerCurrent]);
  // Reads the live lifecycle (not the render snapshot), so a caller that has
  // just replaced the project can record the installation against the
  // generation/revision that replacement actually produced.
  const readProjectLifecycle = useCallback(() => projectLifecycleRef.current, []);
  const reverifyProjectInstallation = useCallback(
    evidence => dispatchProjectLifecycle({ type: 'reverified', evidence }),
    [],
  );
  const commitProjectStateWithoutEdit = useCallback(commit => {
    commitBaseline();
    commit();
  }, []);
  const markCardLookConfirmed = useCallback(look => {
    setConfirmedCardLook(look ? JSON.parse(JSON.stringify(look)) : null);
  }, []);

  return (
    <ProjectContext.Provider value={{
      // Layout
      strips, allStrips, setStrips, layoutHasLights,
      starterPending,
      viewBox, setViewBox,
      svgText, setSvgText,
      hidden,  setHidden,
      projectWarnings,
      layoutLayers,      setLayoutLayers,
      layoutDensity,     setLayoutDensity,
      layoutPxPerMm,     setLayoutPxPerMm,
      layoutEditCounts,  setLayoutEditCounts,
      layoutStripCountOverrides, setLayoutStripCountOverrides,
      layoutStripDensities, setLayoutStripDensities,
      layoutLayerGroups, setLayoutLayerGroups,
      layoutGroupings, setLayoutGroupings, updateLayoutGroupings,
      layoutSymmetry, setLayoutSymmetry, layoutSymmetryOfferDismissed, setLayoutSymmetryOfferDismissed,
      sidesMirrored, setSidesMirrored,
      sectionFamilies, setSectionFamilies,
      layoutLayerOrder,  setLayoutLayerOrder,
      woodStack, setWoodStack,
      patchBoard,        setPatchBoard,
      updatePatchBoard,
      wiring, updateWiring, compiledWiring, sideReflections, applyRunSectionConversion,
      sectionTargets, deriveProjectSectionTargets,
      updateStripKaleidoscope,
      replaceLayoutGeometry, mapArtworkStrips, recoverCardArtwork,
      // Layout undo/redo (single shared snapshot stack)
      pushLayoutHistory, undoLayout, redoLayout, layoutHistoryError,
      layoutHistLen,     layoutFutLen,
      // Layout selection (reducer-owned; consumed from step 9 on)
      selection,
      selectStrip,       selectStrips,
      toggleStripSel,
      selectLayer,       selectPaths,
      togglePathSel,     clearLayoutSelection,
      renameLayoutSelection,
      projectRevision, projectLoading,
      projectLifecycle,
      projectLifecycleLabel: lifecycleLabel(projectLifecycle),
      projectHasUnsavedChanges: hasUnsavedChanges(projectLifecycle),
      confirmedCardLook,
      // Pattern
      activePatternId, setActivePatternId,
      palette,         setPalette,
      masterSpeed,     setMasterSpeed,
      masterBrightness, setMasterBrightness,
      masterSaturation, setMasterSaturation,
      gammaEnabled,    setGammaEnabled,
      gammaValue,      setGammaValue,
      masterHueShift,  setMasterHueShift,
      patternParams,   setPatternParams,
      bpm,             setBpm,
      projectId, setProjectId,
      projectName,     setProjectName,
      origin,          setOrigin,
      expressionScenes, setExpressionScenes,
      designedLooks, keepDesignedLook, replaceKeptLook, renameKeptLook, removeKeptLook,
      motionSmoothing, setMotionSmoothing,
      // Timeline
      showDuration,    setShowDuration,
      timelinePlaying, setTimelinePlaying,
      timelinePlayhead, setTimelinePlayhead,
      // Live recording
      liveRecording,   setLiveRecording,
      liveQuantize,    setLiveQuantize,
      // Symmetry
      symSettings,     setSymSettings,
      // Audio
      audioBands,      setAudioBands,
      // WLED
      wledIp,          setWledIp,
      wledConnected,   wledTransport,
      wledError,
      wledConnect,     wledDisconnect,
      wledPush,        wledGetInfo,
      wledGetState,
      usbLedConnected, usbLedConnecting,
      usbLedStatus,    usbLedLastError,
      usbLedColorOrder,
      usbLedConnect,   usbLedDisconnect,
      usbLedCommand,   usbLedApplyColorOrder,
      usbLedCalibrateColorOrder,
      usbLedCycleColorOrder,
      usbLedApplyPixelCount,
      usbLedRefreshStatus,
      pushOutputFrame,
      wledSegmentMap,  setWledSegmentMap,
      physicalControls, setPhysicalControls,
      controllerProfiles, setControllerProfiles,
      activeControllerId, setActiveControllerId,
      standaloneController, setStandaloneController,
      portRoles, setPortRoles,
      // Project persistence
      serializeProject,
      flushProjectAutosave,
      saveBeforeStudioReload,
      flushProjectAutosaveForNavigation,
      prepareOnlineCardHandoff,
      loadProject: replaceProject,
      replaceProject,
      replaceWithNewProject,
      requestReplacementConfirmation,
      projectReplacementPending: Boolean(pendingReplacement),
      markProjectPersisted,
      markProjectEdited,
      isProjectLifecycleMarkerCurrent,
      markProjectInstalled,
      hasSavedCardPickup,
      readProjectLifecycle,
      reverifyProjectInstallation,
      commitProjectStateWithoutEdit,
      markCardLookConfirmed,
      registerProjectSnapshotContributor,
      readStudioFingerprints,
      newProject,
      lastSaved,
      autosaveStatus,
      projectRepository: repository,
      projectRepositorySource: repository?.source || { kind: 'browser', label: 'This browser' },
    }}>
      {children}
      {pendingReplacement &&
        <div ref={replacementBackdropRef} className="project-replacement-backdrop">
          <section
            ref={replacementDialogRef}
            className="project-replacement-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="project-replacement-title"
          >
            <h2 id="project-replacement-title">Replace current project?</h2>
            <p><strong>{pendingReplacement.currentName}</strong> has changes that are not saved in the browser or a file.</p>
            <p>Replace it with <strong>{pendingReplacement.incomingName}</strong>?</p>
            <div className="project-replacement-actions">
              <button ref={keepEditingRef} type="button" className="btn" onClick={() => dismissReplacement(false)}>Keep editing</button>
              <button type="button" className="btn primary" onClick={() => dismissReplacement(true)}>Replace project</button>
            </div>
          </section>
        </div>
      }
    </ProjectContext.Provider>
  );
}

export function useProject() {
  return useContext(ProjectContext);
}

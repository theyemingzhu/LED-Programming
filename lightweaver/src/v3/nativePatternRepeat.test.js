import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lifecycleLabel } from '../lib/projectLifecycle.js';
import { ALL_SECTIONS_TARGET_ID, normalizeSectionVisualLook } from '../lib/sectionLookModel.js';

// Exercise the Patterns handler through its existing preview boundary. A
// merely highlighted tile may describe the runtime, not the saved design.
const source = readFileSync(new URL('./lw-pattern.jsx', import.meta.url), 'utf8');
const start = source.indexOf('const selectCard =');
const handler = source.slice(start, source.indexOf('    useEffect(() => {', start));
const ocean = normalizeSectionVisualLook({ patternId: 'ocean', speed: 0.61, hueShift: 14 });
const fire = normalizeSectionVisualLook({ patternId: 'fire' });
const id = 'lw-020304051617';
const installation = { verified: true, cardId: id, projectRevision: 1, projectFingerprint: 'a'.repeat(16) };
const life = { editedRevision: 0, installedRevision: 0, installation };
const cardLifecycle = { state: 'ready', exactCard: true, exactProject: true,
  projectIdRelationship: 'same', installedControlsReady: true };

function press({ pattern = 'ocean', status = {}, ...override } = {}) {
  const readiness = { ...installation, projectId: 'tree', bootId: 'boot', currentPatternId: 'ocean', ...status };
  const cardLink = { card: { id }, validatedBootId: 'boot', readiness };
  const pieceHasLook = lifecycleLabel(life, { cardLink, cardLifecycle, projectId: 'tree' }) === 'Installed on card';
  const drafts = [], edits = [], previews = [];
  const context = {
    handoffInvalid: false, cancelRestartPick() {}, active: true, document: { hidden: false },
    switchingCard: false, cardSwitchPending: () => false, layersMode: false, comp: null, previewNeedsLab: false,
    REAL_PATTERN_BY_ID: new Map([['ocean', {}], ['fire', {}]]), ALL_SECTIONS_TARGET_ID,
    cardLink, cardPlayingId: 'ocean', pieceHasLook, pieceIsOurs: true, appliedInPlace: null, saveRestarting: false,
    restoringCardConnection: false, holdPreviewSave: false, storing: false, savingLayoutCopy: false,
    editingSavedLook: { id: 'card-fire', defaultLook: fire }, hasUnsavedLookChanges: false, draftLooks: {},
    selectedTarget: { id: 'all', kind: 'all', look: ocean }, look: ocean, uniformSectionLook: ocean,
    standaloneController: { defaultLook: ocean }, savedGlobalLookKey: JSON.stringify(ocean),
    setActivePatternId: value => edits.push(value), setLookSaveState() {}, normalizeSectionVisualLook,
    updatePreviewLook: patch => {
      const next = normalizeSectionVisualLook({ ...context.look, ...patch });
      drafts.push(next);
      return next;
    },
    scheduleBrowseLivePreview: (look, target) => previews.push([look, target.id]),
    ...override,
  };
  const select = Function(...Object.keys(context), handler + '\nreturn selectCard;')(...Object.values(context));
  select({ id: pattern }, { trustedTile: true });
  return { drafts, edits, previews };
}

test('repeating the installed whole Ocean over a retained Fire look previews once without creating an edit', () => {
  assert.deepEqual(press(), { drafts: [], edits: [], previews: [[ocean, 'all']] });
});

test('a real edit, stale receipt, other section or different tuning keeps the normal edit path', () => {
  for (const change of [
    { pattern: 'fire' }, { selectedTarget: { id: 'section', kind: 'section' } },
    { status: { cardId: 'lw-010203040518' } }, { status: { bootId: 'restart' } },
    { status: { projectId: 'other' } }, { status: { projectRevision: 2 } },
    { status: { projectFingerprint: 'b'.repeat(16) } }, { status: { currentPatternId: 'fire' } },
    { uniformSectionLook: null }, { uniformSectionLook: { ...ocean, speed: 0.85 } },
    { standaloneController: { defaultLook: fire }, savedGlobalLookKey: JSON.stringify(fire) },
    { standaloneController: { defaultLook: { ...ocean, hueShift: 8 } }, savedGlobalLookKey: JSON.stringify({ ...ocean, hueShift: 8 }) },
    { draftLooks: { section: fire } }, { appliedInPlace: { patternId: 'ocean' } },
    { holdPreviewSave: true }, { hasUnsavedLookChanges: true },
  ]) {
    const result = press(change);
    assert.equal(result.drafts.length, 1, JSON.stringify(change));
    assert.equal(result.previews.length, 1);
  }
});

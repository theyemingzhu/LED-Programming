import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PHYSICAL_PREVIEW_FAILURE_MESSAGE,
  cardActionReducer,
  cardActionStatusLabel,
  physicalPreviewState,
  physicalPreviewStatusLabel,
  unverifiedDraftTargets,
  classifyCardActionFailure,
  createCardActionState,
  needsStripDiscovery,
  stripDiscoveryStep,
  STRIP_DISCOVERY_BLANK_MESSAGE,
  STRIP_DISCOVERY_LABEL,
  STRIP_DISCOVERY_ROUTE,
} from './cardAction.js';

test('inconclusive playback verification leaves a manual retry without claiming delivery', () => {
  const outcome = classifyCardActionFailure({ reason: 'preview-read-unavailable' });
  assert.equal(outcome.actionId, 'retry');
  assert.equal(outcome.actionLabel, 'Try again');
  assert.match(outcome.message, /could not verify playback/);
  assert.doesNotMatch(outcome.message, /reached|recover|restart/i);
});

test('a matching pattern name cannot confirm a failed preview or an earlier revision', () => {
  const same = { cardPatternId: 'plasma', screenPatternId: 'plasma', connected: true };
  const sending = cardActionReducer(createCardActionState({ confirmedRevision: 7 }), { type: 'start', revision: 8 });
  const failed = cardActionReducer(sending, { type: 'fail', revision: 8 });
  assert.equal(physicalPreviewStatusLabel(failed, same), 'Previewing in Studio');
  assert.equal(physicalPreviewStatusLabel(cardActionReducer(failed, { type: 'confirm', revision: 7 }), same), 'Previewing in Studio');
  const retry = cardActionReducer(failed, { type: 'start', revision: 9 });
  assert.equal(physicalPreviewStatusLabel(retry, same), 'Sending to Lightweaver');
  assert.equal(physicalPreviewStatusLabel(cardActionReducer(retry, { type: 'confirm', revision: 9 }), same), 'Preview sent to card');
});

test('an interrupted check or a restored unverified draft cannot inherit playback from a status poll', () => {
  const same = { cardPatternId: 'plasma', screenPatternId: 'plasma', connected: true };
  assert.equal(physicalPreviewStatusLabel(createCardActionState(), { ...same, unverified: true }), 'Previewing in Studio');
  assert.equal(physicalPreviewStatusLabel(createCardActionState(), same), 'Playing on the card');
});

test('a matching name never lifts the quiet-save hold until verification succeeds', () => {
  const same = { cardPatternId: 'plasma', screenPatternId: 'plasma', connected: true };
  for (const status of ['pending', 'failed', 'idle']) {
    const result = physicalPreviewState({ status }, { ...same, unverified: status === 'idle' });
    assert.equal(result.following, false);
    assert.equal(result.held, true);
  }
  const verified = physicalPreviewState({ status: 'confirmed' }, same);
  assert.equal(verified.following, true);
  assert.equal(verified.held, false);
  assert.equal(physicalPreviewState({ status: 'confirmed' }, { ...same, lightsOff: true }).following, false);
});

test('an installed design shows verification in place of a save prompt until a choice is verified', () => {
  const response = { connected: true, autoStores: true, cardPatternId: 'plasma', screenPatternId: 'plasma' };
  const cue = (status, input) => physicalPreviewState({ status }, { ...response, ...input }).saveCue;
  assert.equal(cue('pending'), 'checking-preview');
  assert.equal(cue('idle', { checking: true, unverified: true }), 'checking-preview');
  assert.equal(cue('failed', { failure: 'preview-read-unavailable' }), 'retry-preview');
  assert.equal(cue('idle', { unverified: true }), 'retry-preview');
  assert.equal(cue('confirmed'), '');
  assert.equal(cue('idle'), '');
  for (const change of [{ autoStores: false }, { connected: false }, { failure: 'section-layout-mismatch' },
    { failure: 'wrong-card' }, { failure: 'runtime-state-unconfirmed' }]) {
    assert.equal(cue('failed', { unverified: true, ...change }), '');
  }
});

test('an unverified section holds its own draft after leaving and reopening Patterns', () => {
  const drafts = { whole: { patternId: 'fire' }, section: { patternId: 'plasma', speed: 4 } };
  const checks = { section: { cardId: 'first', look: JSON.stringify(drafts.section) } };
  const restored = JSON.parse(JSON.stringify({ drafts, checks }));
  assert.deepEqual(unverifiedDraftTargets(restored.checks, restored.drafts, 'first'), ['section']);
  assert.deepEqual(unverifiedDraftTargets(checks, drafts, 'other'), []);
  assert.deepEqual(unverifiedDraftTargets(checks, { ...drafts, section: { patternId: 'plasma', speed: 5 } }, 'first'), []);
  assert.deepEqual(unverifiedDraftTargets(checks, {}, 'first'), []);
  assert.deepEqual(unverifiedDraftTargets({}, drafts, 'first'), []);
});

test('classifies old card software without exposing the thrown message', () => {
  for (const reason of ['identity-missing', 'firmware-too-old']) {
    assert.deepEqual(
      classifyCardActionFailure({ reason, message: '<script>owned</script>' }),
      {
        code: reason,
        message: 'This card is running old software and cannot report which preview command it applied. Update the card, then retry.',
        actionId: 'update-card',
        actionLabel: 'Update card',
      },
    );
  }
});

test('classifies the wrong card with an explicit identity recovery', () => {
  assert.deepEqual(classifyCardActionFailure({ reason: 'wrong-card' }), {
    code: 'wrong-card',
    message: 'Studio reached a different Lightweaver card. Reconnect the expected card, or explicitly choose this card.',
    actionId: 'reconnect-card',
    actionLabel: 'Reconnect card',
  });
});

test('uses the first recognized value across reason and code', () => {
  assert.deepEqual(
    classifyCardActionFailure({ reason: 'bridge', code: 'wrong-card', message: 'untrusted detail' }),
    {
      code: 'wrong-card',
      message: 'Studio reached a different Lightweaver card. Reconnect the expected card, or explicitly choose this card.',
      actionId: 'reconnect-card',
      actionLabel: 'Reconnect card',
    },
  );
  assert.equal(classifyCardActionFailure({ reason: 'untrusted', code: 'bridge-timeout' }).code, 'timeout');
  assert.equal(classifyCardActionFailure({ reason: 'untrusted', code: 'also-untrusted' }).code, 'unknown');
});

test('classifies a missing local bridge with a card-page recovery', () => {
  assert.deepEqual(classifyCardActionFailure({ reason: 'bridge-missing' }), {
    code: 'bridge-missing',
    message: 'The local card page is not open. Reopen it, then retry the preview command.',
    actionId: 'open-card-page',
    actionLabel: 'Open card page',
  });
});

test('classifies timeouts and a closed card page with a bounded retry', () => {
  for (const reason of ['timeout', 'bridge-timeout', 'card-page-closed']) {
    assert.deepEqual(classifyCardActionFailure({ reason }), {
      code: 'timeout',
      message: 'The card did not answer in time. Reconnect if needed, then retry the preview command.',
      actionId: 'retry',
      actionLabel: 'Retry',
    });
  }
});

test('classifies a card rejection with fixed inspection guidance', () => {
  assert.deepEqual(classifyCardActionFailure({ code: 'card-rejected', message: 'user-controlled rejection' }), {
    code: 'card-rejected',
    message: 'The card rejected the preview command. Open the card page to inspect the reported problem before retrying.',
    actionId: 'open-card-page',
    actionLabel: 'Open card page',
  });
});

test('classifies missing runtime state proof without claiming visible output', () => {
  assert.deepEqual(classifyCardActionFailure({ reason: 'runtime-state-unconfirmed' }), {
    code: 'runtime-state-unconfirmed',
    message: 'The preview reached the card, but its runtime did not report which pattern or revision it applied. Recover the lights, then verify them in person.',
    actionId: 'recover-lights',
    actionLabel: 'Recover lights',
  });
});

test('unknown failures remain bounded, never render arbitrary thrown text, and still offer a way on', () => {
  const failure = classifyCardActionFailure(new Error('private host response with <script>markup</script>'));
  assert.deepEqual(failure, {
    code: 'unknown',
    message: 'The preview command could not be verified. Check the card connection and try again.',
    // Deliberately NOT actionless. The bounded message is what protects the
    // owner from the card's raw text; leaving them with nothing to press is a
    // different harm, and it was the commonest dead end in the product —
    // every unclassified HTTP refusal arrived here.
    actionId: 'retry',
    actionLabel: 'Try again',
  });
  assert.ok(failure.message.length < 160);
  assert.doesNotMatch(failure.message, /private|script|markup/);
});

test('the card\u2019s own status code is enough to classify a refusal it explained', () => {
  const booting = classifyCardActionFailure(Object.assign(new Error('card returned 423'), { reason: 'http', status: 423 }));
  assert.equal(booting.code, 'not-ready');
  assert.equal(booting.actionId, 'retry');
  assert.match(booting.message, /starting up/);

  const refused = classifyCardActionFailure(Object.assign(new Error('card returned 422'), { reason: 'http', status: 422 }));
  assert.equal(refused.code, 'refused');
  assert.equal(refused.actionId, 'open-card-page');

  // A named reason still wins over the status.
  const wrongCard = classifyCardActionFailure(Object.assign(new Error('x'), { reason: 'wrong-card', status: 423 }));
  assert.equal(wrongCard.code, 'wrong-card');
});

test('card actions become confirmed only after acknowledgement', () => {
  let state = createCardActionState({ confirmedRevision: 3 });
  state = cardActionReducer(state, { type: 'start', revision: 4 });
  assert.equal(state.status, 'pending');
  assert.equal(state.confirmedRevision, 3);
  assert.equal(state.conflictsDisabled, true);
  state = cardActionReducer(state, { type: 'confirm', revision: 4 });
  assert.equal(state.status, 'confirmed');
  assert.equal(state.confirmedRevision, 4);
  assert.equal(cardActionStatusLabel(state), 'Applied by Lightweaver runtime');
});

test('failure preserves the prior confirmed revision and can retry', () => {
  let state = createCardActionState({ confirmedRevision: 7 });
  state = cardActionReducer(state, { type: 'start', revision: 8 });
  state = cardActionReducer(state, { type: 'fail', revision: 8, error: 'Card did not answer' });
  assert.equal(state.status, 'failed');
  assert.equal(state.confirmedRevision, 7);
  assert.equal(state.error, 'Card did not answer');
  state = cardActionReducer(state, { type: 'retry' });
  assert.equal(state.status, 'pending');
  assert.equal(state.pendingRevision, 8);
  assert.equal(state.conflictsDisabled, true);
});

test('card action labels distinguish Studio preview, sending, and runtime acknowledgement', () => {
  let state = createCardActionState();
  assert.equal(cardActionStatusLabel(state), 'Previewing in Studio');
  state = cardActionReducer(state, { type: 'start', revision: 11 });
  assert.equal(cardActionStatusLabel(state), 'Sending to Lightweaver');
  state = cardActionReducer(state, { type: 'confirm', revision: 11 });
  assert.equal(cardActionStatusLabel(state), 'Applied by Lightweaver runtime');
});

test('superseded confirmations and failures cannot replace the latest physical intent', () => {
  let state = createCardActionState({ confirmedRevision: 2 });
  state = cardActionReducer(state, { type: 'start', revision: 3 });
  state = cardActionReducer(state, { type: 'start', revision: 4 });
  const afterOldConfirm = cardActionReducer(state, { type: 'confirm', revision: 3 });
  assert.strictEqual(afterOldConfirm, state);
  const afterOldFailure = cardActionReducer(state, { type: 'fail', revision: 3, error: 'late failure' });
  assert.strictEqual(afterOldFailure, state);
  state = cardActionReducer(state, { type: 'confirm', revision: 4 });
  assert.equal(state.confirmedRevision, 4);
});

test('preview command failure does not claim knowledge of physical lights', () => {
  assert.equal(
    PHYSICAL_PREVIEW_FAILURE_MESSAGE,
    'Studio changed, but the card did not verify that it applied the preview command. Reconnect and retry.',
  );
  assert.doesNotMatch(PHYSICAL_PREVIEW_FAILURE_MESSAGE, /\bphysical\b|\blights?\b/i);
  let state = cardActionReducer(createCardActionState(), { type: 'start', revision: 9 });
  state = cardActionReducer(state, { type: 'fail', revision: 9 });
  assert.equal(state.error, PHYSICAL_PREVIEW_FAILURE_MESSAGE);
  assert.equal(state.confirmedRevision, null);
});

test('a card with no strips recorded is routed to discovery, never to Layout', () => {
  const discovery = {
    id: 'find-my-strips',
    label: 'Find my strips',
    route: 'screen=discovery',
    message: 'This card has no strips recorded yet. Find its strips first.',
  };
  // The connection flow's blank-card verdict.
  assert.deepEqual({ ...stripDiscoveryStep({ actionId: 'card-needs-project' }) }, discovery);
  // Readiness said blank, whatever the connection flow decided to show.
  assert.deepEqual({ ...stripDiscoveryStep({ readinessState: 'blank' }) }, discovery);
  assert.equal(STRIP_DISCOVERY_ROUTE, discovery.route);
  assert.equal(STRIP_DISCOVERY_LABEL, discovery.label);
  assert.equal(STRIP_DISCOVERY_BLANK_MESSAGE, discovery.message);
});

test('a commissioned card is left alone by the discovery routing', () => {
  for (const input of [
    {},
    { actionId: 'ready-local-card', readinessState: 'connected' },
    { actionId: 'wrong-card', readinessState: 'identity-mismatch' },
    { actionId: 'needs-safe-recovery', readinessState: 'not-ready' },
  ]) {
    assert.equal(needsStripDiscovery(input), false, JSON.stringify(input));
    assert.equal(stripDiscoveryStep(input), null);
  }
});

test('the bench card discovery just installed is never routed back into discovery', () => {
  // Discovery's exit is installing the owner's real project over the bench
  // config (cardAccess:'bench', src/lib/cardInstallGate.js). A card that reads
  // Ready because discovery wrote that config must therefore be left alone —
  // sending it back to "Find my strips" would close the only way out.
  assert.equal(needsStripDiscovery({ readinessState: 'connected', benchProject: true }), false);
  assert.equal(stripDiscoveryStep({ readinessState: 'connected', benchProject: true }), null);
  // The route opens on the card's own report of having no project, and on
  // nothing else — an unrecognised fact must never widen it.
  assert.equal(needsStripDiscovery({ readinessState: 'connected', anythingElse: true }), false);
});

test('the Looks status line says when the card is already playing the pattern on screen', () => {
  const idle = {};
  assert.equal(physicalPreviewStatusLabel(idle, { cardPatternId: 'ocean', screenPatternId: 'ocean', connected: true }), 'Playing on the card');
  assert.equal(physicalPreviewStatusLabel(idle, { cardPatternId: 'fire', screenPatternId: 'ocean', connected: true }), 'Previewing in Studio');
  assert.equal(physicalPreviewStatusLabel(idle, { cardPatternId: 'ocean', screenPatternId: 'ocean', connected: false }), 'Previewing in Studio');
  assert.equal(physicalPreviewStatusLabel(idle, { cardPatternId: 'ocean', screenPatternId: 'ocean', connected: true, lightsOff: true }), 'Previewing in Studio');
  assert.equal(physicalPreviewStatusLabel(idle, { cardPatternId: '', screenPatternId: '', connected: true }), 'Previewing in Studio');
  assert.equal(physicalPreviewStatusLabel({ status: 'pending' }, { cardPatternId: 'ocean', screenPatternId: 'ocean', connected: true }), 'Sending to Lightweaver');
  assert.equal(physicalPreviewStatusLabel({ status: 'confirmed' }, { cardPatternId: 'fire', screenPatternId: 'ocean', connected: true }), 'Preview sent to card');
});

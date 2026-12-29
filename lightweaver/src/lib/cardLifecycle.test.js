import test from 'node:test';
import assert from 'node:assert/strict';

import {
  cardFooterNeedsSave,
  deriveCardLifecycle,
  directConnectHeading,
  directConnectVerdictCopy,
  studioTypedLedCount,
} from './cardLifecycle.js';

const READY_LINK = Object.freeze({
  state: 'connected-direct',
  card: { id: 'lw-card-a' },
  expectedCard: { id: 'lw-card-a' },
  readiness: {
    cardId: 'lw-card-a',
    bootId: 'boot-2',
    runtimePhase: 'ready',
    commandReady: true,
    outputReady: true,
    playbackReady: true,
    knownGoodProject: true,
    projectId: 'piece-a',
    projectRevision: 7,
    projectFingerprint: 'a'.repeat(64),
  },
});

// Bench card lw-b0fe81f61b44, 2026-11-19: an update attempt had rolled back two
// days earlier. The card was on the current release, playing, command-ready —
// and repeated `firmwareUpdate.phase: 'rolled-back'` on every status read, as
// it does until it restarts. Studio read that as a live failure: "Update rolled
// back" in the footer of every screen and setup held on "the last card
// operation failed", whose only button re-read the same flag.
test('a past rollback on a card that is ready again is history, not a failure', () => {
  const rolledBack = { phase: 'rolled-back', rollbackReason: 'new-slot-rollback-detected', restoredBuildNumber: 2407 };
  const link = { ...READY_LINK, readiness: { ...READY_LINK.readiness, firmwareUpdate: rolledBack } };
  const project = { id: 'piece-a', revision: 7, fingerprint: 'a'.repeat(64) };

  const settled = deriveCardLifecycle({ link, project });
  assert.equal(settled.state, 'ready');
  assert.equal(settled.label, 'Connected');
  assert.equal(settled.reason, '');
  assert.equal(settled.pastUpdateRolledBack, true, 'the fact is kept for the update screen to mention');

  // An update THIS Studio is running, or was running, still stops the owner.
  const own = deriveCardLifecycle({ link, project, update: { phase: 'rolled-back', reason: 'boot-health-failed' } });
  assert.equal(own.state, 'update-rolled-back');
  assert.equal(own.pastUpdateRolledBack, false);

  // And a card that rolled back and is NOT healthy is still a failure.
  const unwell = deriveCardLifecycle({ link: { ...link, readiness: { ...link.readiness, outputReady: false } }, project });
  assert.equal(unwell.state, 'update-rolled-back');
});

test('one lifecycle orders exact failures ahead of generic connection copy', () => {
  const cases = [
    [{ link: { state: 'disconnected' } }, 'disconnected', 'Not connected', 'connect-card'],
    [{ link: { state: 'connecting' } }, 'connecting', 'Connecting', 'connect-card'],
    [{ link: { state: 'disconnected', reason: 'found-unpaired' } }, 'found-unpaired', 'Found, pair', 'pair-card'],
    [{ link: { state: 'connecting', activity: 'recovering' } }, 'recovering', 'Recovering', 'recover-operation'],
    [{ link: { state: 'reconnecting' } }, 'reconnecting', 'Card stopped responding', 'reconnect-card'],
    [{ link: { state: 'revalidating', reason: 'card-restarted' } }, 'verifying', 'Card restarted, verifying', 'reconnect-card'],
    [{ link: { reason: 'wrong-card' } }, 'wrong-card', 'Wrong card', 'connect-card'],
    [{ update: { phase: 'rolled-back', reason: 'boot-health-failed' } }, 'update-rolled-back', 'Update rolled back', 'recover-operation'],
    [{ update: { phase: 'sending' } }, 'updating', 'Updating card', 'recover-operation'],
    [{ update: { phase: 'restarting' } }, 'update-recovering', 'Restarting card', 'recover-operation'],
    [{ update: { phase: 'blocked', reason: 'wrong-card' } }, 'wrong-card', 'Wrong card', 'connect-card'],
    [{ update: { phase: 'blocked', reason: 'target-mismatch' } }, 'target-mismatch', 'Needs attention', 'update-firmware'],
    [{ update: { phase: 'blocked', reason: 'project-changed' } }, 'project-changed', 'Needs attention', 'load-matching-project'],
    [{ link: { reason: 'firmware-too-old' } }, 'update-required', 'Needs attention', 'update-firmware'],
    [{ link: { ...READY_LINK, cardBlank: true } }, 'setup-required', 'Needs project', 'install-project'],
    // Not "Needs attention": a healthy card holding the same project at an
    // older revision needs saving, not rescuing, and the alarming label was
    // what made owners stop trusting an otherwise correct screen.
    [{ link: READY_LINK, project: { id: 'piece-b', revision: 7, fingerprint: 'b'.repeat(64) } }, 'project-mismatch', 'Save to card', 'load-matching-project'],
    [{ link: READY_LINK, project: { id: 'piece-a', revision: 7, fingerprint: 'a'.repeat(64) } }, 'ready', 'Connected', 'open-patterns'],
    [{
      link: { ...READY_LINK, readiness: { ...READY_LINK.readiness, requestedPixels: 41 } },
      project: { id: 'piece-a', revision: 7, fingerprint: 'a'.repeat(64), totalPixels: 39 },
    }, 'length-mismatch', 'Save to card', 'save-led-count'],
    [{ link: { ...READY_LINK, readiness: { ...READY_LINK.readiness, commandReady: false, firmwareUpdate: { phase: 'rolled-back', rollbackReason: 'health-check-failed' } } } }, 'update-rolled-back', 'Update rolled back', 'recover-operation'],
  ];

  for (const [input, state, label, setupTaskId] of cases) {
    assert.deepEqual(
      { state: deriveCardLifecycle(input).state, label: deriveCardLifecycle(input).label, setupTaskId: deriveCardLifecycle(input).setupTaskId },
      { state, label, setupTaskId },
    );
  }
});

test('a starter project count does not call a 256-headroom card Lights counted', () => {
  const stillFinding = deriveCardLifecycle({
    link: {
      ...READY_LINK,
      readiness: {
        ...READY_LINK.readiness,
        provisionalSetup: true,
        projectId: 'lightweaver-bench-discovery-v1',
        led: { pixels: 256 },
        outputs: [{ pin: 18, pixels: 256 }],
      },
    },
    project: {
      id: 'untitled',
      layout: { strips: [{ pixelCount: 37 }] },
    },
  });
  assert.equal(stillFinding.state, 'discovery-setup');
  assert.equal(stillFinding.label, 'Finding lights');
});

test('a counted strip on temporary setup is not still Finding lights', () => {
  const counted = deriveCardLifecycle({
    link: {
      ...READY_LINK,
      readiness: {
        ...READY_LINK.readiness,
        provisionalSetup: true,
        projectId: 'lightweaver-bench-discovery-v1',
        led: { pixels: 41 },
        outputs: [{ pin: 18, pixels: 41 }],
      },
    },
    project: {
      id: 'lightweaver-bench-discovery-v1',
      layout: { strips: [{ pixelCount: 41 }] },
    },
  });
  assert.equal(counted.state, 'discovery-setup');
  assert.equal(counted.label, 'Lights counted');
});

test('a legacy card reporting no fingerprint is ready only through a verified legacy binding', () => {
  const legacyLink = {
    ...READY_LINK,
    readiness: { ...READY_LINK.readiness, projectRevision: 0, projectFingerprint: '' },
  };
  // The verified installation record made against the empty value stands in…
  const bound = deriveCardLifecycle({
    link: legacyLink,
    project: { id: 'piece-a', revision: 0, fingerprint: 'f'.repeat(64), legacyFingerprintBinding: true },
  });
  assert.equal(bound.state, 'ready');
  assert.equal(bound.exactProject, true);
  // …but without that record the empty answer proves nothing.
  const unbound = deriveCardLifecycle({
    link: legacyLink,
    project: { id: 'piece-a', revision: 0, fingerprint: 'f'.repeat(64) },
  });
  assert.equal(unbound.state, 'project-mismatch');
  // A card that reports a real fingerprint must still match it exactly.
  const conflicting = deriveCardLifecycle({
    link: READY_LINK,
    project: { id: 'piece-a', revision: 7, fingerprint: 'b'.repeat(64), legacyFingerprintBinding: true },
  });
  assert.equal(conflicting.state, 'project-mismatch');
});

test('safe commands require the exact ready installed project', () => {
  const input = {
    link: READY_LINK,
    project: { id: 'piece-a', revision: 7, fingerprint: 'a'.repeat(64) },
  };
  const ready = deriveCardLifecycle(input);
  assert.equal(ready.state, 'ready');
  assert.equal(ready.exactCard, true);
  assert.equal(ready.exactProject, true);
  assert.equal(ready.safeControlAccess, 'ready');

  const wrongProject = deriveCardLifecycle({
    ...input,
    project: { id: 'piece-b', revision: 7, fingerprint: 'b'.repeat(64) },
  });
  assert.equal(wrongProject.state, 'project-mismatch');
  assert.equal(wrongProject.safeControlAccess, 'project-mismatch');
  assert.equal(wrongProject.setupTaskId, 'load-matching-project');

  const wrongFingerprint = deriveCardLifecycle({
    ...input,
    project: { id: 'piece-a', revision: 7, fingerprint: 'b'.repeat(64) },
  });
  assert.equal(wrongFingerprint.state, 'project-mismatch');

  const wrongRevision = deriveCardLifecycle({
    ...input,
    project: { id: 'piece-a', revision: 8, fingerprint: 'a'.repeat(64) },
  });
  assert.equal(wrongRevision.state, 'project-mismatch');
  assert.equal(wrongRevision.exactRevision, false);
});

test('transport identity and all runtime readiness fields stay fail-closed', () => {
  const project = { id: 'piece-a', revision: 7, fingerprint: 'a'.repeat(64) };
  assert.equal(deriveCardLifecycle({
    link: { ...READY_LINK, expectedCard: { id: 'lw-card-b' } },
    project,
  }).state, 'wrong-card');

  for (const field of ['commandReady', 'outputReady', 'playbackReady']) {
    const lifecycle = deriveCardLifecycle({
      link: { ...READY_LINK, readiness: { ...READY_LINK.readiness, [field]: false } },
      project,
    });
    assert.equal(lifecycle.state, 'attention-required');
    assert.equal(lifecycle.safeControlAccess, 'attention-required');
  }
});

test('a fresh connect with incomplete readiness evidence is confirming, not attention', () => {
  // The card answered on a verified transport but its readiness envelope has
  // not carried the evidence fields yet — that is a probe in flight, and it
  // used to flash "Needs attention" on every connect.
  const freshConnect = deriveCardLifecycle({
    link: {
      state: 'connected-bridge',
      card: { id: 'lw-card-a' },
      expectedCard: { id: 'lw-card-a' },
      readiness: { cardId: 'lw-card-a' },
    },
  });
  assert.equal(freshConnect.state, 'confirming');
  assert.equal(freshConnect.label, 'Checking card');
  assert.equal(freshConnect.setupTaskId, 'reconnect-card');

  // Any single missing evidence boolean keeps it confirming…
  for (const missing of ['knownGoodProject', 'commandReady', 'outputReady']) {
    const readiness = { ...READY_LINK.readiness };
    delete readiness[missing];
    assert.equal(
      deriveCardLifecycle({ link: { ...READY_LINK, readiness } }).state,
      'confirming',
      `missing ${missing}`,
    );
  }
  // …and a missing bootId keeps an unready answer confirming too (the same
  // evidence-incomplete notion classifyCardReadiness applies), while the
  // command gate still rules once every boolean answers true.
  const noBoot = { ...READY_LINK.readiness, commandReady: false };
  delete noBoot.bootId;
  assert.equal(deriveCardLifecycle({ link: { ...READY_LINK, readiness: noBoot } }).state, 'confirming');

  // …but confirming never outranks real failure, update, or blank evidence.
  assert.equal(deriveCardLifecycle({
    link: { state: 'connected-bridge', card: { id: 'lw-card-a' }, readiness: { cardId: 'lw-card-a' }, activity: 'failed' },
  }).state, 'attention-required');
  assert.equal(deriveCardLifecycle({
    link: { state: 'connected-bridge', card: { id: 'lw-card-a' }, readiness: { cardId: 'lw-card-a' }, cardBlank: true },
  }).state, 'setup-required');
  assert.equal(deriveCardLifecycle({
    link: { state: 'connected-bridge', card: { id: 'lw-card-a' }, expectedCard: { id: 'lw-card-b' }, readiness: { cardId: 'lw-card-a' } },
  }).state, 'wrong-card');
  assert.equal(deriveCardLifecycle({
    link: { state: 'connected-bridge', card: { id: 'lw-card-a' }, readiness: { cardId: 'lw-card-a' } },
    update: { phase: 'blocked', reason: 'target-mismatch' },
  }).state, 'target-mismatch');
});

test('complete-but-failed readiness evidence stays attention-required', () => {
  const refused = deriveCardLifecycle({
    link: { ...READY_LINK, readiness: { ...READY_LINK.readiness, commandReady: false } },
  });
  assert.equal(refused.state, 'attention-required');
  assert.equal(refused.label, 'Needs attention');

  const notReady = deriveCardLifecycle({
    link: {
      ...READY_LINK,
      readiness: { ...READY_LINK.readiness, runtimePhase: 'recovering', commandReady: false },
    },
  });
  assert.equal(notReady.state, 'attention-required');
});

test('a ready→ready poll never passes through confirming', () => {
  const project = { id: 'piece-a', revision: 7, fingerprint: 'a'.repeat(64) };
  const first = deriveCardLifecycle({ link: READY_LINK, project });
  const second = deriveCardLifecycle({
    link: { ...READY_LINK, readiness: { ...READY_LINK.readiness } },
    project,
  });
  assert.equal(first.state, 'ready');
  assert.equal(second.state, 'ready');
});

test('project ids match across the card sanitizing boundary instead of stranding a correct card', () => {
  // The card lowercases and slugifies whatever id it was given before storing
  // it, so a raw string comparison reported a permanent project-mismatch for a
  // card that is in fact holding exactly this project.
  const ready = deriveCardLifecycle({
    link: READY_LINK,
    project: { id: 'Piece A', revision: 7, fingerprint: 'A'.repeat(64) },
  });
  assert.equal(ready.exactProject, true);
  assert.equal(ready.state, 'ready');
  assert.equal(ready.setupTaskId, 'open-patterns');

  // Genuinely different ids still refuse.
  const mismatch = deriveCardLifecycle({
    link: READY_LINK,
    project: { id: 'piece-b', revision: 7, fingerprint: 'a'.repeat(64) },
  });
  assert.equal(mismatch.exactProject, false);
  assert.equal(mismatch.state, 'project-mismatch');
});

test('same-project LED count drift is Save to card without opening Setup', () => {
  const matching = { id: 'piece-a', revision: 7, fingerprint: 'a'.repeat(64), totalPixels: 39 };
  const drifted = deriveCardLifecycle({
    link: { ...READY_LINK, readiness: { ...READY_LINK.readiness, requestedPixels: 41 } },
    project: matching,
  });
  assert.equal(drifted.state, 'length-mismatch');
  assert.equal(drifted.label, 'Save to card');
  assert.equal(drifted.setupTaskId, 'save-led-count');
  assert.equal(drifted.exactProject, true);

  const disconnected = deriveCardLifecycle({
    link: { state: 'disconnected' },
    project: matching,
  });
  assert.notEqual(disconnected.state, 'length-mismatch');
  assert.equal(disconnected.label, 'Not connected');

  const otherProject = deriveCardLifecycle({
    link: { ...READY_LINK, readiness: { ...READY_LINK.readiness, requestedPixels: 41 } },
    project: { id: 'piece-b', revision: 7, fingerprint: 'b'.repeat(64), totalPixels: 39 },
  });
  assert.equal(otherProject.state, 'project-mismatch');
  assert.equal(otherProject.setupTaskId, 'load-matching-project');
});

test('install-revision pin still flips Save to card from live layout strips', () => {
  const serialized = {
    id: 'piece-a',
    revision: 7,
    fingerprint: 'a'.repeat(64),
    layout: { strips: [{ id: 'a', pixelCount: 39, pixels: Array.from({ length: 39 }, () => ({})) }] },
  };
  assert.equal(studioTypedLedCount(serialized), 39);
  const drifted = deriveCardLifecycle({
    link: {
      ...READY_LINK,
      readiness: { ...READY_LINK.readiness, requestedPixels: 41, led: { pixels: 41 } },
    },
    project: serialized,
  });
  assert.equal(drifted.state, 'length-mismatch');
  assert.equal(drifted.label, 'Save to card');
  assert.equal(drifted.exactProject, true);
});

test('loading a matching project stays Connected even when the card pin is not the live studio hash', () => {
  // Production jobs pin a short card fingerprint. The live studio hash of the
  // restored snapshot is a different string. Comparing those two used to keep
  // the footer on Save to card after loading the project the card already holds.
  const loaded = {
    id: 'piece-a',
    revision: 7,
    fingerprint: '22b35b359bfa0a4e',
    liveFingerprint: 'a'.repeat(64),
    syncedFingerprint: 'a'.repeat(64),
  };
  const ready = deriveCardLifecycle({
    link: {
      ...READY_LINK,
      readiness: { ...READY_LINK.readiness, projectFingerprint: loaded.fingerprint },
    },
    project: loaded,
  });
  assert.equal(ready.state, 'ready');
  assert.equal(ready.label, 'Connected');
});

test('same-project playlist fingerprint drift is Save to card without opening Setup', () => {
  const matching = { id: 'piece-a', revision: 7, fingerprint: 'a'.repeat(64), syncedFingerprint: 'a'.repeat(64) };
  const drifted = deriveCardLifecycle({
    link: READY_LINK,
    project: { ...matching, liveFingerprint: 'b'.repeat(64) },
  });
  assert.equal(drifted.state, 'content-mismatch');
  assert.equal(drifted.label, 'Save to card');
  assert.equal(drifted.setupTaskId, 'save-project');

  const disconnected = deriveCardLifecycle({
    link: { state: 'disconnected' },
    project: { ...matching, liveFingerprint: 'b'.repeat(64) },
  });
  assert.notEqual(disconnected.state, 'content-mismatch');
  assert.equal(disconnected.label, 'Not connected');

  const otherProject = deriveCardLifecycle({
    link: READY_LINK,
    project: { id: 'piece-b', revision: 7, fingerprint: 'c'.repeat(64), liveFingerprint: 'd'.repeat(64) },
  });
  assert.equal(otherProject.state, 'project-mismatch');
  assert.equal(otherProject.setupTaskId, 'load-matching-project');
});

test('cardFooterNeedsSave is true only for Save to card labels', () => {
  assert.equal(cardFooterNeedsSave({ label: 'Save to card' }), true);
  assert.equal(cardFooterNeedsSave({ label: 'Connected' }), false);
  assert.equal(cardFooterNeedsSave({ label: 'Not connected' }), false);
});

// `label` is the FOOTER chip's text and is an errand you press ("Save to
// card"). `connectionLabel` is Setup's identity row, whose Connection field
// answers one question only: is Studio talking to this card? A drifted or
// blank card IS connected — the drift is the Installed field's job — and
// printing the errand in both put "Save to card" twice in a four-field row.
test('connectionLabel states the link, never the errand', () => {
  const cases = [
    // [input, expected label (footer chip), expected connectionLabel (row)]
    [{ link: READY_LINK, project: { id: 'piece-a', revision: 7, fingerprint: 'a'.repeat(64) } }, 'Connected', 'Connected'],
    [{ link: READY_LINK, project: { id: 'piece-b', revision: 7, fingerprint: 'b'.repeat(64) } }, 'Save to card', 'Connected'],
    [{
      link: { ...READY_LINK, readiness: { ...READY_LINK.readiness, requestedPixels: 41 } },
      project: { id: 'piece-a', revision: 7, fingerprint: 'a'.repeat(64), totalPixels: 39 },
    }, 'Save to card', 'Connected'],
    [{ link: { ...READY_LINK, cardBlank: true } }, 'Needs project', 'Connected'],
    // Everything that is genuinely a link-level verdict is unchanged.
    [{ link: { reason: 'firmware-too-old' } }, 'Needs attention', 'Needs attention'],
    [{ link: {} }, 'Not connected', 'Not connected'],
  ];
  for (const [input, label, connectionLabel] of cases) {
    const lifecycle = deriveCardLifecycle(input);
    assert.deepEqual({ label: lifecycle.label, connectionLabel: lifecycle.connectionLabel },
      { label, connectionLabel });
  }
});

// F25: the Connection Center's direct-connect panel printed "still verifying
// its installed project" for every non-'ready' state, including decided,
// terminal ones. A card that already answered with project-mismatch was not
// verifying anything — this asserts the panel names the real verdict.
const DIRECT_CONNECT_WAITING_COPY = 'This exact card answered, but Studio is still verifying its installed project before ordinary controls are enabled.';
const DIRECT_CONNECT_READY_COPY = 'This exact card and installed project are ready for ordinary pattern, color, brightness, and Stop controls. Project saves and firmware changes keep their stronger safety checks.';

test('F25: confirming/verifying keep the waiting copy; project-mismatch does not', () => {
  // In-flight states: still genuinely verifying, keep the waiting sentence.
  assert.equal(directConnectVerdictCopy('confirming'), DIRECT_CONNECT_WAITING_COPY);
  assert.equal(directConnectVerdictCopy('verifying'), DIRECT_CONNECT_WAITING_COPY);
  assert.equal(directConnectVerdictCopy(undefined), DIRECT_CONNECT_WAITING_COPY);

  // Mutation check: flipping the state off 'confirming' onto the decided
  // project-mismatch state must change the copy away from "still verifying".
  const confirmingCopy = directConnectVerdictCopy('confirming');
  const mismatchCopy = directConnectVerdictCopy('project-mismatch');
  assert.notEqual(mismatchCopy, confirmingCopy);
  assert.match(mismatchCopy, /could not confirm which project/);
  assert.ok(!mismatchCopy.includes('still verifying'), 'project-mismatch must not claim to still be verifying');

  assert.equal(directConnectVerdictCopy('ready'), DIRECT_CONNECT_READY_COPY);
});

test('first connection offers the card project without suggesting a save over it from an untouched starter', () => {
  const lifecycle = deriveCardLifecycle({ link: READY_LINK, project: { id: 'untitled-project', revision: 0 } });
  assert.equal(lifecycle.state, 'project-mismatch');
  assert.equal(lifecycle.exactProject, false);
  const copy = draft => directConnectVerdictCopy(lifecycle.state, lifecycle, draft);
  const starter = { starterPending: true, projectLifecycleLabel: 'New project' };
  assert.equal(copy(starter), 'Continue in Setup to check the project on this card.');
  for (const change of [{ starterPending: false }, { projectLifecycleLabel: 'Unsaved changes' },
    { projectLifecycleLabel: 'Unsaved work kept from last time' }, { projectLifecycleLabel: 'Saved in browser' },
    { projectLifecycleLabel: undefined }]) {
    assert.match(copy({ ...starter, ...change }), /holds a different project from the one open/);
  }
  assert.equal(directConnectVerdictCopy('wrong-card', lifecycle, starter), directConnectVerdictCopy('wrong-card', lifecycle));
});

test('F25: a pristine starter still shows same-project evidence without offering to overwrite the card', () => {
  const starter = { starterPending: true, projectLifecycleLabel: 'New project' };
  for (const [revision, expected] of [
    [0, 'This card holds the same project at a different revision.'],
    [7, 'Studio has not matched the open project to the copy on this card.'],
  ]) {
    const project = { id: 'piece-a', revision, fingerprint: 'b'.repeat(64) };
    const lifecycle = deriveCardLifecycle({ link: READY_LINK, project });
    assert.equal(lifecycle.state, 'project-mismatch');
    assert.equal(directConnectVerdictCopy(lifecycle.state, lifecycle, starter), expected);
  }
});

test('direct-connect copy distinguishes a different project from drift in the same project', () => {
  const cases = [
    [{ id: 'another-piece', revision: 6 }, /holds a different project from the one open/],
    [{ id: 'piece-a', revision: 6 }, /same project at a different revision/],
    [{ id: 'piece-a', revision: 7, fingerprint: 'b'.repeat(64) }, /has not matched the open project/],
    [{}, /could not confirm which project/],
  ];
  for (const [project, expected] of cases) {
    const lifecycle = deriveCardLifecycle({ link: READY_LINK, project });
    assert.equal(lifecycle.state, 'project-mismatch');
    assert.match(directConnectVerdictCopy(lifecycle.state, lifecycle), expected);
  }
});

test('F25: every other terminal state gets its own verdict, never "still verifying"', () => {
  for (const state of ['setup-required', 'wrong-card', 'attention-required', 'length-mismatch', 'content-mismatch', 'update-required']) {
    const copy = directConnectVerdictCopy(state);
    assert.ok(!copy.includes('still verifying'), `${state} read as still verifying: ${copy}`);
    assert.notEqual(copy, DIRECT_CONNECT_WAITING_COPY);
    assert.match(copy, /^This exact card answered\. Card status: .+\.$/);
  }
});

test('F25: the heading does not claim "Card verified" beside a decided project mismatch', () => {
  assert.equal(directConnectHeading('project-mismatch'), 'Card connected');
  assert.equal(directConnectHeading('ready'), 'Card verified');
  assert.equal(directConnectHeading('confirming'), 'Card verified');
  assert.equal(directConnectHeading('wrong-card'), 'Card verified');
});

// FS1 (todo/plans/practice-card-interruptions.md): during Studio's own light
// test the card runs the new wiring on probation — runtimePhase 'recovering',
// commands held, wiringProbation.active. Card Home said "Needs attention" about
// a save that was going exactly as designed. It is a step, not a fault; a card
// that is not ready for any other reason still needs attention.
test('a card running the light test on probation is testing lights, not needing attention', () => {
  const project = { id: 'piece-a', revision: 7, fingerprint: 'a'.repeat(64) };
  const probation = {
    ...READY_LINK.readiness,
    runtimePhase: 'recovering',
    commandReady: false,
    wiringProbation: { active: true, remainingMs: 80000 },
  };
  const testing = deriveCardLifecycle({ link: { ...READY_LINK, readiness: probation }, project });
  assert.equal(testing.state, 'wiring-test');
  assert.equal(testing.label, 'Testing lights');
  assert.notEqual(testing.connectionLabel, 'Needs attention');
  assert.equal(testing.setupTaskId, 'install-project');

  const notOnProbation = deriveCardLifecycle({
    link: { ...READY_LINK, readiness: { ...probation, wiringProbation: { active: false, remainingMs: 0 } } },
    project,
  });
  assert.equal(notOnProbation.state, 'attention-required');
});

// FS3: Studio's own light test restarts the card on purpose. While it is in
// progress a quiet or not-yet-ready card is that restart, never "Card stopped
// responding" / "Not connected"; a wrong card still says so.
test('during Studio\'s own light test a quiet card is restarting, not lost', () => {
  const project = { id: 'piece-a', revision: 7, fingerprint: 'a'.repeat(64) };
  for (const linkState of ['reconnecting', 'revalidating', 'disconnected']) {
    const link = { ...READY_LINK, state: linkState };
    const during = deriveCardLifecycle({ link, project, lightTestPhase: 'starting' });
    assert.equal(during.state, 'wiring-test-restart', linkState);
    assert.equal(during.label, 'Restarting card');
    assert.notEqual(during.connectionLabel, 'Not connected');
    assert.notEqual(during.label, 'Card stopped responding');
    const without = deriveCardLifecycle({ link, project });
    assert.notEqual(without.state, 'wiring-test-restart', `${linkState}: no light test, no special wording`);
  }
  const wrong = deriveCardLifecycle({ link: { ...READY_LINK, expectedCard: { id: 'lw-card-b' } }, project, lightTestPhase: 'starting' });
  assert.equal(wrong.state, 'wrong-card');
});

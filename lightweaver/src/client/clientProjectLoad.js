// Loading a version the maker sent onto the connected piece, from the phone
// player. It is the same card write Studio's "Load version" makes, built from
// the same pure functions: the sent project becomes a card config through
// prepareCardDeployment (never a second compile step), the card replaces its
// project with one POST /api/config, and the result is read back from the card
// before anything is reported.
//
// What it will not do, because Studio is the place for it, each with a plain
// sentence: change how the lights are wired, replace a different project, or
// carry recordings. It never runs without the card advertising
// `clientProjectLoad`: see cardCanLoadProject.
import { ASK_THE_MAKER, CLIENT_PROJECT_LOAD, NEEDS_CARD_UPDATE_SENTENCE, cardCanLoadProject } from './clientProjectGate.js';
import { prepareCardDeployment, waitForCardDeploymentVerification, CARD_RESTART_WAIT_MS } from '../lib/cardDeployment.js';
import { cardSaveProjectFromSnapshot } from '../lib/cardSaveProject.js';
import { compileWiring } from '../lib/wiringCompiler.js';
import { cardConfigLimitBytes, prepareCardStoragePayload, CardConfigCapacityError } from '../lib/cardStoragePayload.js';
import { resolveShapeMapForProject, runtimeConfigUsesShape } from '../lib/shapePatternNative.js';
import { assertCardOutputCapacity } from '../lib/cardHardwareContract.js';
import {
  CARD_DID_NOT_ANSWER_MESSAGE,
  CARD_STORAGE_FULL_MESSAGE,
  assertCardColorJourneySupport,
  assertCardKaleidoscopeSupport,
  assertCardShapeSupport,
  assertCardSymmetrySupport,
  assertCardWarmFadeSupport,
  cardConfigRequiresWiringTest,
  keepCardPowerCeiling,
} from '../lib/cardPushClient.js';

export { CLIENT_PROJECT_LOAD, NEEDS_CARD_UPDATE_SENTENCE, ASK_THE_MAKER, cardCanLoadProject };

export class ClientLoadError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ClientLoadError';
    this.code = code;
  }
}

const text = value => String(value ?? '').trim();

// Everything decided before a byte is sent. Throws ClientLoadError with a plain
// sentence, or answers { prepared, payload } for the write.
// `fromStudio`: the page is Studio's own address, which every card already takes a
// project from; clientProjectLoad only opens the phone player's address.
// `withTable`: whoever carries this version also carries the position table (the
// daily check), so the table comes back in `tables` instead of being left out.
export async function prepareClientLoad({ project, status, current, fromStudio = false, withTable = false }) {
  if (!project || typeof project !== 'object' || !text(project.id)) {
    throw new ClientLoadError('invalid-project', 'This version could not be read. Try again.');
  }
  if (!fromStudio && !cardCanLoadProject(status)) throw new ClientLoadError('needs-card-update', NEEDS_CARD_UPDATE_SENTENCE);
  const cardId = text(status.cardId);
  if (!cardId || text(current?.cardId) !== cardId) {
    throw new ClientLoadError('wrong-card', 'A different card answered. Your piece has not been changed.');
  }
  const layout = project.layout || {};
  const strips = layout.strips || [];
  const compiledWiring = compileWiring({
    wiring: layout.wiring, strips, groups: layout.layerGroups || [], symmetry: layout.symmetry || null, groupings: layout.groupings || null,
  });
  const shapeMap = await resolveShapeMapForProject({ standaloneController: project.devices?.standaloneController, strips, compiledWiring, capabilities: status.capabilities });
  const evidence = { capabilities: status.capabilities, cardId, buildId: text(status.buildId) };
  let prepared;
  try {
    prepared = prepareCardDeployment(cardSaveProjectFromSnapshot(project, {
      compiledWiring,
      projectRevision: Math.max(0, Number(status.projectRevision) || 0) + 1,
      shapeMap,
    }), evidence);
  } catch {
    throw new ClientLoadError('invalid-project', `This version could not be prepared for the card. ${ASK_THE_MAKER}`);
  }
  // The phone player sends no files. A signature look's position table is already
  // on the card from the maker's save; if it is not, the look plays along the line.
  const assets = prepared.runtimePackage.mediaAssets || [];
  let tables = [];
  if (assets.length && (withTable || !runtimeConfigUsesShape(prepared.config)) && assets.every(asset => asset.kind === 'positions')) {
    const { mediaAssets: table, ...runtimePackage } = prepared.runtimePackage;
    if (withTable) tables = table;
    prepared = { ...prepared, runtimePackage };
  }
  if (prepared.runtimePackage.mediaAssets?.length) {
    throw new ClientLoadError('recordings', `This version has recordings. ${ASK_THE_MAKER}`);
  }
  if (text(current?.piece?.id) !== text(prepared.config.piece?.id)) {
    throw new ClientLoadError('different-project', `This piece holds a different project. ${ASK_THE_MAKER}`);
  }
  let runtimePackage = keepCardPowerCeiling(prepared.runtimePackage, current);
  try {
    assertCardOutputCapacity(runtimePackage, current);
    assertCardKaleidoscopeSupport(runtimePackage, current);
    assertCardColorJourneySupport(runtimePackage, current);
    assertCardShapeSupport(runtimePackage, current);
    assertCardSymmetrySupport(runtimePackage, current);
    assertCardWarmFadeSupport(runtimePackage, current);
  } catch (cause) {
    throw new ClientLoadError('card-unsupported', `${cause.message || 'This card cannot play this version.'} ${ASK_THE_MAKER}`);
  }
  if (cardConfigRequiresWiringTest(current, runtimePackage)) {
    throw new ClientLoadError('wiring-changed', `This version changes how the lights are wired. ${ASK_THE_MAKER}`);
  }
  let payload;
  try {
    payload = prepareCardStoragePayload(runtimePackage, { maxBytes: cardConfigLimitBytes(current) });
  } catch (cause) {
    if (cause instanceof CardConfigCapacityError) throw new ClientLoadError('storage-full', CARD_STORAGE_FULL_MESSAGE);
    throw cause;
  }
  return { prepared: Object.freeze({ ...prepared, cardId }), payload, ...(withTable ? { tables } : {}) };
}

// session: connectClient()'s session (request, readStatus, writeConfig, adoptRestart, identity).
// Steps are reported to onStep so the screen can say what is happening.
export async function loadVersionOntoCard({ session, project, revision, onStep = () => {}, restartWaitMs = CARD_RESTART_WAIT_MS, sleep, fromStudio = false }) {
  const status = session.status;
  if (!fromStudio && !cardCanLoadProject(status)) throw new ClientLoadError('needs-card-update', NEEDS_CARD_UPDATE_SENTENCE);
  onStep('checking');
  const current = await session.request('/api/firmware-info');
  const { prepared, payload } = await prepareClientLoad({ project, status, current, fromStudio });
  onStep('writing');
  let response;
  try {
    response = await session.writeConfig(payload.config);
  } catch (cause) {
    throw loadFailure(cause);
  }
  if (response?.state === 'staged') {
    throw new ClientLoadError('wiring-changed', `This version changes how the lights are wired. ${ASK_THE_MAKER}`);
  }
  onStep('restarting');
  let last = null;
  try {
    await waitForCardDeploymentVerification(prepared, {
      readEvidence: async () => { last = await session.readStatus(); return last; },
      restartWaitMs,
      restartFromBootId: session.identity.bootId,
      onWaiting: ({ phase }) => onStep(phase === 'verifying' ? 'verifying' : 'restarting'),
      ...(sleep ? { sleep } : {}),
    });
  } catch (cause) {
    throw loadFailure(cause);
  }
  session.adoptRestart(last);
  return { revision, status: last };
}

// One plain sentence for whatever went wrong, modelled on Studio's wording for the same save.
export function loadFailure(cause) {
  if (cause instanceof ClientLoadError) return cause;
  const message = String(cause?.message || '');
  if (cause?.reason === 'restart-timeout') {
    return new ClientLoadError('restart-timeout', 'Your piece has not come back after restarting. Check it has power and is on this Wi-Fi, then check for the new version again.');
  }
  if (cause?.reason === 'save-not-applied') {
    return new ClientLoadError('not-applied', 'Your piece is answering, but it did not take this version. Nothing changed. Try again.');
  }
  if (/nvs write failed|too large for card storage|no room|storage (is )?full/i.test(message)) {
    return new ClientLoadError('storage-full', CARD_STORAGE_FULL_MESSAGE);
  }
  if (/client operation unavailable|forbidden/i.test(message)) {
    return new ClientLoadError('needs-card-update', NEEDS_CARD_UPDATE_SENTENCE);
  }
  if (cause?.reason) {
    return new ClientLoadError('not-verified', 'Your piece did not confirm this version. Check it has power and is on this Wi-Fi, then try again.');
  }
  return new ClientLoadError('no-answer', CARD_DID_NOT_ANSWER_MESSAGE);
}

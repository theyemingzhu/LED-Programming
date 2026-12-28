import { normalizeClientPattern, normalizeLookTuning, normalizeSavedLookTuning } from './clientPattern.js';
import { noteSetupNetwork } from '../lib/cardIdentity.js';
import { connectCardTransport } from '../lib/cardTransport.js';
import { canControlCard, cardControlBinding, cardControlGeneration, getCardController, observeCardController } from '../lib/cardController.js';
import { acquireCardBridgeFromGesture, adoptDiscoveredCardBridgeIdentity, getCardBridgeState, sendCardBridgeRequest, cardBridgeFeatureGap } from '../lib/cardBridge.js';
import { normalizeCardCustomerControls } from '../lib/cardCustomerControls.js';
import { deviceTime, needsTime } from '../lib/dayLight.js';
import { normalizeClientPlaylist, validateClientStatus } from './clientModel.js';

const bridgeTypes = { '/api/status': 'status', '/api/zones': 'zones', '/api/patterns': 'patterns', '/api/control': 'control', '/api/firmware-info': 'firmware-info' };
// A project write can take the card a while to store.
const CONFIG_WRITE_TIMEOUT_MS = 20000;

// The player's first screen already says this in its heading and first line, so it is not repeated there.
export const LIGHTS_NOT_REACHED = 'Your lights could not be reached. Join their Wi-Fi and try again.';

export async function connectClient(host, { bridge = false, expectedCardId = '', authority: held = null } = {}) {
  let request;
  // The direct card authority, kept for Play (frame streaming). The card page relay cannot hold a stream.
  let directAuthority = null;
  if (bridge) {
    const acquisition = acquireCardBridgeFromGesture(host, { acceptDiscovered: true });
    await acquisition.ready;
    const discovered = getCardBridgeState();
    const discoveredId = discovered.card?.id || discovered.discoveredCard?.id;
    if (expectedCardId && discoveredId !== expectedCardId) throw new Error('A different card answered. Your paired lights have not been changed.');
    if (!discovered.identityVerified) await adoptDiscoveredCardBridgeIdentity(host);
    request = (path, options = {}) => {
      const route = { host, controllerIntent: options.controllerIntent };
      if (path.startsWith('/api/client-pattern')) {
        const patternId = new URL(path, 'http://lightweaver.local').searchParams.get('patternId');
        return sendCardBridgeRequest('client-pattern', { method: options.method || 'GET', ...(options.body ? { body: options.body } : { patternId }) }, route);
      }
      if (path === '/api/client-playlist') {
        const gap = cardBridgeFeatureGap('client-playlist');
        if (gap) throw new Error('Your lights need an update before timelines can be edited here.');
        return sendCardBridgeRequest('client-playlist', { method: options.method || 'GET', ...(options.body ? { body: options.body } : {}) }, route);
      }
      // A card that can follow the day relays it (capability dayLight ships with the relay).
      if (path === '/api/day') return sendCardBridgeRequest('day', { method: options.method || 'GET', ...(options.body ? { body: options.body } : {}) }, route);
      // The one project write. The card page relays it only when the card advertises clientProjectLoad.
      if (path === '/api/config' && options.method === 'POST') return sendCardBridgeRequest('config', options.body || {}, { host, timeoutMs: CONFIG_WRITE_TIMEOUT_MS });
      const type = bridgeTypes[path];
      if (!type) throw new Error('Unsupported player request.');
      return sendCardBridgeRequest(type, options.body || {}, route);
    };
  } else {
    // `held`: a direct authority the caller already has (an owner's piece, lib/ownerPiece.js).
    const authority = held || await connectCardTransport({ host, expectedCardId });
    if (!authority.connected) {
      throw new Error(authority.reason === 'wrong-card'
        ? 'A different card answered. Your paired lights have not been changed.'
        : LIGHTS_NOT_REACHED);
    }
    directAuthority = authority;
    request = (path, options) => authority.request(path, { signal: AbortSignal.timeout(5000), ...options });
  }
  const answer = await request('/api/status');
  const status = validateClientStatus(answer, { cardId: expectedCardId });
  noteSetupNetwork(status.cardId, answer?.setupNetwork);
  const identity = { cardId: status.cardId, bootId: status.bootId };
  const session = { host, identity, request, mode: bridge ? 'Card page' : 'Local network', status };
  const link = readiness => ({ host, card: { id: identity.cardId }, transport: bridge ? 'bridge' : 'direct', readiness });
  let binding = cardControlBinding(link(status));
  observeCardController(link(status));
  const check = async () => {
    const fresh = validateClientStatus(await request('/api/status'), identity);
    if (cardControlBinding(link(fresh)) !== binding) throw new Error('The installed project changed. Reopen the player.');
    observeCardController(link(fresh));
    return fresh;
  };
  // Sound levels from the phone's microphone (only offered for a card that says it takes them from this page).
  session.soundTransport = bridge ? 'bridge' : 'http';
  session.playAuthority = directAuthority;
  session.sendLevels = (levels, first = false) => {
    const controllerIntent = first ? 'Listen' : undefined;
    return bridge
      ? sendCardBridgeRequest('levels', { levels }, { host, timeoutMs: 1500, controllerIntent })
      : request('/api/sound/levels', { method: 'POST', body: { l: levels }, controllerIntent });
  };
  session.read = async () => {
    const nextStatus = await check();
    const [zones, patterns] = await Promise.all([request('/api/zones'), request('/api/patterns')]);
    const controls = normalizeCardCustomerControls(zones, patterns);
    const reportedId = patterns.currentId || zones.zones?.[0]?.patternId || '';
    controls.activePatternId = reportedId;
    controls.multipleZones = zones.zones.length > 1;
    if (nextStatus.capabilities?.lookTuning?.version === 1) {
      if (typeof zones.blackout === 'boolean') controls.blackout = zones.blackout;
      // Separate reads can straddle a timed selection. Wait for coherent readback.
      if (zones.lookTuning?.patternId && zones.lookTuning.patternId === reportedId) {
        controls.tuning = normalizeLookTuning(zones.lookTuning, reportedId);
      }
    }
    return { status: nextStatus, controls };
  };
  // A restarted card reports a new boot id. Reading it is not a change: it asks the card what it is.
  session.readStatus = () => request('/api/status');
  // Replace the card's project (capability clientProjectLoad only, checked by the caller). Bound to this
  // exact card and boot first, like every other write from the player.
  session.writeConfig = async config => {
    await check();
    const result = await request('/api/config', { method: 'POST', body: config, signal: AbortSignal.timeout(CONFIG_WRITE_TIMEOUT_MS) });
    if (result?.ok === false) throw new Error(result.error || 'The card did not accept this project.');
    return result;
  };
  // After a verified restart of the same card, keep controlling it under its new boot.
  session.adoptRestart = restarted => {
    if (restarted?.cardId !== identity.cardId || !restarted.bootId) throw new Error('A different card answered. Your piece has not been changed.');
    identity.bootId = restarted.bootId;
    session.status = restarted;
    binding = cardControlBinding(link(restarted));
    observeCardController(link(restarted));
  };
  const readPattern = patternId => request(`/api/client-pattern?patternId=${encodeURIComponent(patternId)}`);
  session.readPattern = async patternId => normalizeClientPattern(await readPattern(patternId), identity.cardId, patternId);
  session.readTuning = async patternId => normalizeSavedLookTuning(await readPattern(patternId), identity.cardId, patternId);
  session.readPlaylist = async patterns => normalizeClientPlaylist(await request('/api/client-playlist'), patterns, identity.cardId);
  session.write = async (path, body) => {
    // Every mutation is bound to this exact live card and boot, including bridge requests.
    await check();
    // A time-only patch also arrives from the owner's passive day check.
    const clock = path === '/api/day' && !['day', 'previewAt', 'follow'].some(key => key in body);
    const result = await request(path, { method: 'POST', body, controllerIntent: clock ? undefined : 'Player' });
    if (result?.ok !== true || result.cardId !== identity.cardId) throw new Error(result?.error || 'The card did not confirm that change.');
    return result;
  };
  // Opening a player can only correct an already owned piece. A deliberate
  // clock repair can claim a free card, never take one from another window.
  session.keepTime = async (status, { deliberate = false, signal, current = () => true } = {}) => {
    if (!(Number(status?.capabilities?.dayLight) >= 1) || !status.day?.on || !needsTime(status.day)) return null;
    const target = link(status);
    const owned = canControlCard(target);
    if (!owned && !deliberate) return null;
    const generation = cardControlGeneration(identity.cardId);
    const same = () => !signal?.aborted && current() && binding && cardControlBinding(target) === binding;
    try {
      if (!same()) throw new Error('The piece changed. Check it again.');
      const fresh = await check();
      const control = getCardController(identity.cardId);
      if (!same() || control.generation !== generation || (owned && !canControlCard(target))
        || !(Number(fresh.capabilities?.dayLight) >= 1) || !fresh.day) throw new Error('The piece changed. Check it again.');
      if (!fresh.day.on || !needsTime(fresh.day)) return fresh.day;
      if (control.busy || fresh.controller?.busy) throw new Error('Let the save or test finish before setting the time.');
      const result = await request('/api/day', {
        method: 'POST', body: { time: deviceTime(), expectedCardId: identity.cardId },
        controllerIntent: deliberate && !owned ? 'Day' : undefined,
        ...(signal && { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) }),
      });
      const report = result?.report;
      if (!same() || !canControlCard(target) || cardControlGeneration(identity.cardId) !== generation + (owned ? 0 : 1)
        || result?.ok !== true || result.cardId !== identity.cardId || (result.bootId && result.bootId !== identity.bootId)
        || report?.known !== true || !Number.isFinite(report.epoch) || needsTime(report)) {
        throw new Error('The card did not confirm the time.');
      }
      return report;
    } catch (error) {
      if (deliberate) throw error;
      return null;
    }
  };
  return session;
}

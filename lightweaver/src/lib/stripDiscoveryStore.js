import { normalizePortRoles } from './portRoles.js';
import { wifiJoinPending } from './wifiJoinPending.js';

// A count describes one physical card. Earlier unscoped answers stay intact:
// neither an address nor the open drawing can prove which board was measured.
const valid = id => /^lw-[0-9a-f]{12}$/.test(id);
export function discoveryCardId(link) {
  const id = link?.card?.id;
  const status = link?.readiness;
  return valid(id) && ['connected-direct', 'connected-bridge'].includes(link.state)
    && id === status?.cardId && (!link.expectedCard?.id || id === link.expectedCard.id)
    && status.bootId && link.validatedBootId === status.bootId
    && !link.requiresStableRevalidation && !wifiJoinPending(status.wifi) ? id : '';
}
export const PORT_ROLES_STORAGE_KEY = 'lw_port_roles_v1';
export const PORT_ROLES_CHANGED_EVENT = 'lightweaver-port-roles-changed';

function storage() {
  try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; }
}

export function readDiscoveredPortRoles(cardId) {
  if (!valid(cardId)) return normalizePortRoles(null);
  try {
    const raw = storage()?.getItem(PORT_ROLES_STORAGE_KEY + ':' + cardId);
    return normalizePortRoles(raw ? JSON.parse(raw) : null);
  } catch {
    // Corrupt or unreadable storage must never break a screen: normalizing
    // nothing returns the full default (all ports unused) array.
    return normalizePortRoles(null);
  }
}

export function writeDiscoveredPortRoles(portRoles, cardId) {
  const normalized = normalizePortRoles(portRoles);
  if (!valid(cardId)) return normalized;
  try {
    storage()?.setItem(PORT_ROLES_STORAGE_KEY + ':' + cardId, JSON.stringify(normalized));
    window.dispatchEvent(new CustomEvent(PORT_ROLES_CHANGED_EVENT, { detail: { cardId, portRoles: normalized } }));
  } catch { /* an unwritable store still returns the normalized value */ }
  return normalized;
}

// Merge discovery's answer into a serialized project so an export or a card
// package carries it even while ProjectContext cannot hold it.
export function withDiscoveredPortRoles(project, cardId) {
  if (!project || typeof project !== 'object' || !valid(cardId)) return project;
  return { ...project, portRoles: readDiscoveredPortRoles(cardId) };
}

// ── The interrupted discovery run (ui-repair B2) ─────────────────────────────
//
// A reload mid-discovery used to lose the whole run while the card carried on
// playing the temporary setup across every provisioned pixel. The session is
// deliberately plain serializable data (see stripDiscovery.js), so the
// question phases are persisted verbatim and offered back on the next visit.
// Only phases where real progress exists are stored — the port picker and a
// failed bench install have nothing worth resuming.
export const DISCOVERY_RUN_STORAGE_KEY = 'lw_discovery_run_v1';

const RESUMABLE_PHASES = ['probe', 'decade', 'end-marker', 'record'];

export function readDiscoveryRun(cardId) {
  if (!valid(cardId)) return null;
  try {
    const raw = storage()?.getItem(DISCOVERY_RUN_STORAGE_KEY + ':' + cardId);
    const value = raw ? JSON.parse(raw) : null;
    if (!value || value.version !== 1 || value.cardId !== cardId) return null;
    if (!value.session || typeof value.session !== 'object') return null;
    if (!RESUMABLE_PHASES.includes(value.session.phase)) return null;
    if (!Array.isArray(value.session.ports)) return null;
    return value;
  } catch {
    return null;
  }
}

export function writeDiscoveryRun({ cardId, host = '', session = null, channelProof = null } = {}) {
  if (!valid(cardId) || !session || !RESUMABLE_PHASES.includes(session.phase)) return;
  try {
    storage()?.setItem(DISCOVERY_RUN_STORAGE_KEY + ':' + cardId, JSON.stringify({
      version: 1, cardId, host, session, channelProof, savedAt: Date.now(),
    }));
  } catch { /* an unwritable store simply loses resumability */ }
}

export function clearDiscoveryRun(cardId) {
  if (!valid(cardId)) return;
  try { storage()?.removeItem(DISCOVERY_RUN_STORAGE_KEY + ':' + cardId); } catch { /* nothing to clear */ }
}

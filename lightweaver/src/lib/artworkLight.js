// The light a piece plays, in a few words and colours, sent with a version so
// the art site can show it. Pure: nothing here touches the network.
// Contract: functions/api/library/_shared/artworks.js (validateLight).
import { getCardPatternById, getCardPatternFingerprint } from './cardPatternBank.js';
import { isImplicitDefaultPatternPlaylist, normalizeCardPlaylist } from './cardPlaylist.js';
import { normalizeSavedLooks } from './sectionLookModel.js';

export const ARTWORK_LIGHT_MAX_COLORS = 6;
// Sent only when the look has no colours of its own to show (an arrangement or
// a recording). The contract needs at least one colour; this is a warm white.
export const ARTWORK_LIGHT_FALLBACK_COLOR = '#f4e4c7';

const HEX = /#[0-9a-f]{6}/gi;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/g;

function cleanName(value) {
  const text = String(value ?? '').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim();
  return text.length > 80 ? text.slice(0, 80).trim() : text;
}

export function patternColors(patternId) {
  const id = String(patternId || '').trim();
  if (!id) return [];
  const found = [];
  const fingerprint = getCardPatternFingerprint(id);
  for (const color of fingerprint?.palette || []) found.push(String(color));
  if (!found.length) found.push(...(String(getCardPatternById(id)?.preview || '').match(HEX) || []));
  const colors = [];
  for (const color of found) {
    const lower = color.toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(lower) && !colors.includes(lower)) colors.push(lower);
  }
  return colors.slice(0, ARTWORK_LIGHT_MAX_COLORS);
}

// { name, colors } for the look the card plays first: the first enabled
// playlist entry, else the active pattern. The name is the label the playlist
// shows; the colours are that pattern's own palette. Null when nothing has a name.
export function artworkLightFrom({ standaloneController = null, activePatternId = '' } = {}) {
  const savedLooks = normalizeSavedLooks(standaloneController?.looks);
  const rawPlaylist = isImplicitDefaultPatternPlaylist(standaloneController?.playlist)
    ? []
    : standaloneController?.playlist;
  const entry = normalizeCardPlaylist(rawPlaylist, { savedLooks, allowEmpty: true })
    .find(item => item.enabled !== false);
  let name = '';
  let patternId = '';
  if (entry?.type === 'pattern') {
    name = entry.label;
    patternId = entry.patternId;
  } else if (entry?.type === 'combo') {
    const look = savedLooks.find(item => item.id === entry.lookId);
    name = entry.label || look?.label;
    patternId = look?.defaultLook?.patternId
      || Object.values(look?.sectionLooks || {}).find(item => item?.patternId)?.patternId || '';
  } else if (entry) {
    name = entry.label; // an arrangement or a recording: no pattern colours of its own
  } else {
    patternId = String(activePatternId || '');
    name = getCardPatternById(patternId)?.label || '';
  }
  const lightName = cleanName(name);
  if (!lightName) return null;
  const colors = patternColors(patternId);
  return { name: lightName, colors: colors.length ? colors : [ARTWORK_LIGHT_FALLBACK_COLOR] };
}

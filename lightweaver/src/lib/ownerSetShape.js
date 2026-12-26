// The stored shape of an owner set (lib/ownerSet.js), and nothing else: no
// pattern library, no card code. The site's server checks a saved set with this
// same file, so what a screen writes and what the server keeps cannot differ.

export const OWNER_MOVEMENT_IDS = Object.freeze(['drift', 'waves', 'sparkle', 'breathe', 'mist']);
const HEX = /^#[0-9a-f]{6}$/;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const whole = (value, fallback) => (Number.isFinite(Number(value)) && value !== null && value !== '' ? Math.round(clamp(Number(value), 0, 100)) : fallback);

export const DEFAULT_MAKE = Object.freeze({ colors: Object.freeze(['#120626', '#3b1670', '#8a2fb5', '#ef5aa6', '#ffc1d9']), movement: 'waves', size: 45, pace: 35 });

/** The four choices in their one form, or null when they are not choices. */
export function normalizeMake(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const colors = (Array.isArray(raw.colors) ? raw.colors : []).map(color => String(color).toLowerCase());
  if (colors.length < 2 || colors.length > 8 || !colors.every(color => HEX.test(color))) return null;
  if (!OWNER_MOVEMENT_IDS.includes(raw.movement)) return null;
  return { colors, movement: raw.movement, size: whole(raw.size, DEFAULT_MAKE.size), pace: whole(raw.pace, DEFAULT_MAKE.pace) };
}

export const OWNER_SET_VERSION = 1;
export const OWNER_LIMITS = Object.freeze({
  looks: 64, made: 16, name: 40, playlists: 12, entries: 16, seconds: 3600, fadeMs: 10000,
});
export const DEFAULT_ENTRY_SECONDS = 300;
export const DEFAULT_FADE_MS = 4000;
export const EMPTY_OWNER_SET = Object.freeze({
  version: OWNER_SET_VERSION, order: Object.freeze([]), removed: Object.freeze([]), names: Object.freeze({}), added: Object.freeze([]), playlists: Object.freeze([]), playing: null, sent: null,
});

const ID = /^[a-z0-9][a-z0-9_-]{0,95}$/i;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/g;
const isId = value => typeof value === 'string' && ID.test(value);
const list = value => (Array.isArray(value) ? value : []);
const unique = values => [...new Set(values)];
export const cleanName = value => String(value ?? '').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, OWNER_LIMITS.name);
const between = (value, low, high, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) && value !== null && value !== '' ? Math.round(Math.min(high, Math.max(low, number))) : fallback;
};

const cleanEntries = value => list(value).filter(entry => isId(entry?.lookId)).slice(0, OWNER_LIMITS.entries)
  .map(entry => ({ lookId: entry.lookId, seconds: between(entry.seconds, 1, OWNER_LIMITS.seconds, DEFAULT_ENTRY_SECONDS) }));
const cleanFade = value => between(value, 0, OWNER_LIMITS.fadeMs, DEFAULT_FADE_MS);

// The playlist last put on the piece, as it was then, and the card's name for it
// (its revision). It tells a change made at the piece from one made here.
function cleanSent(raw) {
  if (!raw || !isId(raw.id) || typeof raw.revision !== 'string' || !/^[\w-]{1,80}$/.test(raw.revision)) return null;
  return { id: raw.id, revision: raw.revision, fadeMs: cleanFade(raw.fadeMs), entries: cleanEntries(raw.entries) };
}

// What the piece was last told to play, so it can carry on after its card was
// swapped, wiped or written again. `look` is the id the card knows the look by;
// brightness is the piece's own value, 0 to 1.
export const RESUME_LOOK_MAX = 96;
const RESUME_FIELDS = ['look', 'brightness', 'on', 'mode', 'updatedAt'];
const WHEN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

/** The record exactly as it may be stored, or null when any part of it is not right. */
export function normalizeResume(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (Object.keys(raw).some(key => !RESUME_FIELDS.includes(key))) return null;
  if (!isId(raw.look) || typeof raw.on !== 'boolean' || !['look', 'playlist'].includes(raw.mode)) return null;
  if (typeof raw.brightness !== 'number' || !(raw.brightness >= 0 && raw.brightness <= 1)) return null;
  if (typeof raw.updatedAt !== 'string' || !WHEN.test(raw.updatedAt) || Number.isNaN(Date.parse(raw.updatedAt))) return null;
  return { look: raw.look, brightness: raw.brightness, on: raw.on, mode: raw.mode, updatedAt: raw.updatedAt };
}

/** The set in its one form. Anything it does not know is dropped; it never throws. */
export function normalizeOwnerSet(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const added = [];
  const seen = new Set();
  let made = 0;
  for (const item of list(source.added)) {
    if (!item || !isId(item.id) || seen.has(item.id) || added.length >= OWNER_LIMITS.looks) continue;
    const name = cleanName(item.name);
    if (!name) continue;
    if (item.make) {
      const make = normalizeMake(item.make);
      if (!make || made >= OWNER_LIMITS.made) continue;
      made += 1;
      added.push({ id: item.id, name, make });
    } else if (isId(item.patternId)) added.push({ id: item.id, name, patternId: item.patternId });
    else continue;
    seen.add(item.id);
  }
  const names = {};
  for (const [id, value] of Object.entries(source.names && typeof source.names === 'object' ? source.names : {}).slice(0, OWNER_LIMITS.looks)) {
    const name = cleanName(value);
    if (isId(id) && name) names[id] = name;
  }
  const playlists = [];
  for (const item of list(source.playlists).slice(0, OWNER_LIMITS.playlists)) {
    const name = cleanName(item?.name);
    if (!name || !isId(item.id) || playlists.some(other => other.id === item.id)) continue;
    playlists.push({
      id: item.id, name,
      fadeMs: cleanFade(item.fadeMs),
      entries: cleanEntries(item.entries),
    });
  }
  const resume = normalizeResume(source.resume);
  return {
    version: OWNER_SET_VERSION,
    order: unique(list(source.order).filter(isId)).slice(0, OWNER_LIMITS.looks * 2),
    removed: unique(list(source.removed).filter(isId)).slice(0, OWNER_LIMITS.looks),
    names, added, playlists,
    playing: playlists.some(item => item.id === source.playing) ? source.playing : null,
    sent: cleanSent(source.sent),
    // Only there once the piece has been told something, so an untouched set stays as it was.
    ...(resume ? { resume } : {}),
  };
}

// What an owner did to their piece, kept apart from the maker's project.
//
// The maker's version of an artwork is never edited. An owner set is a small
// record laid over it: which looks were taken off, renamed or put in another
// order, which were added from the collection (ownerCollection.js) or made by
// the owner (ownerMake.js), and the owner's playlists. applyOwnerSet() turns
// the maker's project plus the set into the project that goes to the card. The
// set has no field for strips, wiring, power or layout, so nothing an owner
// does can reach them, and an empty set is the piece exactly as it arrived.
//
// A new version from the maker keeps the set: looks the maker added appear,
// looks the maker dropped go. docs/owner-looks.md
import { isDefaultPatternCycle, isImplicitDefaultPatternPlaylist, normalizeCardPlaylist } from './cardPlaylist.js';
import { promotePatternFirst } from './installController.js';
import { normalizeCardVisualLook } from './cardVisualLook.js';
import { normalizeSavedLooks } from './sectionLookModel.js';
import { builtPatternHash } from './builtPattern.js';
import { registerBuiltPatterns } from './builtPatternRegistry.js';
import { normalizeGroupings } from './groupings.js';
import { getCardPatternById } from './cardPatternBank.js';
import { makePatternId, makeRecipe } from './ownerMake.js';
import { DEFAULT_ENTRY_SECONDS, DEFAULT_FADE_MS, OWNER_LIMITS, cleanName, normalizeMake, normalizeOwnerSet } from './ownerSetShape.js';

export { EMPTY_OWNER_SET, OWNER_LIMITS, cleanName, normalizeOwnerSet } from './ownerSetShape.js';

const list = value => (Array.isArray(value) ? value : []);
const unique = values => [...new Set(values)];

/** Did the owner change which looks are on the piece, their names or their order? */
export function changesLooks(set) {
  return Boolean(set.added.length || set.removed.length || set.order.length || Object.keys(set.names).length);
}

// ---- the maker's looks

/** The entries the card gets from the maker's own project, with the ids it installs them under. */
export function makerEntries(project) {
  const saved = project?.devices?.standaloneController || {};
  // The save puts the project's own default look first (lib/installController.js).
  const controller = promotePatternFirst(saved, saved.defaultLook?.patternId || '');
  const groupings = project?.layout?.groupings && typeof project.layout.groupings === 'object' ? project.layout.groupings : null;
  const cycle = list(controller.controls?.encoder?.patternCycleIds);
  return normalizeCardPlaylist(isImplicitDefaultPatternPlaylist(controller.playlist) ? [] : controller.playlist, {
    savedLooks: normalizeSavedLooks(controller.looks).filter(look => look.projectOnly !== true),
    sequenceAssets: controller.sequenceAssets,
    groupings,
    groupingIds: groupings ? normalizeGroupings(groupings).groupings.map(grouping => grouping.id) : [],
    fallbackPatternIds: [normalizeCardVisualLook(controller.defaultLook).patternId, ...(isDefaultPatternCycle(cycle) ? [] : cycle)],
  }).filter(item => item.enabled !== false);
}

// The pattern that pictures each maker look: its own, or the one its first section plays.
function makerPictures(project) {
  const saved = new Map(normalizeSavedLooks(project?.devices?.standaloneController?.looks).map(look => [look.id, look]));
  return item => {
    if (item.type === 'pattern') return item.patternId;
    const look = saved.get(item.lookId);
    return Object.values(look?.sectionLooks || {}).find(section => section?.patternId)?.patternId || look?.defaultLook?.patternId || '';
  };
}

/**
 * The looks the piece should hold, in order:
 * [{ id, name, from: 'maker' | 'collection' | 'made', patternId, drawId?, make? }].
 */
export function ownerLooks(project, set) {
  const picture = makerPictures(project);
  const removed = new Set(set.removed);
  const looks = [
    ...makerEntries(project).map(item => ({ id: item.id, name: item.label, from: 'maker', patternId: item.type === 'pattern' ? item.patternId : '', drawId: picture(item) })),
    ...set.added.map(item => (item.make
      ? { id: item.id, name: item.name, from: 'made', patternId: makePatternId(item.make), make: item.make }
      : { id: item.id, name: item.name, from: 'collection', patternId: item.patternId })),
  ].filter(look => !removed.has(look.id)).map(look => (look.from === 'maker' && set.names[look.id] ? { ...look, name: set.names[look.id] } : look));
  const place = new Map(set.order.map((id, index) => [id, index]));
  // A look the order does not name (new from the maker, or just added) goes last.
  return looks.map((look, index) => ({ look, at: place.has(look.id) ? place.get(look.id) : set.order.length + index }))
    .sort((a, b) => a.at - b.at).map(item => item.look);
}

/** Looks of the maker's that the owner took off, so they can be put back. */
export function removedMakerLooks(project, set) {
  const removed = new Set(set.removed);
  const picture = makerPictures(project);
  return makerEntries(project).filter(item => removed.has(item.id))
    .map(item => ({ id: item.id, name: set.names[item.id] || item.label, from: 'maker', patternId: item.type === 'pattern' ? item.patternId : '', drawId: picture(item) }));
}

// ---- edits. Each returns a new set.

const newId = (stem, taken) => {
  if (!taken.has(stem)) return stem;
  for (let n = 2; ; n += 1) if (!taken.has(`${stem}-${n}`)) return `${stem}-${n}`;
};
const lookIds = (project, set) => new Set([...makerEntries(project).map(item => item.id), ...set.added.map(item => item.id)]);

export function addCollectionLook(project, set, patternId, name) {
  if (!getCardPatternById(patternId)) return set;
  if (ownerLooks(project, set).some(look => look.patternId === patternId)) return set;
  const known = removedMakerLooks(project, set).find(look => look.patternId === patternId);
  if (known) return { ...set, removed: set.removed.filter(id => id !== known.id), order: set.order.filter(id => id !== known.id) };
  const id = newId(patternId, lookIds(project, set));
  return normalizeOwnerSet({ ...set, added: [...set.added, { id, name, patternId }] });
}

// A made look's id names its content, so a changed look is a new look on the card.
const madeId = make => `mine-${builtPatternHash(makeRecipe(make))}`;

export const madeCount = set => set.added.filter(item => item.make).length;

/** Keep a made look. `replaces` is the id of the look being changed. Answers { set, id }. */
export function keepMadeLook(project, set, { make, name, replaces = '' }) {
  const id = madeId(make);
  const others = set.added.filter(item => item.id !== replaces && item.id !== id);
  const item = { id, name: cleanName(name) || 'My look', make: normalizeMake(make) };
  const at = set.added.findIndex(entry => entry.id === replaces);
  const added = at >= 0 ? [...set.added.slice(0, at).filter(entry => others.includes(entry)), item, ...set.added.slice(at + 1).filter(entry => others.includes(entry))] : [...others, item];
  const swap = value => (value === replaces ? id : value);
  return {
    id,
    set: normalizeOwnerSet({
      ...set, added,
      order: set.order.map(swap),
      playlists: set.playlists.map(list_ => ({ ...list_, entries: list_.entries.map(entry => ({ ...entry, lookId: swap(entry.lookId) })) })),
    }),
  };
}

export function removeLook(set, id) {
  const own = set.added.some(item => item.id === id);
  return normalizeOwnerSet({
    ...set,
    added: set.added.filter(item => item.id !== id),
    order: set.order.filter(item => item !== id),
    removed: own ? set.removed : [...set.removed, id],
    playlists: set.playlists.map(playlist => ({ ...playlist, entries: playlist.entries.filter(entry => entry.lookId !== id) })),
  });
}

export function putBackLook(set, id) {
  return { ...set, removed: set.removed.filter(item => item !== id) };
}

export function renameLook(set, id, value) {
  const name = cleanName(value);
  if (!name) return set;
  if (set.added.some(item => item.id === id)) return { ...set, added: set.added.map(item => (item.id === id ? { ...item, name } : item)) };
  return { ...set, names: { ...set.names, [id]: name } };
}

export const orderLooks = (set, ids) => ({ ...set, order: unique(ids) });

/** The looks as they arrived. Playlists that use only the maker's looks are kept. */
export function resetLooks(project, set) {
  const kept = new Set(makerEntries(project).map(item => item.id));
  return normalizeOwnerSet({
    playlists: set.playlists.map(playlist => ({ ...playlist, entries: playlist.entries.filter(entry => kept.has(entry.lookId)) })).filter(playlist => playlist.entries.length),
    playing: set.playing,
  });
}

// ---- playlists

export function newPlaylist(set, { name = '', lookIds: ids = [] } = {}) {
  const taken = set.playlists.map(item => item.name.toLowerCase());
  const base = cleanName(name) || 'Evening';
  let title = base;
  for (let n = 2; taken.includes(title.toLowerCase()); n += 1) title = `${base} ${n}`;
  const id = newId('list-1', new Set(set.playlists.map(item => item.id)));
  const playlist = { id, name: title, fadeMs: DEFAULT_FADE_MS, entries: ids.slice(0, OWNER_LIMITS.entries).map(lookId => ({ lookId, seconds: DEFAULT_ENTRY_SECONDS })) };
  return { id, set: normalizeOwnerSet({ ...set, playlists: [...set.playlists, playlist] }) };
}
export const changePlaylist = (set, id, change) => normalizeOwnerSet({ ...set, playlists: set.playlists.map(item => (item.id === id ? { ...item, ...change } : item)) });
export const removePlaylist = (set, id) => normalizeOwnerSet({ ...set, playlists: set.playlists.filter(item => item.id !== id) });

export function moveItem(items, from, to) {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return items;
  const next = [...items];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

export function durationWords(seconds) {
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) return `${total} seconds`;
  const minutes = Math.round(total / 60);
  if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
  const hours = Math.floor(minutes / 60); const rest = minutes % 60;
  return `${hours} ${hours === 1 ? 'hour' : 'hours'}${rest ? ` ${rest} min` : ''}`;
}
export const playlistSeconds = playlist => playlist.entries.reduce((sum, entry) => sum + entry.seconds, 0);

/** What the card's own playlist route takes for this playlist. */
export function cardPlaylist(playlist) {
  return { enabled: playlist.entries.length > 0, fadeMs: playlist.fadeMs, entries: playlist.entries.map(entry => ({ patternId: entry.lookId, dwellSeconds: entry.seconds })) };
}

/** Remember what was put on the piece. `sent` is { id, revision } from ownerPiece.js. */
export function noteSent(set, sent) {
  const playlist = sent && set.playlists.find(item => item.id === sent.id);
  return playlist ? normalizeOwnerSet({ ...set, sent: { ...sent, fadeMs: playlist.fadeMs, entries: playlist.entries } }) : set;
}

const sameList = (a, b) => JSON.stringify([a.fadeMs, a.entries.map(entry => [entry.lookId, entry.seconds])]) === JSON.stringify([b.fadeMs, b.entries.map(entry => [entry.lookId, entry.seconds])]);

/**
 * Take over a playlist that was changed at the piece, from what the card says it
 * holds ({ revision, generation, fadeMs, entries }). The one it came from is
 * changed, unless it was changed here as well: then the piece's is added beside
 * it, so neither is lost. `generation` counts the times a person saved the list
 * since the last project; a card that does not say it has nothing to take over.
 */
export function adoptCardPlaylist(set, held) {
  if (!Number.isInteger(held?.generation) || held.generation < 1 || typeof held.revision !== 'string' || held.revision === set.sent?.revision) return set;
  const [found] = normalizeOwnerSet({ playlists: [{ id: 'held', name: 'held', fadeMs: held.fadeMs, entries: list(held.entries).map(entry => ({ lookId: entry?.patternId, seconds: entry?.dwellSeconds })) }] }).playlists;
  if (!found.entries.length) return set;
  const origin = set.sent && set.playlists.find(item => item.id === set.sent.id);
  const same = set.playlists.find(item => sameList(item, found));
  let next = set;
  let id = same?.id;
  if (!same && origin && sameList(origin, set.sent)) {
    id = origin.id;
    next = changePlaylist(set, id, { fadeMs: found.fadeMs, entries: found.entries });
  } else if (!same) {
    if (set.playlists.length >= OWNER_LIMITS.playlists) return set;
    const added = newPlaylist(set, { name: 'From the piece' });
    id = added.id;
    next = changePlaylist(added.set, id, { fadeMs: found.fadeMs, entries: found.entries });
  }
  return noteSent({ ...next, playing: id }, { id, revision: held.revision });
}

// ---- the piece

/**
 * What putting the set on the piece would change, from what the card says it
 * holds now ([{ id, name }]). Empty when it already holds exactly these looks.
 */
export function pieceDifference(wanted, reported) {
  // The start look a save adds by itself for a piece whose sections differ (cardRuntimeProject.js).
  const held = reported.filter(look => !/^lightweaver-section-layout(-\d+)?$/.test(look.id));
  const have = new Map(held.map(look => [look.id, look.name]));
  const want = new Set(wanted.map(look => look.id));
  const add = wanted.filter(look => !have.has(look.id)).length;
  const remove = held.filter(look => !want.has(look.id)).length;
  const rename = wanted.filter(look => have.has(look.id) && have.get(look.id) !== look.name).length;
  const kept = held.filter(look => want.has(look.id)).map(look => look.id);
  const move = wanted.filter(look => have.has(look.id)).some((look, index) => look.id !== kept[index]);
  return { same: !add && !remove && !rename && !move, add, remove, rename, move };
}

export function differenceWords({ add, remove, rename, move }) {
  const parts = [];
  if (add) parts.push(`${add} to add`);
  if (remove) parts.push(`${remove} to take off`);
  if (rename) parts.push(`${rename} renamed`);
  if (move && !add && !remove && !rename) parts.push('New order');
  return parts.join(', ');
}

/** The maker's project with the owner's looks laid over it. The maker's project is not changed. */
export function applyOwnerSet(project, set) {
  if (!changesLooks(set)) return project;
  const controller = project.devices?.standaloneController || {};
  const maker = new Map(makerEntries(project).map(item => [item.id, item]));
  const ownedLooks = [];
  const built = {};
  const playlist = ownerLooks(project, set).map(look => {
    if (look.from === 'maker') return { ...maker.get(look.id), label: look.name };
    if (look.from === 'made') built[builtPatternHash(makeRecipe(look.make))] = makeRecipe(look.make);
    // One pattern over every section, as a saved look: a plain pattern first in
    // the order would make the card add a start look of its own.
    ownedLooks.push({ id: `${look.id}-look`, type: 'compound', label: look.name, defaultLook: { patternId: look.patternId }, sectionLooks: {}, updatedAt: 0 });
    return { id: look.id, type: 'combo', lookId: `${look.id}-look`, label: look.name, enabled: true, dwellSeconds: 30, createdAt: 0 };
  });
  registerBuiltPatterns(built);
  const timed = controller.controls?.playlist;
  return {
    ...project,
    devices: {
      ...project.devices,
      standaloneController: {
        ...controller,
        looks: [...list(controller.looks), ...ownedLooks],
        playlist,
        // The first look may have changed, so the maker's boot look no longer applies.
        recoveredStartup: undefined,
        ownerOrder: true,
        controls: {
          ...controller.controls,
          ...(controller.controls?.encoder ? { encoder: { ...controller.controls.encoder, patternCycleIds: playlist.map(item => item.id) } } : {}),
          // The card plays at most 16 looks in time; a longer shelf waits for a playlist.
          ...(timed ? { playlist: { ...timed, enabled: timed.enabled === true && playlist.length <= OWNER_LIMITS.entries } } : {}),
        },
      },
    },
  };
}

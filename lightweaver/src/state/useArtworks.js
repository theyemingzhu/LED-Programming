import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useCurrentSession } from './cardAccount.js';
import { artworkListRequests, replaceListedArtwork } from '../lib/artworkList.js';

// Places and artworks the signed-in account may see, and which artwork the
// person is working on. A customer with no access gets empty lists, and the
// Studio then shows nothing about artworks at all.

export const CURRENT_ARTWORK_KEY = 'lightweaver.currentArtwork.v1';
const EMPTY_LIBRARY = { places: [], artworks: [], loaded: false, failed: false };

function readCurrentArtworkId() {
  try {
    const value = localStorage.getItem(CURRENT_ARTWORK_KEY);
    return typeof value === 'string' && value ? value : null;
  } catch {
    return null;
  }
}

function writeCurrentArtworkId(id) {
  try {
    if (id) localStorage.setItem(CURRENT_ARTWORK_KEY, id);
    else localStorage.removeItem(CURRENT_ARTWORK_KEY);
  } catch { /* A private window may refuse storage; the choice then lasts for this visit. */ }
}

// run(action) is the context's accountAction: it answers { ok, value } or
// { ok: false, error } and drops answers that belong to an older sign-in.
export function useArtworks({ client, session, run }) {
  const [snapshot, setData] = useState(EMPTY_LIBRARY);
  const [currentId, setCurrentId] = useState(readCurrentArtworkId);
  const signedIn = session?.status === 'authenticated' && !session.mustChangePassword;
  const person = signedIn ? `${session.username || session.email || ''}:${session.role || ''}` : '';
  const scope = useCurrentSession(person, client);
  const requests = useMemo(() => artworkListRequests(scope), [scope]);
  const data = snapshot.scope === scope ? snapshot : EMPTY_LIBRARY;

  const refreshArtworks = useCallback(async () => {
    if (!signedIn || !scope.active || typeof client?.listArtworks !== 'function') return { ok: false, reason: 'signed-out' };
    const currentRead = requests.beginRead();
    const result = await run(() => client.listArtworks());
    if (!scope.active) return { ok: false, reason: 'stale-session' };
    if (!currentRead()) return result;
    if (result.ok) {
      setData({ scope, places: result.value.places, artworks: result.value.artworks, loaded: true, failed: false });
    } else if (result.error) {
      // A real failure, not a stale or signed-out answer: say so, so the screen can offer another go.
      setData(current => (current.scope === scope && current.loaded ? current : { ...EMPTY_LIBRARY, scope, failed: true }));
    }
    return result;
  }, [client, run, scope, signedIn, requests]);

  useEffect(() => {
    setData(EMPTY_LIBRARY);
    if (!signedIn) return undefined;
    refreshArtworks();
    // refreshArtworks changes identity with run; the person is what decides a reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [person, signedIn, client]);

  // Every write refreshes the lists afterward, so the rows always show what the library holds.
  const mutate = useCallback(async (action, updateId, kind) => {
    if (!scope.active) return { ok: false, reason: 'stale-session' };
    const accept = updateId && requests.beginUpdate(updateId, kind);
    const result = await run(action);
    if (scope.active && result.ok) {
      // Keep confirmed changes even if the follow-up list cannot load.
      if (accept && accept(result.value)) setData(current => replaceListedArtwork(current, scope, result.value, kind));
      await refreshArtworks();
    }
    return scope.active ? result : { ok: false, reason: 'stale-session' };
  }, [refreshArtworks, run, scope, requests]);

  const createPlace = useCallback(name => mutate(() => client.createPlace({ name })), [client, mutate]);
  const renamePlace = useCallback((id, name) => mutate(() => client.renamePlace(id, { name })), [client, mutate]);
  const deletePlace = useCallback(id => mutate(() => client.deletePlace(id)), [client, mutate]);
  const createArtwork = useCallback(artwork => mutate(() => client.createArtwork(artwork)), [client, mutate]);
  const updateArtwork = useCallback((id, changes) => mutate(() => client.updateArtwork(id, changes), id), [client, mutate]);
  const deleteArtwork = useCallback(id => mutate(() => client.deleteArtwork(id)), [client, mutate]);
  const publishArtwork = useCallback((id, revision, light) => mutate(
    () => client.publishArtwork(id, { revision, ...(light ? { light } : {}) }), id, 'publish',
  ), [client, mutate]);
  const reportArtwork = useCallback((id, report) => mutate(
    () => client.reportArtwork(id, report), id, report?.installedRevision === undefined ? 'seen' : 'install',
  ), [client, mutate]);
  const searchPlates = useCallback(query => run(() => client.searchPlates(query)), [client, run]);
  const listArtworkAccess = useCallback(accountId => run(() => client.listArtworkAccess(accountId)), [client, run]);
  const addArtworkAccess = useCallback((accountId, target) => run(() => client.addArtworkAccess(accountId, target)), [client, run]);
  const removeArtworkAccess = useCallback((accountId, grantId) => run(() => client.removeArtworkAccess(accountId, grantId)), [client, run]);
  // Scenes of a place are read when a panel opens and after a save, never on a timer,
  // and they do not change the artwork lists, so they skip the refresh.
  const listPlaceScenes = useCallback(placeId => run(() => client.listPlaceScenes(placeId)), [client, run]);
  const createPlaceScene = useCallback((placeId, scene) => run(() => client.createPlaceScene(placeId, scene)), [client, run]);
  const updatePlaceScene = useCallback((placeId, sceneId, changes) => run(() => client.updatePlaceScene(placeId, sceneId, changes)), [client, run]);
  const deletePlaceScene = useCallback((placeId, sceneId) => run(() => client.deletePlaceScene(placeId, sceneId)), [client, run]);

  // Which pieces of a place play together. usePlaceLinks keeps the answer.
  const readPlaceLink = useCallback(placeId => run(() => client.readPlaceLink(placeId)), [client, run]);
  const savePlaceLink = useCallback((placeId, linked) => run(() => client.savePlaceLink(placeId, linked)), [client, run]);
  const savePlacePlaying = useCallback((placeId, playing) => run(() => client.savePlacePlaying(placeId, playing)), [client, run]);

  // The private link for the phone player. Read when the editor opens, never on a timer.
  // It does not change the artwork lists, so it skips the refresh.
  const readArtworkLink = useCallback(id => run(() => client.readArtworkLink(id)), [client, run]);
  const makeArtworkLink = useCallback(id => run(() => client.makeArtworkLink(id)), [client, run]);
  const turnOffArtworkLink = useCallback(id => run(() => client.turnOffArtworkLink(id)), [client, run]);

  // Build, test and hand over checks, for owners and workers. usePieceChecks keeps the answer.
  const listPieceChecks = useCallback(() => run(() => client.listPieceChecks()), [client, run]);
  const addOwnCheck = useCallback(label => run(() => client.addOwnCheck(label)), [client, run]);
  const removeOwnCheck = useCallback(id => run(() => client.removeOwnCheck(id)), [client, run]);
  const recordCheck = useCallback((id, checkId, result) => run(() => client.recordCheck(id, checkId, result)), [client, run]);

  // The owner's own looks and playlists. useOwnerSet keeps the answer.
  const readOwnerSet = useCallback(id => run(() => client.readOwnerSet(id)), [client, run]);
  const saveOwnerSet = useCallback(async (id, set, version) => {
    const result = await run(() => client.saveOwnerSet(id, set, version));
    // A piece that checks once a day gets these looks too. Someone choosing looks
    // saves many times, so the list is read again once they stop.
    if (result.ok && dailyRef.current?.some(artwork => artwork.id === id && artwork.dailyCheck?.on)) {
      clearTimeout(settledRef.current);
      settledRef.current = setTimeout(() => void refreshRef.current(), 4000);
    }
    return result;
  }, [client, run]);

  // The daily check. Turning it on answers the token for the card, once.
  const turnOnDailyCheck = useCallback(id => mutate(() => client.turnOnDailyCheck(id)), [client, mutate]);
  const turnOffDailyCheck = useCallback(id => mutate(() => client.turnOffDailyCheck(id)), [client, mutate]);
  const sendCardSoftware = useCallback((id, build) => mutate(() => client.sendCardSoftware(id, build)), [client, mutate]);

  // What a piece fetches at night is prepared here, in the browser, when the list
  // says one waits for it: after a version was sent, after looks were saved, or
  // when the piece reported something new. One at a time, and never twice for
  // the same thing in one visit.
  const dailyRef = useRef(null);
  dailyRef.current = data.artworks;
  const refreshRef = useRef(refreshArtworks);
  refreshRef.current = refreshArtworks;
  const settledRef = useRef(0);
  const triedRef = useRef(new Set());
  const [preparing, setPreparing] = useState('');
  useEffect(() => () => clearTimeout(settledRef.current), []);
  useEffect(() => {
    if (typeof __LIGHTWEAVER_BUILD_TARGET__ !== 'undefined' && __LIGHTWEAVER_BUILD_TARGET__ === 'card-local') return;
    if (preparing || typeof client?.readDailyCheck !== 'function') return;
    const keyOf = artwork => [person, artwork.id, artwork.publishedRevision, artwork.dailyCheck.prepare].join('|');
    const next = data.artworks.find(artwork => artwork.dailyCheck?.needsBuild && !triedRef.current.has(keyOf(artwork)));
    if (!next) return;
    triedRef.current.add(keyOf(next));
    setPreparing(next.id);
    void (async () => {
      const result = await run(async () => {
        const { prepareForNight } = await import('../lib/nightBuild.js');
        return prepareForNight({ client, artworkId: next.id });
      });
      setPreparing('');
      if (result.ok && result.value) await refreshRef.current();
    })();
  }, [client, data.artworks, person, preparing, run]);

  // A dark piece. Read when a screen needs it, never on a timer.
  const readHelp = useCallback(id => run(() => client.readHelp(id)), [client, run]);
  const sendHelp = useCallback((id, report) => run(() => client.sendHelp(id, report)), [client, run]);
  const backOn = useCallback(id => run(() => client.backOn(id)), [client, run]);
  const listReports = useCallback(() => run(() => client.listReports()), [client, run]);
  const answerReport = useCallback((id, answer) => run(() => client.answerReport(id, answer)), [client, run]);

  const selectArtwork = useCallback(id => {
    const next = typeof id === 'string' && id ? id : null;
    writeCurrentArtworkId(next);
    setCurrentId(next);
  }, []);

  // Forget an artwork that is gone, or that this account may no longer see.
  useEffect(() => {
    if (!data.loaded || !currentId) return;
    if (!data.artworks.some(artwork => artwork.id === currentId)) selectArtwork(null);
  }, [currentId, data.artworks, data.loaded, selectArtwork]);

  const currentArtwork = useMemo(
    () => data.artworks.find(artwork => artwork.id === currentId) || null,
    [currentId, data.artworks],
  );
  // A confirmed card save may outlive its button. Keep the guard with the
  // provider so an old retry still sees a changed artwork or account.
  const latestArtwork = useRef(null);
  latestArtwork.current = currentArtwork;
  const isCurrentArtwork = useCallback((artwork, cardId) => {
    const current = latestArtwork.current;
    return scope.active && current?.id === artwork.id && current.projectId === artwork.projectId
      && (!current.cardId || current.cardId === cardId);
  }, [scope]);

  return useMemo(() => ({
    places: data.places,
    artworks: data.artworks,
    artworksLoaded: data.loaded,
    artworksFailed: data.failed,
    currentArtwork,
    isCurrentArtwork,
    selectArtwork,
    refreshArtworks,
    createPlace,
    renamePlace,
    deletePlace,
    createArtwork,
    updateArtwork,
    deleteArtwork,
    publishArtwork,
    reportArtwork,
    listArtworkAccess,
    searchPlates,
    addArtworkAccess,
    removeArtworkAccess,
    listPlaceScenes,
    createPlaceScene,
    updatePlaceScene,
    deletePlaceScene,
    readPlaceLink,
    savePlaceLink,
    savePlacePlaying,
    readArtworkLink,
    makeArtworkLink,
    turnOffArtworkLink,
    listPieceChecks,
    addOwnCheck,
    removeOwnCheck,
    recordCheck,
    readOwnerSet,
    saveOwnerSet,
    turnOnDailyCheck,
    turnOffDailyCheck,
    sendCardSoftware,
    preparingArtwork: preparing,
    readHelp,
    sendHelp,
    backOn,
    listReports,
    answerReport,
  }), [
    addArtworkAccess, createArtwork, createPlace, currentArtwork, data, deleteArtwork, deletePlace, isCurrentArtwork,
    listArtworkAccess, searchPlates, publishArtwork, refreshArtworks, removeArtworkAccess, renamePlace, reportArtwork,
    selectArtwork, updateArtwork, listPlaceScenes, createPlaceScene, updatePlaceScene, deletePlaceScene,
    readPlaceLink, savePlaceLink, savePlacePlaying, readArtworkLink, makeArtworkLink, turnOffArtworkLink, listPieceChecks, addOwnCheck, removeOwnCheck, recordCheck,
    readOwnerSet, saveOwnerSet, turnOnDailyCheck, turnOffDailyCheck, sendCardSoftware, preparing, readHelp, sendHelp, backOn, listReports, answerReport,
  ]);
}

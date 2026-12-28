import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { seenWhere } from '../lib/artworkSetup.js';
import { saveProjectToBlankCard } from '../lib/blankCardSave.js';
import { clearCardCommissioning, writeCardCommissioning } from '../lib/cardCommissioningFlow.js';
import { lastPieceForCard } from '../lib/cardMemory.js';
import { groupingsAreEmpty } from '../lib/groupings.js';
import { layoutInstallController } from '../lib/installController.js';
import { acknowledgeJoinedCard, readJoinedCardStatus } from '../lib/joinedCard.js';
import { normalizePatchBoard } from '../lib/patchBoard.js';
import {
  choosePlace, clearPieceSetup, getPieceSetup, makesPieces, otherPieceOnCard, patchPieceSetup, pieceTie, secondName,
  subscribePieceSetup, suggestedPiece, wiringIsComplete,
} from '../lib/pieceSetup.js';
import { PieceSetupStop, reachJoinedCard, runPieceSetup, waitForLight } from '../lib/pieceSetupRun.js';
import { canManageStudio } from '../lib/studioAccess.js';
import { createStudioRouteStore, pieceSetupFromHash, pieceSetupHash } from '../lib/studioRoute.js';
import { connectHelloCardOverWifi } from '../lib/usbCardHelloFollowUp.js';
import { resumePiece } from './pieceResume.js';
import { useArtworkSend } from './useArtworkSend.js';
import { useOptionalCloudLibrary } from './CloudLibraryContext.jsx';
import { useProject } from './ProjectContext.jsx';

const route = createStudioRouteStore(globalThis.window);
let lastPerson = null;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const libraryStop = (result, sentence) => new PieceSetupStop(
  result?.error?.code === 'card_in_use' ? 'This card already belongs to another piece. Open Artworks and places to change that, then try again.'
    : result?.error?.message ? `${sentence} ${result.error.message}` : sentence);

// The piece setup of the install screen: the saved projects to pick from, and
// everything that follows the one press. Rules: lib/pieceSetup.js. Contract:
// docs/blank-card-path.md. `latest` is read, never a captured render, because a
// card restart and a sign-in both outlive the render that started the run.
export function usePieceSetup() {
  const project = useProject();
  const library = useOptionalCloudLibrary();
  const recordArtworkVersion = useArtworkSend();
  const setup = useSyncExternalStore(subscribePieceSetup, getPieceSetup, getPieceSetup);
  const board = useMemo(() => normalizePatchBoard(project.patchBoard, project.strips), [project.patchBoard, project.strips]);
  const controller = useMemo(
    () => layoutInstallController(project.standaloneController, project.compiledWiring?.outputs),
    [project.standaloneController, project.compiledWiring],
  );
  const latest = useRef({});
  const checkedInstall = useRef(null);
  latest.current = { project, library, board, controller };

  const session = library?.session;
  const maker = makesPieces(session);
  const person = maker ? `${session.username || session.email || ''}:${session.role}` : '';
  useEffect(() => {
    // A sign-in check that is still running is not a sign-out.
    if (!session || !['authenticated', 'unauthenticated'].includes(session.status)) return;
    if (lastPerson !== null && lastPerson !== person) clearPieceSetup();
    lastPerson = person;
  }, [person, session]);

  const currentArtworkId = library?.currentArtwork?.id || '';
  useEffect(() => {
    if (!setup.recordFor || setup.recordFor !== currentArtworkId || !setup.card) return;
    patchPieceSetup({ recordFor: '' });
    recordArtworkVersion({ cardId: setup.card.cardId, resume: false });
  }, [currentArtworkId, recordArtworkVersion, setup.card, setup.recordFor]);

  const isOpen = useCallback(id => latest.current.library?.activeRemoteProject?.id === id, []);

  // Open the picked project. The unsaved-changes question stays as it is.
  const choose = useCallback(async picked => {
    const { library: lib } = latest.current;
    patchPieceSetup({ phase: 'pick', project: picked, name: picked.title, takeover: null, problem: null, handReason: '' });
    if (isOpen(picked.id)) return true;
    const opened = await lib.openProject(picked.id);
    if (getPieceSetup().project?.id !== picked.id) return false;
    if (opened.ok) return true;
    patchPieceSetup({ project: null, name: '',
      problem: opened.reason === 'cancelled' ? null : { step: '', sentence: `${picked.title} could not be opened. Try again.` } });
    return false;
  }, [isOpen]);

  // What another screen already knows: which card this is and which piece goes
  // on it. A suggestion only: every other piece can still be picked.
  const hash = useSyncExternalStore(route.subscribe, route.read, route.read);
  const wanted = useMemo(() => pieceSetupFromHash(hash), [hash]);
  const lastPiece = useMemo(() => (maker && wanted.cardId ? lastPieceForCard(wanted.cardId, {
    artworks: library.artworks || [], cloudProjects: library.activeProjects || [], accountCards: library.cards || [],
  }) : null), [library, maker, wanted]);
  const suggested = maker ? suggestedPiece(wanted, library.activeProjects, lastPiece) : null;
  const wantedKey = maker && library.librarySettled && (wanted.projectId || wanted.cardId || wanted.another) ? hash : '';
  // Once a card is really being set up, the card itself is the answer.
  const forgetWanted = useCallback(() => {
    const { projectId, cardId, another } = pieceSetupFromHash(route.read());
    if (projectId || cardId || another) route.replace(pieceSetupHash());
  }, []);

  const knownCardId = setup.card?.cardId || wanted.cardId;
  const tie = useMemo(() => (setup.project && library
    ? pieceTie(setup.project, { artworks: library.artworks, cards: library.cards || [], cardId: knownCardId })
    : { ask: false, name: '', artworkId: '' }), [knownCardId, library, setup.project]);

  // "A second one": copy the saved project and open the copy, so the two pieces
  // can be changed apart. Runs after the press, never on the answer alone.
  const prepare = useCallback(async () => {
    const { library: lib } = latest.current;
    const now = getPieceSetup();
    if (now.takeover !== false) return isOpen(now.project?.id);
    const title = secondName(now.project.title, [...lib.activeProjects.map(item => item.title), ...lib.artworks.map(item => item.name)]);
    const copy = await lib.duplicateProject(now.project, title);
    if (!copy.ok || !copy.project?.id) throw new Error(`${now.project.title} could not be copied. Nothing was installed. Try again.`);
    const opened = await lib.openProject(copy.project.id, { force: true });
    if (!opened.ok) throw new Error('The copy could not be opened. Nothing was installed. Try again.');
    patchPieceSetup({ project: { ...now.project, ...copy.project, title }, name: title, takeover: null });
    for (let tries = 0; tries < 100 && !isOpen(copy.project.id); tries += 1) await pause(50);
    return isOpen(copy.project.id);
  }, [isOpen]);

  // Where the piece goes in the list: the piece it takes over, or one that is
  // waiting for a card, or a new one. A worker may only add (2026-12-16).
  const target = useCallback(cardId => {
    const { library: lib } = latest.current;
    const now = getPieceSetup();
    const found = pieceTie(now.project, { artworks: lib.artworks, cards: lib.cards || [], cardId });
    if (!found.artworkId) return null;
    const artwork = lib.artworks.find(item => item.id === found.artworkId);
    if (artwork.cardId === cardId) return artwork;
    if (found.ask && now.takeover !== true) return null;
    return canManageStudio(lib.session) ? artwork : null;
  }, []);

  // A card that is another piece is never overwritten here.
  const cardProblem = useCallback(cardId => {
    const { library: lib } = latest.current;
    const now = getPieceSetup();
    const found = pieceTie(now.project, { artworks: lib.artworks, cards: lib.cards || [], cardId });
    // The address named one card and the cable holds another. What was never
    // asked, because it was that piece's own card, has to be asked now.
    if (found.ask && now.takeover === null) {
      forgetWanted();
      return `The card on the cable is not the one that played ${found.name}. Nothing was changed. Say what this card is, then install again.`;
    }
    const held = otherPieceOnCard(cardId, latest.current.library?.artworks || [], target(cardId)?.id);
    return held ? `This card is already ${held.name}. Nothing was changed. To use it for ${getPieceSetup().name}, first take it off ${held.name} in Artworks and places.` : '';
  }, [forgetWanted, target]);

  const wiringReady = useCallback(() => {
    const { project: open } = latest.current;
    return wiringIsComplete(open);
  }, []);

  const run = useCallback((flow = null) => runPieceSetup({
    reach: (card, { reread }) => reachJoinedCard(card, { reread, readStatus: readJoinedCardStatus, acknowledge: acknowledgeJoinedCard }),
    connect: async (card, bootId) => {
      // Choosing a card is refused while a setup record is open. This run is
      // that setup now; the record comes back if the card cannot be reached, so
      // the ordinary steps can finish it by hand.
      if (flow) await clearCardCommissioning({ flowId: flow.flowId });
      const joined = await connectHelloCardOverWifi({ cardId: card.cardId, bootId, wifi: { stationIp: card.host } }, { explicitReconnect: true });
      if (joined.ok) return;
      if (flow) { flow.registryGeneration = 0; try { await writeCardCommissioning(flow); } catch { /* The card can still be found from Card Home. */ } }
      throw new PieceSetupStop(joined.message || 'Studio could not connect to the card. Try again.');
    },
    save: async ({ onLoaded, verifyOnly }) => {
      const { project: open, board: patches, controller: looks } = latest.current;
      const now = getPieceSetup();
      checkedInstall.current = null;
      if (!isOpen(now.project?.id)) throw new PieceSetupStop(`${now.name} is no longer the open project. Open it again, then try again.`);
      const saved = await saveProjectToBlankCard({
        projectId: open.projectId, projectName: open.projectName, strips: open.strips, wiring: open.wiring,
        compiledWiring: open.compiledWiring, projectLifecycle: open.projectLifecycle, markProjectInstalled: open.markProjectInstalled,
        board: patches, controller: looks, studioProject: open.serializeProject(), session: latest.current.library?.session,
        host: now.card.host, transport: 'direct', resume: true, verifyOnly, onLoaded,
      });
      const lit = await waitForLight(now.card, { readStatus: readJoinedCardStatus, project: saved.project });
      // Registration can outlive this render. Keep the exact card answer and
      // document we checked, not whatever happens to be open when it returns.
      checkedInstall.current = {
        card: now.card, project: now.project, lifecycle: open.projectLifecycle,
        setup: { ...saved.project, cardId: saved.cardId, bootId: lit.bootId, initialLookId: lit.currentLookId || lit.currentPatternId,
          hasComposition: !groupingsAreEmpty(open.layoutGroupings) },
      };
      return saved;
    },
    register: async now => {
      const { library: lib } = latest.current;
      const { cardId, host } = now.card;
      const seen = seenWhere({ address: host });
      const held = target(cardId);
      if (held) {
        const kept = await lib.updateArtwork(held.id, { cardId, ...seen });
        if (!kept.ok) throw libraryStop(kept, `${held.name} plays, but it could not be saved to your pieces.`);
        lib.selectArtwork(held.id);
        return { artworkId: held.id, placeId: held.placeId, name: held.name, network: now.network, cardId };
      }
      const where = choosePlace({ network: now.network, places: lib.places, pieces: now.pieces });
      let { placeId } = where;
      if (!placeId) {
        const place = await lib.createPlace(where.newName);
        if (!place.ok) throw libraryStop(place, `${now.name} plays, but its place could not be made.`);
        placeId = place.value.id;
      }
      const position = Math.min(lib.artworks.filter(artwork => artwork.placeId === placeId).length, 999);
      const name = now.name.slice(0, 80);
      const made = await lib.createArtwork({ name, placeId, projectId: now.project.id, cardId, position, ...seen });
      if (!made.ok) throw libraryStop(made, `${now.name} plays, but it could not be added to your pieces.`);
      lib.selectArtwork(made.value.id);
      return { artworkId: made.value.id, placeId, name, network: now.network, cardId };
    },
    // A piece that had a card before plays what it played there. The person is
    // about to check the lights, so they stay on.
    resume: made => {
      const checked = checkedInstall.current;
      if (!checked) return null;
      return resumePiece({
        library: latest.current.library, keepOn: true, setup: checked.setup,
        artwork: { id: made.artworkId, name: made.name, cardId: made.cardId, cardAddress: checked.card.host },
        current: () => {
          const now = getPieceSetup();
          const live = latest.current.project.readProjectLifecycle();
          return checkedInstall.current === checked && now.artworkId === made.artworkId
            && now.card === checked.card && now.project === checked.project && isOpen(checked.project.id)
            && live.generation === checked.lifecycle.generation && live.editedRevision === checked.lifecycle.editedRevision;
        },
      });
    },
  }), [isOpen, target]);

  const startFresh = useCallback(async () => {
    const { resumed } = getPieceSetup();
    if (!resumed?.startFresh) return;
    const checking = { sentence: 'Checking the starting look…' };
    patchPieceSetup({ resumed: checking });
    const sent = await resumed.startFresh().catch(() => false);
    if (getPieceSetup().resumed === checking) {
      patchPieceSetup({ resumed: { sentence: sent ? resumed.fresh : 'Studio could not confirm the starting look. Check playback on the card.' } });
    }
  }, []);

  // Pieces play together by default. Only a place that already keeps its own
  // list needs the new pieces added to it.
  const linkTogether = useCallback(async pieces => {
    const { library: lib } = latest.current;
    const placeId = pieces.at(-1).placeId;
    const read = await lib.readPlaceLink(placeId);
    const linked = read.ok ? read.value?.linked : null;
    if (!Array.isArray(linked)) return;
    const missing = pieces.map(piece => piece.artworkId).filter(id => !linked.includes(id));
    if (missing.length) await lib.savePlaceLink(placeId, [...linked, ...missing]);
  }, []);

  const projects = maker ? library.activeProjects || [] : [];
  return {
    setup, projects, eligible: maker && projects.length > 0, tie, wantedKey, suggested, lastName: lastPiece?.item?.title || '', forgetWanted,
    choose, prepare, cardProblem, wiringReady, run, linkTogether, startFresh,
    canTakeOver: maker && canManageStudio(session),
    openId: library?.activeRemoteProject?.id || '',
    wiringOk: wiringIsComplete(project),
  };
}

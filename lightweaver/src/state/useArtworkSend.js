import { canManageStudio } from '../lib/studioAccess.js';
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';

import {
  ARTWORK_CHANGED_SINCE,
  ARTWORK_NOT_RECORDED,
  artworkReportBody,
  planArtworkSend,
  readOnlyArtworkFrom,
} from '../lib/artworkSend.js';
import { resumeTakeover } from '../lib/cardResume.js';
import { artworkLightFrom } from '../lib/artworkLight.js';
import { getCardLinkState, isCardLinkConnected, subscribeCardLink } from '../lib/cardLink.js';
import { activeLightTestPhase } from '../lib/lightTestActivity.js';
import { resumePieceWithNotice } from './pieceResume.js';
import { getArtworkSendNotice, setArtworkSendNotice } from '../lib/artworkSendNotice.js';
import { useOptionalCloudLibrary } from './CloudLibraryContext.jsx';
import { useProject } from './ProjectContext.jsx';
import { mayRecordConnection } from './cardAccount.js';

function stillOnCard(job) {
  const link = getCardLinkState();
  return job.isCurrentArtwork(job.artwork, job.cardId)
    && link.card?.id === job.cardId && mayRecordConnection(job.session, link);
}

// A first save restarts the card, and its link can still be checking the card
// again when the save is confirmed. Wait for that answer before recording.
const LINK_SETTLE_MS = 45000;

function whenCardAnswers(run) {
  const answered = () => ['connected-direct', 'connected-bridge'].includes(getCardLinkState().state);
  if (answered()) { run(); return; }
  let unsubscribe = () => {};
  let timer = 0;
  const finish = () => { clearTimeout(timer); unsubscribe(); run(); };
  timer = setTimeout(finish, LINK_SETTLE_MS);
  unsubscribe = subscribeCardLink(() => { if (answered()) finish(); });
}

// A new card in this piece carries on with the look and brightness the old one
// last reported (docs/resume.md). Only when the piece has no record of its own from
// a press in the app: that one goes first (pieceResume.js). The card is read again right before, so a look chosen
// in the meantime wins. Without an answer the project's own start look stays,
// which is what a new card plays anyway, so a failure says nothing. The code that
// talks to the card is loaded only here, for the rare new card.
async function carryOnWhereItWas(job) {
  try {
    const link = getCardLinkState();
    const ask = readiness => resumeTakeover({ artwork: job.artwork, readiness, cardId: job.cardId });
    if (!stillOnCard(job) || activeLightTestPhase() || !ask(link.readiness)) return;
    const [{ postPreviewRestoreControl }, { readCardStatusEnvelope }, { normalizeCardReadiness }] = await Promise.all([
      import('../lib/cardLiveControl.js'), import('../lib/cardPushClient.js'), import('../lib/cardReadiness.js'),
    ]);
    if (!stillOnCard(job)) return;
    const { host } = link;
    const transport = link.state === 'connected-bridge' ? 'bridge' : 'direct';
    const request = ask(normalizeCardReadiness(await readCardStatusEnvelope({ host, transport })));
    if (!request || activeLightTestPhase() || !stillOnCard(job)) return;
    await postPreviewRestoreControl(request, { host, expectedCardId: job.cardId });
  } catch { /* the start look stays */ }
}

// After a card save is confirmed, record the version online. Every success path
// of CardPushControl calls the one function this returns, so the rule lives
// here once. It never throws and never touches the card save's own result: a
// failure becomes one quiet sentence with a retry.
export function useArtworkSend() {
  const library = useOptionalCloudLibrary();
  const { readProjectLifecycle, origin, standaloneController, activePatternId } = useProject();
  const latest = useRef({});
  latest.current = { library, readProjectLifecycle, origin, standaloneController, activePatternId };
  const isCurrentArtwork = library?.isCurrentArtwork;

  const run = useCallback(async job => {
    if (!stillOnCard(job)) return;
    const { library: lib } = latest.current;
    const { artwork, plan, marker } = job;
    const fail = (sentence, retry) => {
      if (stillOnCard(job)) setArtworkSendNotice({ sentence, ...(retry ? { retry } : {}) });
    };
    const retry = () => {
      if (getArtworkSendNotice()?.retry !== retry || !stillOnCard(job)) return;
      setArtworkSendNotice(null);
      void run(job);
    };
    try {
      if (plan.kind === 'report') {
        const reported = await lib.reportArtwork(artwork.id, artworkReportBody({
          installedRevision: plan.revision, readiness: getCardLinkState().readiness, link: getCardLinkState(),
        }));
        if (!reported.ok && reported.reason !== 'stale-session') fail(ARTWORK_NOT_RECORDED, retry);
        return;
      }
      if (plan.setCardId) {
        const claimed = await lib.updateArtwork(artwork.id, { cardId: job.cardId });
        if (!stillOnCard(job)) return;
        if (!claimed.ok) {
          if (claimed.error?.code === 'card_in_use') fail('That card already belongs to another artwork. This version was not recorded.');
          else if (claimed.reason !== 'stale-session') fail(ARTWORK_NOT_RECORDED, retry);
          return;
        }
      }
      // The library must hold exactly what the card was given.
      const saved = await lib.settleOnlineSave({ expectedRemoteId: artwork.projectId, marker });
      if (!stillOnCard(job)) return;
      if (!saved.ok) {
        if (saved.reason === 'workspace-changed') fail(ARTWORK_CHANGED_SINCE);
        else if (saved.reason !== 'stale-session') fail(ARTWORK_NOT_RECORDED, retry);
        return;
      }
      const revision = saved.project?.revision;
      const sent = await lib.publishArtwork(artwork.id, revision, job.light);
      if (!stillOnCard(job)) return;
      if (!sent.ok) {
        if (sent.reason !== 'stale-session') fail(ARTWORK_NOT_RECORDED, retry);
        return;
      }
      const reported = await lib.reportArtwork(artwork.id, artworkReportBody({
        installedRevision: revision, readiness: getCardLinkState().readiness, link: getCardLinkState(),
      }));
      if (!reported.ok && reported.reason !== 'stale-session') fail(ARTWORK_NOT_RECORDED, retry);
    } catch {
      fail(ARTWORK_NOT_RECORDED, retry);
    }
  }, []);

  // Call once a card write has been confirmed and read back. `cardId` is the
  // card that was written. `resume` false: nothing was written just now, or the
  // caller puts back what the piece was playing itself.
  return useCallback(({ cardId, resume = true }) => {
    const {
      library: lib, readProjectLifecycle: readLifecycle, origin: openOrigin, standaloneController: controller, activePatternId: activeId,
    } = latest.current;
    if (!lib || lib.session?.status !== 'authenticated') return;
    const artwork = lib.currentArtwork;
    if (!artwork || !isCurrentArtwork?.(artwork, cardId)) return;
    const plan = planArtworkSend({
      artwork,
      openRemoteProjectId: lib.activeRemoteProject?.id || '',
      writtenCardId: cardId,
      role: lib.session.role,
      canManage: canManageStudio(lib.session),
      readOnly: readOnlyArtworkFrom(openOrigin, lib.session.role),
    });
    if (plan.kind === 'none') return;
    const lifecycle = readLifecycle();
    const marker = { generation: lifecycle.generation, revision: lifecycle.editedRevision };
    setArtworkSendNotice(null);
    // The light the art site shows for a piece with a plate. Worked out here,
    // where the project is; a failure to work it out only means no light.
    let light;
    if (plan.kind === 'send' && artwork.registryCode) {
      try { light = artworkLightFrom({ standaloneController: controller, activePatternId: activeId }) || undefined; } catch { light = undefined; }
    }
    const job = { artwork, plan, marker, cardId, light, isCurrentArtwork, session: lib.session };
    whenCardAnswers(() => {
      void run(job);
      // A version someone loads near the piece, and the first project on a new or
      // emptied card, carry on where the piece left off. A maker's ordinary save
      // does not: they are looking at the change they just made.
      const first = plan.kind === 'send' && artwork.installedRevision === null;
      if (resume && (first || plan.kind === 'report')) {
        void resumePieceWithNotice({ library: lib, artwork: { ...artwork, cardId }, keepOn: first, current: () => stillOnCard(job) })
          .then(done => { if (!done) void carryOnWhereItWas(job); });
      } else if (resume) void carryOnWhereItWas(job);
    });
  }, [isCurrentArtwork, run]);
}

// While Studio is connected to a card that belongs to a visible artwork, tell
// the library once per connection that the card was seen, with its firmware.
// Not on every status poll: the key is the card, and it resets when the link drops.
export function useArtworkSeenReport() {
  const library = useOptionalCloudLibrary();
  const cardLink = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const reportedRef = useRef('');
  const reportRef = useRef(null);
  reportRef.current = library?.reportArtwork || null;
  const connected = isCardLinkConnected(cardLink);
  const cardId = String(cardLink?.card?.id || cardLink?.readiness?.cardId || '');
  const readiness = cardLink?.readiness || null;
  const session = library?.session;
  const artworks = library?.artworks;
  useEffect(() => () => setArtworkSendNotice(null), [cardId, library?.currentArtwork?.id, library?.isCurrentArtwork]);
  useEffect(() => {
    if (!connected || !cardId) { reportedRef.current = ''; return; }
    // Wait for the card's own answer so the report can carry its firmware.
    if (!readiness || reportedRef.current === cardId || !mayRecordConnection(session, cardLink)) return;
    const artwork = (artworks || []).find(item => item.cardId === cardId);
    if (!artwork || !reportRef.current) return;
    reportedRef.current = cardId;
    void reportRef.current(artwork.id, artworkReportBody({ readiness, link: cardLink }));
  }, [artworks, cardId, cardLink, connected, readiness, session]);
}

import { useSyncExternalStore } from 'react';
import { getFirstInstallState, setFirstInstallState, subscribeFirstInstallState } from '../../lib/firstInstallState.js';
import { useProject } from '../../state/ProjectContext.jsx';
import { useOptionalCloudLibrary } from '../../state/CloudLibraryContext.jsx';
import { useArtworkSend } from '../../state/useArtworkSend.js';
import { StackSectionLinks } from '../patterns/StackSectionLink.jsx';
import { acquireCardWriteLease } from '../../lib/cardWriteLease.js';
import { readPersistedCardIdentity } from '../../lib/cardIdentity.js';
import { getCardLinkState } from '../../lib/cardLink.js';
import { saveProjectToBlankCard } from '../../lib/blankCardSave.js';
import { CARD_RESTART_WAIT_MS } from '../../lib/cardDeployment.js';

// First install on a blank card: one whole-project save.
//
// A blank card has never held a layout, so the card applies its first wiring
// directly (LightweaverStorage.cpp "first wiring applied directly") instead of
// staging a candidate. That matters: the candidate is kept in one page of the
// card's small settings store, and a card that already holds the temporary
// Find-my-strips setup may have no page left for it ("candidate storage
// failed"). Studio's way out of that refusal is "clear that setup, then save
// again" — which leaves the card blank, and used to offer only Find my strips,
// looping the owner (real card, 2026-11-22).
//
// The write itself (lib/blankCardSave.js) is pushConfigToCard's factory-blank path, the same one batch
// production uses (src/v3/lw-production.jsx): it proves the exact paired card
// and fresh factory-blank authority before it posts anything.
//
// The pre-install LED check is not asked for here because a blank card cannot
// play frames until it holds a project. The light check follows the install.
export function BlankCardFirstInstall({ host, transport, board, controller, className, onStart, onSettled }) {
  const {
    projectId, projectName, strips, wiring, compiledWiring,
    projectLifecycle, markProjectInstalled, serializeProject,
  } = useProject();
  const recordArtworkVersion = useArtworkSend();
  const session = useOptionalCloudLibrary()?.session;
  // Shared, so a panel rebuilt while the card restarts keeps it (firstInstallState.js).
  const state = useSyncExternalStore(subscribeFirstInstallState, getFirstInstallState, getFirstInstallState);
  const setState = ({ status, message }) => setFirstInstallState({ status, message });
  const busy = state.status === 'pending';

  const save = async () => {
    if (busy || getFirstInstallState().phase === 'running') return;
    const cleanHost = String(host || getCardLinkState().host || 'lightweaver.local').trim().toLowerCase();
    const cardId = readPersistedCardIdentity()?.id || cleanHost;
    const claim = acquireCardWriteLease({ cardId, operation: 'install-project' });
    if (!claim.ok) { setState({ status: 'failed', message: claim.message }); return; }
    setState({ status: 'pending', message: 'Saving your project to the blank card…' });
    setFirstInstallState({ cardId, staleLookIds: [], verifyUntil: 0, restart: null });
    onStart?.();
    let ok = false;
    try {
      await saveProjectToBlankCard({
        projectId, projectName, strips, wiring, compiledWiring, projectLifecycle, markProjectInstalled,
        board, controller, studioProject: serializeProject(), host: cleanHost, transport, session,
        // The write was accepted. Match the read-back deadline even if
        // the setup panel is rebuilt while the card starts again.
        onMessage: message => {
          const link = getCardLinkState();
          const restart = link.card?.id === cardId && link.plannedRestartUntil
            ? { cardId, generation: link.operationGeneration, until: link.plannedRestartUntil } : null;
          setFirstInstallState({ status: 'pending', message, restart,
            verifyUntil: restart?.until || Date.now() + CARD_RESTART_WAIT_MS });
        },
        // The piece this card belongs to now holds this version. Without this
        // a new card that replaced a lost one read as holding nothing.
        onInstalled: installedId => recordArtworkVersion({ cardId: installedId }),
      });
      setState({ status: 'confirmed', message: 'Installed on card. Next, check the lights.' });
      ok = true;
    } catch (error) {
      const staleLookIds = error?.code === 'stack-sections-changed' ? error.lookIds : [];
      setFirstInstallState({
        status: 'failed',
        message: staleLookIds.length ? 'Update saved looks before installing.' : error?.message || 'Studio could not save the project to this blank card.',
        reason: String(error?.reason || ''),
        staleLookIds,
      });
    } finally {
      claim.release();
      onSettled?.(ok);
    }
  };

  return (
    <>
      <button type="button" className={className} data-testid="blank-card-save"
              data-save-state={busy || state.phase === 'running' ? 'saving' : 'differs'}
              disabled={busy} aria-busy={busy ? 'true' : undefined} onClick={save}>
        {busy ? (state.message.startsWith('Restarting') ? 'Restarting the card…' : 'Saving…') : state.status === 'failed' ? 'Try saving again' : 'Save to card'}
      </button>
      {state.message && (
        <p className="lww-flow-message" role={state.status === 'failed' ? 'alert' : 'status'} data-testid="blank-card-save-status">
          {state.message}
          {state.staleLookIds?.length > 0 && <StackSectionLinks lookIds={state.staleLookIds} looks={controller.looks} />}
        </p>
      )}
    </>
  );
}

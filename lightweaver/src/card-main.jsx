import { OLD_CARD_TOUCH_SENTENCE, cardNeedsTouch } from './lib/cardNeedsTouch.js';
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import './v3/v3-styles.css';
import './v3/v3-screens.css';
import './styles/v3-layout-extra.css';
import './styles/v3-layout-modes.css';
import './styles/v3-settings-extra.css';
import './styles/v3-patterns-extra.css';
import App, { prepareInitialScreen } from './v3/app.jsx';
import { authorizeCardLocalProject, bootstrapCardLocalAuthority, revalidateCardStudioHandoff } from './lib/cardLocalBootstrap.js';
import { detectRuntimeMode, installCardSecureToolHandback, ONLINE_STUDIO_URL } from './lib/runtimeMode.js';
import { isCardStudioHandoffEntry } from './lib/cardStudioHandoff.js';
import { readCardStudioDraft } from './lib/cardStudioDraft.js';
import { exportProjectToFile } from './lib/projectTransfer.js';

const runtimeMode = detectRuntimeMode();
if (runtimeMode.kind !== 'card-local') {
  throw new Error('The card Studio entry may only run from a local card origin.');
}
globalThis.__LW_RUNTIME_MODE__ = runtimeMode;
const handoff = isCardStudioHandoffEntry();
if (!handoff) installCardSecureToolHandback();

function ReturnToOnlineStudio() {
  return <a className="btn" href={ONLINE_STUDIO_URL} referrerPolicy="no-referrer">Return to online Studio</a>;
}

async function renewHandoffPermission(authority) {
  const expectedHead = authority.ownerCapabilityExpectedHead || '';
  const status = await revalidateCardStudioHandoff(authority, expectedHead);
  try {
    await authority.issueOwnerCapability({
      commissioningProof: 'card-local-physical-confirmation',
      expectedProjectHead: expectedHead,
    });
  } catch (cause) {
    if (cause?.status === 403 && cardNeedsTouch(status)) throw new Error(OLD_CARD_TOUCH_SENTENCE, { cause });
    throw cause;
  }
}

function CardProjectGate({ authority }) {
  const [opened, setOpened] = useState(null);
  const [draftChoice, setDraftChoice] = useState(null);
  const [draftNeedsReload, setDraftNeedsReload] = useState(false);
  const [projectNeedsReload, setProjectNeedsReload] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (opened && (!opened.draft || draftChoice)) {
    return <App
      projectRepository={opened.repository}
      initialProjectEnvelope={opened.envelope}
      cardDraft={opened.cardDraftId ? { cardId: opened.cardDraftId, project: draftChoice === 'resume' ? opened.draft.project : null } : null}
      returnToOnlineStudio={handoff}
      onRenewCardPermission={handoff ? () => renewHandoffPermission(authority) : undefined}
    />;
  }
  if (opened?.draft) {
    const project = opened.draft.project;
    const currentHead = opened.envelope?.contentHash || '';
    const canResume = !draftNeedsReload && opened.envelope?.projectId === project.id && currentHead === opened.draft.baseHead;
    const openDraftChoice = async choice => {
      setBusy(true);
      setError('');
      try {
        await revalidateCardStudioHandoff(authority, currentHead);
        if (!authority.ownerCapability) await renewHandoffPermission(authority);
        setDraftChoice(choice);
      } catch (cause) {
        if (cause?.code === 'head-conflict' || authority.revoked) setDraftNeedsReload(true);
        setError('The card connection or project changed. Recheck the card before continuing.');
      } finally {
        setBusy(false);
      }
    };
    const downloadDraft = async () => {
      setError('');
      try {
        if (await exportProjectToFile({ serializeProject: () => project, projectName: project.name })) return;
      } catch { /* The recovery record stays in this tab. */ }
      setError('The draft could not be downloaded. Keep this tab open and try again.');
    };
    return (
      <main className="screen screen-recovery" role="main">
        <section className="screen-recovery-card">
          <h1>{canResume ? 'Resume your card draft?' : 'This draft is from an earlier card version'}</h1>
          <p>{canResume
            ? `This tab kept unsaved edits to ${project.name}.`
            : `This tab still holds unsaved edits to ${project.name}. Download a backup before opening the installed project.`}</p>
          {canResume && <button type="button" className="btn primary" disabled={busy} onClick={() => openDraftChoice('resume')}>Resume my draft</button>}
          <button type="button" className="btn" onClick={downloadDraft}>Download draft</button>
          <button type="button" className="btn" disabled={busy} onClick={() => {
            if (draftNeedsReload) window.location.reload();
            else void openDraftChoice('installed');
          }}>{draftNeedsReload ? 'Recheck card' : 'Open installed project'}</button>
          {handoff && <ReturnToOnlineStudio />}
          {error && <p role="alert">{error}</p>}
        </section>
      </main>
    );
  }
  const openProject = async () => {
    setBusy(true);
    setError('');
    try {
      const openedProject = await authorizeCardLocalProject({ authority, handoff });
      // The verified empty head is still a card workspace, scoped to this card.
      const cardDraftId = handoff ? authority.cardId : '';
      if (handoff) globalThis.__LW_CARD_AUTHORITY__ = authority;
      setOpened({ ...openedProject, cardDraftId, draft: readCardStudioDraft(cardDraftId) });
    } catch (cause) {
      if (handoff && (cause?.code === 'head-conflict' || authority.revoked)) {
        setProjectNeedsReload(true);
        setError('The card connection or project changed. Recheck the card before continuing.');
        return;
      }
      setError(cause?.status === 403
        ? (cardNeedsTouch(authority) ? OLD_CARD_TOUCH_SENTENCE : 'The card did not grant editing permission. Reload this page and try again.')
        : (cause?.message || 'The editable project could not be opened from this card.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="screen screen-recovery" role="main">
      <section className="screen-recovery-card">
        <span className="screen-recovery-kicker">Lightweaver card Studio</span>
        <h1>Open the editable project on this card</h1>
        <p>{cardNeedsTouch(authority)
          ? 'Touch a physical control on the card, then continue. This creates a short editing permission bound to this exact card, boot, network, and project head.'
          : 'Continue to get a short editing permission for this exact card.'}</p>
        {projectNeedsReload
          ? <button type="button" className="btn primary" onClick={() => window.location.reload()}>Recheck card</button>
          : <button type="button" className="btn primary" onClick={openProject} disabled={busy}>
            {busy ? 'Opening card project…' : 'Open card project'}
          </button>}
        {handoff && <ReturnToOnlineStudio />}
        {error && <p role="alert">{error}</p>}
      </section>
    </main>
  );
}

async function startCardStudio() {
  const [authority] = await Promise.all([bootstrapCardLocalAuthority(), prepareInitialScreen()]);
  if (!handoff) globalThis.__LW_CARD_AUTHORITY__ = authority;
  createRoot(document.getElementById('root')).render(<CardProjectGate authority={authority} />);
}

void startCardStudio().catch(() => {
  if (!handoff) {
    globalThis.location?.replace?.('/');
    return;
  }
  createRoot(document.getElementById('root')).render(
    <main className="screen screen-recovery">
      <section className="screen-recovery-card">
        <h1>Card Studio could not open safely</h1>
        <p>Studio could not verify the selected card. Your online draft is still in online Studio.</p>
        <ReturnToOnlineStudio />
      </section>
    </main>,
  );
});

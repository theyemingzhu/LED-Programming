import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ProjectPreview } from '../projects/ProjectPreview.jsx';
import { currentPlatformCapabilities } from '../../lib/platformCapabilities.js';
import { describeFoundCard } from '../../lib/cardMemory.js';
import { captureReinstalledSelection, pickerCardFromStatus } from '../../lib/cardPicker.js';
import { meetJoinedCard } from '../../lib/usbCards.js';
import { beginUsbAction } from '../../lib/usbActionTrail.js';
import { useFoundCard } from '../../v3/useFoundCard.js';
import { useCardTabs } from '../../v3/CardTabsContext.jsx';
import { CardLoadingStatus } from './CardLoadingStatus.jsx';
import { FoundCard } from './FoundCard.jsx';
import { useLastPiece } from './WipedCardNote.jsx';
import './find-card.css';

export const NEW_CARD_ROUTE = '#screen=card&section=install&intent=new-card';

/** The way to a card on the USB cable, whichever card is connected now. */
export function NewCardLink() {
  if (!currentPlatformCapabilities().canWebSerialInstall) return null;
  return <a className="lw-link" data-testid="set-up-new-card" href={NEW_CARD_ROUTE}>Set up a new card</a>;
}

/** What setting up a card on the cable does, and to which card it does not. */
export function NewCardIntro({ connectedId, connectedName }) {
  const connected = useLastPiece(connectedId);
  return (
    <>
      <p>Plug the card into this computer with a USB cable. Studio shows you which card it is before anything is erased.</p>
      {connectedId && <p data-testid="new-card-other-stays">{connectedName || connected?.name || 'The card you are connected to'} is not touched.</p>}
    </>
  );
}

/** Which card is on the cable, by the piece it played. Shown before the erase. */
export function CardOnCable({ cardId, beforeReset }) {
  const piece = useLastPiece(cardId, beforeReset);
  const saved = piece?.item?.title;
  const reported = beforeReset?.projectId || beforeReset?.projectName;
  const identity = piece?.matchesHistory && saved ? `This is ${saved}’s card.`
    : reported && piece?.name ? `The card reports ${piece.name}.`
      : beforeReset?.hasProject === true ? 'The card reports a project. Studio could not verify which one.'
        : 'Studio could not verify what is on this card.';
  return (
    <div className="find-card-target" role="status" data-testid="card-on-cable">
      {reported && piece?.summary && <ProjectPreview summary={piece.summary} />}
      {beforeReset?.hasProject === false ? (
        <p><strong>This card reports that it is empty.</strong></p>
      ) : saved ? (
        <p><strong>{identity}</strong> Studio has a saved copy of {saved}{!reported && ' from an earlier visit'}. Check that it is the version you need before erasing.</p>
      ) : piece?.partial ? (
        <p><strong>{identity}</strong> Studio has only a partial copy of {piece.name || 'this piece'}. The original artwork is missing. Erasing could lose the only complete copy.</p>
      ) : (
        <p><strong>{identity}</strong>{' '}
          {!reported && piece?.name && (piece.linkedOnly ? `This card is linked to ${piece.name}. ` : `Studio last saw ${piece.name} on this card. `)}
          Studio has no confirmed copy of the piece on this card. Erasing could lose the only copy.</p>
      )}
    </div>
  );
}

/**
 * The card is erased, installed and on the Wi-Fi. Studio meets it there, then
 * asks what goes on it. Nothing is written to it before that choice.
 */
export function NewCardReady({ joined }) {
  const actions = useFoundCard();
  const reportJoined = useCardTabs()?.reportJoined;
  const [card, setCard] = useState(null);
  const [problem, setProblem] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [chosen, setChosen] = useState(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    const controller = new AbortController();
    setProblem('');
    const rejoin = captureReinstalledSelection(joined);
    void meetJoinedCard(joined, joined.host, { signal: controller.signal, reread: attempt > 0 })
      .then(async result => {
        if (controller.signal.aborted) return;
        const row = result.ok ? pickerCardFromStatus(result.host, result.status) : null;
        if (row) {
          if (rejoin) {
            const refreshed = await rejoin({ signal: controller.signal }).catch(() => null);
            if (controller.signal.aborted) return;
            if (!refreshed?.connected) {
              setProblem('Studio could not confirm the new empty card on this connection. Check the selected card and try again.');
              return;
            }
          }
          reportJoined?.(row, result.status);
          setCard({ ...row, incompatible: row.incompatible || !row.exactWrites });
        } else setProblem(result.message || 'The card answered, but Studio could not read it. Try again.');
      });
    return () => controller.abort();
  }, [joined, attempt, reportJoined]);
  const act = useCallback(async (target, action, ...args) => {
    const trail = action === 'putPiece' ? beginUsbAction('restore', 'install', {
      cardId: target.id, bootId: target.bootId,
      projectId: args[0]?.source === 'open' ? args[0].id : args[0]?.raw?.embeddedProjectId || args[0]?.raw?.project?.id,
    }, 'wifi') : null;
    setChosen({ card: target, busy: true, message: '', action });
    trail?.note('project');
    const result = await actions[action](target, ...args)
      .catch(() => ({ ok: false, message: 'That did not finish. Nothing was changed on the card. Try again.' }));
    // This action only opens the project for review. Save has its own receipt.
    if (result.ok) trail?.finish('ok', 'opened');
    else trail?.problem(result.reason);
    if (!mounted.current) return;
    setChosen(result.ok ? null : { card: target, busy: false, action, args, reason: result.reason || '', message: result.message || '' });
  }, [actions]);
  const find = {
    chosen, act, pieces: actions.pieces, starter: actions.starter, project: actions.project,
    describe: target => describeFoundCard(target, actions.memory, joined.beforeReset),
  };
  return (
    <div className="find-card" data-testid="new-card-ready">
      {card ? <FoundCard card={card} find={find} onUpdate={() => { window.location.hash = '#screen=card&section=install&intent=update-card'; }} />
        : problem ? (
          <>
            <p className="card-connection-failure" role="alert">{problem}</p>
            <button type="button" className="btn primary" onClick={() => setAttempt(value => value + 1)}>Look again</button>
          </>
        ) : <CardLoadingStatus>The card is on your Wi-Fi. Looking for it there…</CardLoadingStatus>}
    </div>
  );
}

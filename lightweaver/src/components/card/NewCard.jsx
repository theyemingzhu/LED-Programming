import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ProjectPreview } from '../projects/ProjectPreview.jsx';
import { currentPlatformCapabilities } from '../../lib/platformCapabilities.js';
import { describeFoundCard } from '../../lib/cardMemory.js';
import { pickerCardFromStatus } from '../../lib/cardPicker.js';
import { meetJoinedCard } from '../../lib/usbCards.js';
import { useFoundCard } from '../../v3/useFoundCard.js';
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
export function CardOnCable({ cardId }) {
  const piece = useLastPiece(cardId);
  return (
    <div className="find-card-target" role="status" data-testid="card-on-cable">
      {piece?.summary && <ProjectPreview summary={piece.summary} />}
      <p>{piece?.name ? <><strong>This is {piece.name}’s card.</strong> {piece.item
        ? `${piece.name} stays saved in Studio.` : 'Studio has no saved copy of this piece.'}</>
        : <><strong>Studio has not seen this card before.</strong> If a piece plays on it now, Studio has no copy of that piece.</>}</p>
    </div>
  );
}

/**
 * The card is erased, installed and on the Wi-Fi. Studio meets it there, then
 * asks what goes on it. Nothing is written to it before that choice.
 */
export function NewCardReady({ joined }) {
  const actions = useFoundCard();
  const [card, setCard] = useState(null);
  const [problem, setProblem] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [chosen, setChosen] = useState(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    const controller = new AbortController();
    setProblem('');
    void meetJoinedCard({ cardId: joined.cardId, buildId: joined.buildId }, joined.host, { signal: controller.signal })
      .then(result => {
        if (controller.signal.aborted) return;
        const row = result.ok ? pickerCardFromStatus(result.host, result.status) : null;
        if (row) setCard({ ...row, incompatible: row.incompatible || !row.exactWrites });
        else setProblem(result.message || 'The card answered, but Studio could not read it. Try again.');
      });
    return () => controller.abort();
  }, [joined, attempt]);
  const act = useCallback(async (target, action, ...args) => {
    setChosen({ card: target, busy: true, message: '', action });
    const result = await actions[action](target, ...args)
      .catch(() => ({ ok: false, message: 'That did not finish. Nothing was changed on the card. Try again.' }));
    if (!mounted.current) return;
    setChosen(result.ok ? null : { card: target, busy: false, action, args, reason: result.reason || '', message: result.message || '' });
  }, [actions]);
  const find = {
    chosen, act, pieces: actions.pieces, starter: actions.starter, project: actions.project,
    describe: target => describeFoundCard(target, actions.memory),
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

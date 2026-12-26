import { useState, useSyncExternalStore } from 'react';

import { getCardLinkState, isCardLinkConnected, subscribeCardLink } from '../../lib/cardLink.js';
import { writeCardDailyCheck } from '../../lib/cardDailyCheck.js';
import { cardSoftwareToSend, dailyCheckLines, softwareQuestion, turnOnBlocker } from '../../lib/dailyCheckWords.js';
import { linkedCardId } from '../../lib/pieceStatusRead.js';
import './daily-check.css';

const FAILED = 'That could not be saved. Try again.';

/**
 * "Checks once a day", for the maker: the switch, when the piece last asked, what
 * waits for it and what is in the way. The same on the artwork's page, in its
 * editor and on Card Home.
 */
export function DailyCheck({ library, artwork, release = null }) {
  const link = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const { role } = library.session;
  if ((role !== 'owner' && role !== 'worker') || !artwork.dailyCheck) return null;

  const check = artwork.dailyCheck;
  const connectedCardId = isCardLinkConnected(link) ? linkedCardId(link) : '';
  const here = Boolean(connectedCardId) && connectedCardId === artwork.cardId;
  const blocker = turnOnBlocker({ artwork, link, connectedCardId });
  // The card was reset, or never got it: it does not ask although the library waits.
  const cardForgot = check.on && here && link.readiness?.dailyCheck?.on === false;
  const software = role === 'owner' ? cardSoftwareToSend(check, release) : 0;
  const lines = dailyCheckLines(check, { published: artwork.publishedRevision, preparing: library.preparingArtwork === artwork.id });

  const act = async action => {
    setBusy(true);
    setMessage('');
    let result;
    try { result = await action(); } catch (error) { result = { ok: false, error }; }
    setBusy(false);
    if (result?.ok === false && result.reason !== 'stale-session') setMessage(result.sentence || result.error?.message || FAILED);
  };

  const turnOn = () => act(async () => {
    const { host } = link;
    const made = await library.turnOnDailyCheck(artwork.id);
    if (!made.ok) return made;
    try {
      await writeCardDailyCheck({ host, token: made.value.token });
      return made;
    } catch {
      await library.turnOffDailyCheck(artwork.id);
      return { ok: false, sentence: 'The card did not take this. Check that it is on and on this Wi-Fi, then try again.' };
    }
  });

  const turnOff = () => act(async () => {
    const done = await library.turnOffDailyCheck(artwork.id);
    // Its way in is closed already. The card is told too when it is here, so it stops asking.
    if (done.ok && !blocker) await writeCardDailyCheck({ host: link.host, token: null }).catch(() => {});
    return done;
  });

  const sendSoftware = () => {
    if (!window.confirm(softwareQuestion(artwork.name, software))) return;
    void act(() => library.sendCardSoftware(artwork.id, software));
  };

  return (
    <div className="daily-check" data-testid="daily-check" role="group" aria-label={`${artwork.name} checks once a day`}>
      <label className="daily-switch">
        <strong>Checks once a day</strong>
        <input type="checkbox" role="switch" data-testid="daily-check-switch" checked={check.on} disabled={busy || (!check.on && Boolean(blocker))}
          onChange={event => void (event.target.checked ? turnOn() : turnOff())} />
      </label>
      {!check.on && <p>{blocker || 'At night the piece asks the website for what you sent. You need not be near it.'}</p>}
      {cardForgot ? (
        <>
          <p data-testid="daily-check-line">The card no longer knows this, so it does not ask.</p>
          {!blocker && <div className="daily-actions"><button type="button" className="btn" data-testid="daily-check-again" disabled={busy} onClick={() => void turnOn()}>Set it up again</button></div>}
        </>
      ) : lines.map(line => <p key={line} data-testid="daily-check-line">{line}</p>)}
      {(software > 0 || (role === 'owner' && check.on && check.software)) && (
        <div className="daily-actions">
          {software > 0 && <button type="button" className="btn" data-testid="daily-check-software" disabled={busy} onClick={sendSoftware}>Send card software {software}</button>}
          {check.on && check.software && (
            <button type="button" className="btn" data-testid="daily-check-software-stop" disabled={busy}
              onClick={() => void act(() => library.sendCardSoftware(artwork.id, null))}>Stop sending {check.software}</button>
          )}
        </div>
      )}
      {software > 0 && <p>It goes by itself, at night, and only to this piece.</p>}
      {message && <p role="status" data-testid="daily-check-message">{message}</p>}
    </div>
  );
}

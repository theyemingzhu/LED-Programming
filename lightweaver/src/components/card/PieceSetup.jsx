import { useMemo, useSyncExternalStore } from 'react';
import { PiecePicker } from './PiecePicker.jsx';
import { buildHomeItems, sortHomeItems } from '../../lib/homeItems.js';
import {
  PIECE_STEPS, keepsPageWifi, namesSentence, pageWifiName, pieceArtworkName, pieceStepLabel, pieceStepState,
  piecesTogether, setKeepPageWifi, subscribePieceSetup,
} from '../../lib/pieceSetup.js';
import './find-card.css';
import './piece-setup.css';

// The tick beside the Wi-Fi fields and, once a card has joined, on the pick
// screen. Off means forgotten at once.
export function KeepWifiTick() {
  const keep = useSyncExternalStore(subscribePieceSetup, keepsPageWifi, keepsPageWifi);
  return (
    <label className="piece-wifi-tick">
      <input type="checkbox" checked={keep} onChange={event => setKeepPageWifi(event.target.checked)} />
      <span>Use this for the next card too, until I close this page</span>
    </label>
  );
}

function lights(summary) {
  if (!summary?.leds) return 'No lights yet';
  return summary.leds === 1 ? '1 light' : `${summary.leds.toLocaleString()} lights`;
}

// Step 1: which saved piece goes on this card. One press installs it. The
// pictures are the same ones "Put another piece on this card" shows.
export function PieceChoice({ piece, title: Title, busy, busyText, disabled, notice, onChoose, onAnswer, onInstall, onPlain }) {
  const { setup, projects, tie, suggested, lastName } = piece;
  const wifi = useSyncExternalStore(subscribePieceSetup, pageWifiName, pageWifiName);
  const chosen = setup.project;
  // A piece that was already chosen elsewhere comes first, so it is in view.
  const items = useMemo(() => sortHomeItems(buildHomeItems({ onlineProjects: projects }))
    .sort((a, b) => Number(b.id === suggested?.id) - Number(a.id === suggested?.id))
    .map(item => ({
      ...item,
      note: <>{lights(item.summary)}{item.id === chosen?.id && <span className="piece-picked">Picked</span>}</>,
    })), [chosen?.id, projects, suggested?.id]);
  const opening = Boolean(chosen) && piece.openId !== chosen.id;
  const asks = Boolean(chosen) && tie.ask;
  const problem = setup.problem?.sentence || notice;
  return (
    <div className="piece-setup" data-testid="piece-choice">
      <header className="install-intro">
        <Title>Which piece is this?</Title>
        <p>{lastName && `This was ${lastName}’s card. ${suggested && chosen?.id === suggested.id ? `${chosen.title} is picked, but any piece can go on it. ` : 'Any piece can go on it. '}`}Plug the card in with a data cable, then pick the saved piece it will play. If the card has sockets marked USB and COM, use COM.</p>
      </header>
      <PiecePicker items={items} disabled={busy} onPick={item => onChoose(item.raw)} />
      {asks && (
        <section className="card piece-question" data-testid="piece-takeover">
          <h2>Is this card taking over for {tie.name}, or is it a second {chosen.title}?</h2>
          <div className="piece-setup-actions" role="group" aria-label="What this card is">
            <button type="button" className="btn" aria-pressed={setup.takeover === true} disabled={busy || (Boolean(tie.artworkId) && !piece.canTakeOver)}
              onClick={() => onAnswer(true)}>Taking over</button>
            <button type="button" className="btn" aria-pressed={setup.takeover === false} disabled={busy}
              onClick={() => onAnswer(false)}>A second one</button>
          </div>
          <p>{setup.takeover === true
            ? `${tie.name} keeps its looks, its place and its order. Its old card is no longer part of it.`
            : setup.takeover === false
              ? `Studio copies ${chosen.title} first, so the two can be changed apart.`
              : tie.artworkId && !piece.canTakeOver ? 'Only the owner can give a piece a new card. You can add a second one.' : 'Choose one to continue.'}</p>
        </section>
      )}
      {wifi && (
        <section className="card piece-wifi" data-testid="piece-wifi-kept">
          <p>Wi-Fi for this card: <strong><bdi>{wifi}</bdi></strong>. It is already filled in.</p>
          <KeepWifiTick />
        </section>
      )}
      {chosen && !opening && !piece.wiringOk && (
        <p className="piece-note" role="status">The wiring of {chosen.title} is not finished, so you will check the lights yourself after the install.</p>
      )}
      {problem && <p className="piece-problem" role="alert">{problem}</p>}
      <div className="piece-setup-actions">
        <button type="button" className="btn-lg" data-testid="piece-install" disabled={disabled || busy || !chosen || opening || (asks && setup.takeover === null)} onClick={onInstall}>
          {busy ? busyText : !chosen ? 'Pick a piece' : opening ? `Opening ${chosen.title}…` : `Install ${chosen.title} on this card`}
        </button>
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={onPlain}>Install without a saved piece</button>
      </div>
    </div>
  );
}

// Step 3: one list, in order. A line gets its mark only after a real answer.
export function PieceProgress({ piece, title: Title, percent = null, wifiState = '', children, onRetry, onByHand }) {
  const { setup } = piece;
  const stopped = setup.problem?.step || '';
  const rows = PIECE_STEPS.map(step => ({ step, state: pieceStepState(step, setup, wifiState) }));
  const paused = rows.some(row => row.state === 'stopped');
  return (
    <div className="piece-setup" data-testid="piece-progress">
      <header className="install-intro">
        <Title>{`Setting up ${setup.name}`}</Title>
        <p>{paused ? 'Setup paused.' : setup.done.includes('wifi') ? 'About a minute more.' : 'About two minutes.'} Leave the cable in.</p>
      </header>
      <ol className="card piece-steps" aria-live="polite">
        {rows.map(({ step, state }) => (
          <li key={step} data-step={step} data-state={state}>
            <span className="piece-mark" aria-hidden="true">{state === 'done' ? '✓' : state === 'stopped' ? '!' : ''}</span>
            <span>{pieceStepLabel(step, { state, name: setup.name, network: setup.network, percent, wifiState })}
              <span className="sr-only">{{ done: ' (done)', stopped: ' (stopped)', now: ' (in progress)', later: ' (waiting)' }[state]}</span></span>
          </li>
        ))}
      </ol>
      {stopped && (
        <section className="card piece-question">
          <p className="piece-problem" role="alert">{setup.problem.sentence}</p>
          <div className="piece-setup-actions">
            <button type="button" className="btn primary" onClick={onRetry}>Try again</button>
            {onByHand && <button type="button" className="btn" onClick={onByHand}>{stopped === 'piece' ? 'Open Artworks and places' : 'Finish by hand'}</button>}
          </div>
        </section>
      )}
      {children}
    </div>
  );
}

// Step 4 and 5: the piece plays. The person's eyes are the last check.
export function PieceLit({ piece, title: Title, onNext, onOff, onTogether }) {
  const { setup } = piece;
  const artworkName = pieceArtworkName(setup);
  const together = piecesTogether(setup.pieces);
  return (
    <div className="piece-setup" data-testid="piece-lit">
      <header className="install-intro">
        <Title>{`${setup.name} is playing. Do the lights look right?`}</Title>
        {artworkName && <p>Saved in Artworks and places as <bdi>{artworkName}</bdi>.</p>}
        <p>{pageWifiName() ? 'The next card starts at the pictures, with the Wi-Fi already filled in.' : 'The next card starts at the pictures.'} "Something is off" opens the light check.</p>
        {setup.resumed && <p className="piece-note" role="status" data-testid="piece-resumed">{setup.resumed.sentence}</p>}
      </header>
      <div className="piece-setup-actions">
        <button type="button" className="btn-lg" onClick={onNext}>Yes, next card</button>
        <button type="button" className="btn" onClick={onOff}>Something is off</button>
        {setup.resumed?.startFresh && <button type="button" className="btn btn-ghost" onClick={() => void piece.startFresh()}>Start fresh instead</button>}
      </div>
      {together.length > 1 && (
        <section className="card piece-question" data-testid="piece-together">
          <h2>{namesSentence(together.map(item => item.name))} are {together.length === 2 ? 'both' : 'all'} on {setup.network || 'the same Wi-Fi'}</h2>
          <ol className="piece-order">{together.map((item, index) => <li key={item.artworkId}><span>{index + 1}</span>{item.name}</li>)}</ol>
          <p>This is the order from left to right. You can change it there.</p>
          <div className="piece-setup-actions"><button type="button" className="btn" onClick={() => onTogether(together)}>Play them together</button></div>
        </section>
      )}
    </div>
  );
}

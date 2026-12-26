import { useMemo, useState, useSyncExternalStore } from 'react';
import { ProjectPreview } from '../projects/ProjectPreview.jsx';
import { onlineProjectLabels } from '../../lib/onlineProjectLabels.js';
import { readProjectSummary } from '../../lib/projectSummary.js';
import {
  PIECE_STEPS, keepsPageWifi, namesSentence, pageWifiName, pieceStepLabel, piecesTogether, setKeepPageWifi, subscribePieceSetup,
} from '../../lib/pieceSetup.js';
import '../home/home.css';
import './piece-setup.css';

const SHOWN = 6;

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

// Step 1: which saved piece goes on this card. One press installs it.
export function PiecePicker({ piece, title: Title, busy, busyText, disabled, notice, onChoose, onAnswer, onInstall, onPlain }) {
  const { setup, projects, tie } = piece;
  const [all, setAll] = useState(false);
  const wifi = useSyncExternalStore(subscribePieceSetup, pageWifiName, pageWifiName);
  const labels = useMemo(() => onlineProjectLabels(projects), [projects]);
  const sorted = useMemo(() => [...projects].sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))), [projects]);
  const chosen = setup.project;
  // The picked one stays in view, wherever it sits in the list.
  const shown = all ? sorted : sorted.filter((item, index) => index < SHOWN || item.id === chosen?.id);
  const opening = Boolean(chosen) && piece.openId !== chosen.id;
  const asks = Boolean(chosen) && tie.ask;
  const problem = setup.problem?.sentence || notice;
  return (
    <div className="piece-setup" data-testid="piece-picker">
      <header className="install-intro">
        <Title>Which piece is this?</Title>
        <p>Plug the card in with a data cable, then pick the saved piece it will play. If the card has sockets marked USB and COM, use COM.</p>
      </header>
      <div className="home-gallery is-grid" role="group" aria-label="Saved pieces">
        {shown.map(item => {
          const summary = readProjectSummary(item.summary);
          return (
            <article key={item.id} className={`proj-card is-grid${item.id === chosen?.id ? ' is-active' : ''}`}>
              <button type="button" className="proj-card-open" aria-pressed={item.id === chosen?.id} disabled={busy}
                onClick={() => onChoose(item)}>
                <span className="proj-card-preview"><ProjectPreview summary={summary} /></span>
                <span className="proj-card-name">{labels.get(item.id) || item.title}</span>
                <span className="proj-card-meta"><span className="proj-card-line">{lights(summary)}</span></span>
              </button>
            </article>
          );
        })}
      </div>
      {sorted.length > shown.length && (
        <button type="button" className="btn piece-start" onClick={() => setAll(true)}>Show all {sorted.length} pieces</button>
      )}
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
export function PieceProgress({ piece, title: Title, percent = null, children, onRetry, onByHand }) {
  const { setup } = piece;
  const stopped = setup.problem?.step || '';
  return (
    <div className="piece-setup" data-testid="piece-progress">
      <header className="install-intro">
        <Title>{`Setting up ${setup.name}`}</Title>
        <p>{setup.done.includes('wifi') ? 'About a minute more.' : 'About two minutes.'} Leave the cable in.</p>
      </header>
      <ol className="card piece-steps" aria-live="polite">
        {PIECE_STEPS.map(step => {
          const state = setup.done.includes(step) ? 'done' : stopped === step ? 'stopped' : setup.step === step ? 'now' : 'later';
          return (
            <li key={step} data-step={step} data-state={state}>
              <span className="piece-mark" aria-hidden="true">{state === 'done' ? '✓' : state === 'stopped' ? '!' : ''}</span>
              <span>{pieceStepLabel(step, { name: setup.name, network: setup.network })}
                {step === 'software' && state === 'now' && percent > 0 && percent < 1 ? ` ${Math.round(percent * 100)}%` : ''}
                <span className="sr-only">{{ done: ' (done)', stopped: ' (stopped)', now: ' (in progress)', later: ' (waiting)' }[state]}</span></span>
            </li>
          );
        })}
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
  const together = piecesTogether(setup.pieces);
  return (
    <div className="piece-setup" data-testid="piece-lit">
      <header className="install-intro">
        <Title>{`${setup.name} is playing. Do the lights look right?`}</Title>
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

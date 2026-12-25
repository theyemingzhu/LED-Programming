// The path for a piece that went dark, one drawing and one step at a time:
// is it lit, push the plugs in, restart its power, give it a minute, try another
// socket, and either it is back or the maker is told. Words and causes: lib/darkPiece.js. Contract: docs/dark-piece.md.
//
// This component keeps which step is showing and what was typed. The piece page
// (PieceRemote) and the plate's way in (PlateHelp) hold everything else and say
// what the phone knows: `answered` is true, false, or null when it cannot ask.
// Nothing runs on a timer and nothing is sent without a press of Send.
import { useEffect, useId, useRef, useState } from 'react';

import { helpWords, noteRoom, noteWithTries, plugSentence, sentWithIt, triesFor } from '../../lib/darkPiece.js';
import { shrinkPhoto } from '../../lib/helpRequest.js';
import { CameraIcon, PieceDrawing } from './darkArt.jsx';
import { HelpPicture } from './HelpPicture.jsx';
import { OwnerHelpLine } from './OwnerHelpLine.jsx';
import './guide.css';
import './dark-help.css';

function whenText(iso) {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const time = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return at.toDateString() === new Date().toDateString() ? `Today, ${time}` : `${at.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time}`;
}

function Tell({ words, facts, asksEmail, onSend, onSent }) {
  const [note, setNote] = useState('');
  const [email, setEmail] = useState('');
  const [photo, setPhoto] = useState(null);
  const [wantsEmail, setWantsEmail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const picker = useRef(null);
  const id = useId();
  const withEmail = asksEmail || wantsEmail;

  const pick = async event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try { setPhoto(await shrinkPhoto(file)); setProblem(''); } catch { setProblem('That photo could not be used. Try another.'); }
  };
  const submit = async event => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem('');
    const { socket, ...known } = facts;
    const said = noteWithTries(note, socket);
    const result = await onSend({
      ...known, ...(said ? { note: said } : {}), ...(photo ? { photo: photo.data } : {}),
      ...(withEmail ? { email: email.trim() } : {}),
    });
    setBusy(false);
    if (result?.ok) { onSent(result.value); return; }
    if (result?.error?.code === 'email_needed') { setWantsEmail(true); return; }
    setProblem(result?.error?.code === 'too_many_reports' || result?.error?.status === 400 || result?.error?.code === 'unknown_plate' || result?.error?.code === 'invalid_request'
      ? result.error.message : 'It did not send. Check your connection, then try again.');
  };

  return (
    <form className="dark-tell" onSubmit={submit}>
      <div className="guide-card-copy"><h2>{words.headline}</h2><p>{words.line}</p></div>
      <input ref={picker} type="file" accept="image/*" hidden data-testid="dark-photo-input" onChange={pick} />
      <button type="button" className="dark-photo" data-testid="dark-photo" onClick={() => picker.current?.click()}>
        {photo ? <img src={photo.url} alt="Your photo" /> : <CameraIcon />}
        <span>{photo ? 'Change the photo' : 'Add a photo'}</span>
      </button>
      <label className="dark-field" htmlFor={`${id}n`}>Anything you noticed?
        <textarea id={`${id}n`} className="guide-field" rows={3} maxLength={noteRoom(facts.socket)} value={note} data-testid="dark-note"
          placeholder="It flickered first, then went out" onChange={event => setNote(event.target.value)} />
      </label>
      {withEmail && (
        <label className="dark-field" htmlFor={`${id}e`}>Your email, for the reply
          <input id={`${id}e`} className="guide-field" type="email" autoComplete="email" inputMode="email" required maxLength={254}
            placeholder="you@example.com" data-testid="dark-email" value={email} onChange={event => setEmail(event.target.value)} />
        </label>
      )}
      <section className="dark-with" data-testid="dark-with"><strong>Sent with it</strong><span>{sentWithIt(facts, { asksEmail: withEmail })}</span></section>
      {problem && <div role="alert"><p className="guide-notice">{problem}</p><OwnerHelpLine /></div>}
      <button type="submit" className="btn primary" disabled={busy} data-testid="dark-send">{busy ? 'Sending' : 'Send'}</button>
    </form>
  );
}

function SentSteps({ name, report }) {
  const steps = [
    { title: 'Sent', text: whenText(report?.createdAt), done: true },
    { title: 'Seen by the maker', text: report?.seenAt ? whenText(report.seenAt) : 'You’ll get an email', done: Boolean(report?.seenAt) },
    { title: 'Back on', text: `${name || 'Your piece'} is lit again`, done: false },
  ];
  return (
    <ol className="dark-steps" data-testid="dark-steps">
      {steps.map(step => <li key={step.title} data-done={step.done ? 'yes' : 'no'}><strong>{step.title}</strong><span>{step.text}</span></li>)}
    </ol>
  );
}

export default function DarkHelp({
  name = '', plug = '', shape = null, answered = null, checking = false, start = 'lit', report = null, asksEmail = false, brownouts = 0,
  lookLabel = 'Choose a look', onEngage = () => {}, onFind = async () => null, onNewWifi = null, onTurnOn = null, onChooseLook, onSend, onBackOn = null,
  onNotNow = null, onDone, onClose = () => {},
}) {
  const first = start === 'part' ? 'tell' : start === 'restart' ? 'cords' : start;
  const [step, setStep] = useState(first);
  const [saw, setSaw] = useState(['weak', 'part'].includes(start) ? start : 'dark');
  const [restarted, setRestarted] = useState(false);
  const [socket, setSocket] = useState(false);
  const [sent, setSent] = useState(report);
  const [again, setAgain] = useState('');
  const box = useRef(null);
  const words = helpWords(name);
  const piece = name || 'your piece';

  // A report read after this opened: show where it stands instead of asking again.
  useEffect(() => { if (report && step === first && !restarted && ['lit', 'restart', 'part'].includes(start)) { setSent(report); setSaw(report.saw || 'dark'); setStep('sent'); } }, [report, step, start, first, restarted]);
  // The phone reached the piece after "Try again": nothing is wrong any more.
  useEffect(() => { if (step === 'silent' && answered === true) onClose(); }, [step, answered, onClose]);

  const go = next => { onEngage(); setAgain(''); setStep(next); box.current?.scrollIntoView?.({ block: 'start' }); };
  const tell = (what = saw) => { setSaw(what); go('tell'); };
  const stillDark = async () => {
    const found = await onFind();
    if (found?.reachable && found.blackout) go('off');
    else if (!socket && triesFor(found ? found.reachable : answered).includes('socket')) go('socket');
    else tell('dark');
  };
  const card = step === 'sent' && saw !== 'dark' ? words.sentOn : words[step];
  const copy = <div className="guide-card-copy" role="status"><h2>{card.headline}</h2><p>{step === 'cords' && plug ? `${card.line} ${plugSentence(plug)}` : card.line}</p></div>;
  const draw = (mode, label) => <PieceDrawing mode={mode} shape={shape} label={label} />;
  const tries = triesFor(answered);
  const picture = id => <div><HelpPicture id={id} /></div>;
  const count = id => <p className="dark-count" data-testid="dark-count">{`Try ${tries.indexOf(id) + 1} of ${tries.length}`}</p>;
  const hot = <p className="guide-notice">Hot, or smells burnt? Leave it unplugged and <button type="button" className="dark-link" data-testid="dark-hot" onClick={() => tell('dark')}>tell the maker</button>.</p>;
  const quiet = (text, action, testId) => <button type="button" className="guide-quiet" data-testid={testId} onClick={action}>{text}</button>;
  const main = (text, action, testId, disabled = false) => <button type="button" className="btn primary" data-testid={testId} disabled={disabled} onClick={action}>{text}</button>;

  return (
    <section className="dark-help" ref={box} data-testid="dark-help" data-step={step}>
      {step === 'lit' && <>
        <div className="dark-choice">
          <button type="button" data-testid="dark-lit" onClick={() => go('silent')}>{draw('lit')}<span>Lit</span></button>
          <button type="button" data-testid="dark-dark" onClick={() => go('cords')}>{draw('dark')}<span>Dark</span></button>
        </div>
        {copy}
        <div className="guide-card-actions">{quiet('Only part of it is lit', () => tell('part'), 'dark-part')}</div>
      </>}
      {step === 'silent' && <>
        <div className="dark-art">{draw('lit', `${piece}, lit`)}</div>
        {copy}
        <div className="guide-card-actions">
          {main(checking ? 'Looking' : 'Try again', async () => { setAgain(''); const found = await onFind(); if (!found?.reachable) setAgain('Still not answering. Join the Wi-Fi it uses, then try again.'); }, 'piece-try-again', checking)}
          {onNewWifi && <button type="button" className="btn" data-testid="piece-new-wifi" onClick={onNewWifi}>I have new Wi-Fi</button>}
          {again && <p className="guide-notice">{again}</p>}
        </div>
      </>}
      {step === 'cords' && <>
        {picture('cords')}
        {copy}
        <div className="guide-card-actions">
          {count('cords')}
          {main('Still dark', () => go('restart'), 'dark-cords-still')}
          <button type="button" className="btn" data-testid="dark-cords-lit" onClick={() => { void onFind(); go('back'); }}>It’s lit</button>
          {hot}
        </div>
      </>}
      {step === 'restart' && <>
        {picture('restart')}
        {copy}
        <div className="guide-card-actions">
          {count('restart')}
          {main('It’s plugged in', () => { setRestarted(true); go('waking'); }, 'dark-plugged')}
          {hot}
        </div>
      </>}
      {step === 'socket' && <>
        {picture('socket')}
        {copy}
        <div className="guide-card-actions">
          {count('socket')}
          {main('It’s plugged in', () => { setSocket(true); go('waking'); }, 'dark-moved')}
          {quiet('I can’t, tell the maker', () => tell('dark'), 'dark-no-socket')}
        </div>
      </>}
      {step === 'waking' && <>
        <div className="dark-art dark-minute">
          <svg viewBox="0 0 300 300" aria-hidden="true"><circle cx="150" cy="150" r="142" /><circle className="dark-minute-run" cx="150" cy="150" r="142" pathLength="100" /></svg>
          {draw('waking', `${piece}, starting up`)}
        </div>
        {copy}
        <div className="guide-card-actions">
          {main('Yes, it’s lit', () => { void onFind(); go('back'); }, 'dark-yes')}
          <button type="button" className="btn" data-testid="dark-still" disabled={checking} onClick={() => void stillDark()}>{checking ? 'Looking' : 'Still dark'}</button>
        </div>
      </>}
      {step === 'back' && <>
        <div className="dark-art">{draw('lit', `${piece}, lit`)}</div>
        {copy}
        <div className="guide-card-actions">
          {main(lookLabel, onChooseLook, 'dark-choose')}
          {quiet('It went dark again', () => tell('dark'), 'dark-again')}
        </div>
      </>}
      {step === 'off' && <>
        <div className="dark-art">{draw('dark', `${piece}, dark`)}</div>
        {copy}
        <div className="guide-card-actions">
          {main('Turn on the lights', async () => { onEngage(); if (await onTurnOn?.()) go('back'); else setAgain('It did not answer. Try again.'); }, 'dark-turn-on')}
          {quiet('It’s still dark', () => tell('dark'), 'dark-off-still')}
          {again && <p className="guide-notice">{again}</p>}
        </div>
      </>}
      {step === 'weak' && <>
        <div className="dark-art">{draw('part', `${piece}, losing power`)}</div>
        {copy}
        <div className="guide-card-actions">
          {main('Tell the maker', () => tell('weak'), 'dark-weak-tell')}
          {quiet('Not now', onNotNow, 'dark-not-now')}
        </div>
      </>}
      {step === 'tell' && <Tell words={words.tell} asksEmail={asksEmail} onSend={onSend}
          facts={{ saw, answered, restarted, socket, ...(brownouts ? { brownouts } : {}) }} onSent={value => { setSent(value); go('sent'); }} />}
      {/* Straight here from the guide: a way out for someone who only looked. */}
      {step === 'tell' && start === 'part' && <div className="guide-card-actions">{quiet('Not now', onClose, 'dark-part-not-now')}</div>}
      {step === 'sent' && <>
        <div className="dark-art dark-art-small">{draw(saw === 'dark' ? 'dark' : 'part')}</div>
        <SentSteps name={name} report={sent} />
        {copy}
        <div className="guide-card-actions">
          <button type="button" className="btn" data-testid="dark-done" onClick={onDone}>Done</button>
          {onBackOn && quiet('It came back on', async () => { if (await onBackOn()) go('back'); }, 'dark-came-back')}
        </div>
      </>}
    </section>
  );
}

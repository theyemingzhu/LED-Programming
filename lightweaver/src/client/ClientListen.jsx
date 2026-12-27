import React, { useEffect, useRef, useState } from 'react';
import { CLIENT_LISTEN_HELP, browserWakeLock, createClientListening } from './clientSound.js';

const MIC = <svg viewBox="0 0 24 24" aria-hidden="true" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>;

// One Listen button: this phone's microphone feeds the piece's lights while the
// page stays open. Shown only for a card that takes sound from this page.
export function ClientListen({ session, disabled = false }) {
  const [on, setOn] = useState(false);
  const [error, setError] = useState('');
  const meterRef = useRef(null);
  const listeningRef = useRef(null);
  // One start at a time: a second press, an unmount or a changed card while the
  // code is loading must not leave a second listener running.
  const runRef = useRef(0);

  const stop = () => { runRef.current += 1; listeningRef.current?.stop(); listeningRef.current = null; setOn(false); };

  const start = async () => {
    if (listeningRef.current) return;
    const run = ++runRef.current;
    setError('');
    setOn(true);
    const { createLiveAudioBands } = await import('../lib/liveAudioBands.js');
    if (runRef.current !== run) return;
    if (!session) { setOn(false); return; }
    let first = true;
    const listening = createClientListening({
      transport: session.soundTransport,
      send(levels) {
        const start = first;
        first = false;
        return session.sendLevels(levels, start);
      },
      requestWakeLock: browserWakeLock(),
      createEngine: options => createLiveAudioBands({
        getUserMedia: constraints => navigator.mediaDevices.getUserMedia(constraints),
        AudioContextCtor: globalThis.AudioContext || globalThis.webkitAudioContext,
        ...options,
      }),
      onMeter: bands => {
        const el = meterRef.current;
        if (!el) return;
        el.style.setProperty('--b', String(bands.bass));
        el.style.setProperty('--m', String(bands.mid));
        el.style.setProperty('--h', String(bands.hi));
      },
    });
    listeningRef.current = listening;
    setOn(true);
    const result = await listening.start();
    if (listeningRef.current !== listening) return;
    if (!result.ok) { listeningRef.current = null; setOn(false); setError(result.message); }
  };

  // Leaving the page, hiding it, or losing the card lets go of the microphone.
  useEffect(() => {
    const hide = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', hide);
    return () => { document.removeEventListener('visibilitychange', hide); runRef.current += 1; listeningRef.current?.stop(); listeningRef.current = null; };
  }, []);
  // A lost or replaced card ends the run: the old sender must not keep sending.
  const firstSession = useRef(true);
  useEffect(() => { if (firstSession.current) { firstSession.current = false; return; } stop(); }, [session]);

  return <div className="cl-listen">
    <button type="button" className="cl-button cl-listen-button" aria-pressed={on} disabled={disabled} data-testid="client-listen"
            onClick={() => (on ? stop() : void start())}>
      {MIC}<span>{on ? 'Stop listening' : 'Listen'}</span>
      {on && <span ref={meterRef} className="cl-meter" data-testid="client-listen-meter" aria-hidden="true"><i/><i/><i/></span>}
    </button>
    <p className="cl-hint" role="status">{error || CLIENT_LISTEN_HELP}</p>
  </div>;
}

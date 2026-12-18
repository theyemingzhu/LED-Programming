import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FRAME_MS, KEEPALIVE_MS, TILT_SENTENCE, brightnessCap, createPaint, createPlaySender, defaultCreateTransport,
  frameHex, ledPositions, playGate, requestTilt, sameFrame, tiltToHue,
} from './clientPlay.js';
import { browserWakeLock } from './clientSound.js';

const W = 800;
const H = 500;
const MAX_STEPS = 4;      // extra points a fast swipe may add per frame
const STEP = 0.04;        // spacing of those points, in map widths

// Drag a finger over the map to paint light on the piece. Leaving, hiding the page
// or losing the card stops the stream, and the card returns to its look by itself.
export default function ClientPlay({ session, status, controls, palette, lookName }) {
  const canvasRef = useRef(null);
  const runRef = useRef(null);
  const pointers = useRef(new Map());
  const tilt = useRef(0);
  const live = useRef({});
  const [phase, setPhase] = useState('idle');       // idle | starting | playing
  const [message, setMessage] = useState('');
  const [ambient, setAmbient] = useState(true);
  const [tiltState, setTiltState] = useState('');    // '' | granted | denied | unavailable
  const [count, setCount] = useState(0);

  const blackout = controls?.blackout === true;
  const gate = playGate({ status, authority: session?.playAuthority, blackout: false });
  const cap = brightnessCap({ tuning: controls?.tuning, look: controls?.look, blackout });
  live.current = { cap, ambient, blackout, palette };
  const preview = useMemo(() => ledPositions(count || 40), [count]);

  const draw = rendered => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext?.('2d');
    if (!ctx) return;
    ctx.globalCompositeOperation = 'source-over';
    const css = getComputedStyle(canvas);
    ctx.fillStyle = css.getPropertyValue('--bg-canvas').trim() || 'black';
    ctx.fillRect(0, 0, W, H);
    const { positions, rows } = runRef.current?.paint || preview;
    const radius = Math.max(4, Math.min(16, (W / Math.max(8, Math.ceil(positions.length / Math.max(1, rows)))) * 0.42));
    positions.forEach((position, index) => {
      const rgb = rendered?.[index] || [0, 0, 0];
      const glow = Math.min(1, (rgb[0] + rgb[1] + rgb[2]) / 300);
      const x = position.x * W; const y = position.y * H;
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = css.getPropertyValue('--border').trim() || 'dimgray';
      ctx.beginPath(); ctx.arc(x, y, radius * 0.45, 0, 7); ctx.fill();
      if (glow > 0.02) {
        ctx.globalCompositeOperation = 'lighter';
        const g = ctx.createRadialGradient(x, y, 0, x, y, radius * 2.4);
        const c = rgb.map(v => Math.round(Math.min(255, v * 1.2)));
        g.addColorStop(0, `rgba(${c[0]},${c[1]},${c[2]},${0.35 + glow * 0.65})`);
        g.addColorStop(1, `rgba(${c[0]},${c[1]},${c[2]},0)`);
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(x, y, radius * 2.4, 0, 7); ctx.fill();
      }
    });
  };

  // Idle map, before Start: the LEDs as dots so the screen is not empty.
  useEffect(() => { if (phase === 'idle') draw(null); }, [phase, preview]);

  const stop = (sentence = '') => {
    const current = runRef.current;
    runRef.current = null;
    if (current) {
      cancelAnimationFrame(current.raf);
      window.removeEventListener('deviceorientation', current.onTilt);
      void current.sender.stop();
      void Promise.resolve(current.lock?.release?.()).catch(() => {});
    }
    pointers.current.clear();
    setPhase('idle');
    if (sentence) setMessage(sentence);
  };

  const start = async () => {
    if (runRef.current || phase !== 'idle' || !gate.ok) return;
    setMessage(''); setPhase('starting');
    // First, still inside the tap: an iPhone only shows its motion permission here.
    const tiltResult = await requestTilt();
    setTiltState(tiltResult);
    try {
      const info = await session.request('/api/firmware-info');
      if (info?.cardId && info.cardId !== session.identity.cardId) throw new Error('A different card answered. Your lights have not been changed.');
      const pixels = Number(info?.pixels ?? status?.pixels);
      if (!Number.isInteger(pixels) || pixels < 1 || pixels > 4000) throw new Error('The card did not say how many lights it has.');
      setCount(pixels);
      const paint = createPaint({ count: pixels, palette: live.current.palette });
      const sender = createPlaySender({ authority: session.playAuthority, host: session.host, createTransport: defaultCreateTransport });
      const onTilt = event => { tilt.current = Number.isFinite(event.gamma) ? event.gamma : 0; };
      if (tiltResult === 'granted') window.addEventListener('deviceorientation', onTilt);
      const current = { paint, sender, onTilt, raf: 0, lock: null, last: 0, sentAt: 0, sent: null, inFlight: false };
      runRef.current = current;
      // The first frame proves the card takes the stream before the screen says it is playing.
      const first = frameHex(paint.render(performance.now(), { ambient: live.current.ambient }), live.current.cap);
      await sender.send(first);
      if (runRef.current !== current) return;
      current.sent = first; current.sentAt = performance.now();
      browserWakeLock()().then(lock => { if (runRef.current === current) current.lock = lock; else void Promise.resolve(lock?.release?.()).catch(() => {}); });
      setPhase('playing');

      const tick = now => {
        if (runRef.current !== current) return;
        current.raf = requestAnimationFrame(tick);
        if (now - current.last < FRAME_MS) return;
        current.last = now;
        const hue = tiltToHue(tilt.current);
        for (const pointer of pointers.current.values()) {
          const dist = Math.hypot(pointer.x - pointer.px, pointer.y - pointer.py);
          const steps = Math.min(MAX_STEPS, Math.max(1, Math.ceil(dist / STEP)));
          for (let step = 1; step <= steps; step += 1) {
            const k = step / steps;
            paint.touch({ x: pointer.px + (pointer.x - pointer.px) * k, y: pointer.py + (pointer.y - pointer.py) * k, at: now, hueDegrees: hue, finger: pointer.finger });
          }
          pointer.px = pointer.x; pointer.py = pointer.y;
        }
        const state = live.current;
        if (state.blackout) { stop('The lights were turned off, so Play stopped.'); return; }
        const rendered = paint.render(now, { ambient: state.ambient });
        draw(rendered);
        const hex = frameHex(rendered, state.cap);
        // Only changed frames go out, with a heartbeat well inside the card's 6 second lease.
        if (current.inFlight || (sameFrame(hex, current.sent) && now - current.sentAt < KEEPALIVE_MS)) return;
        current.inFlight = true;
        current.sender.send(hex).then(() => { current.sent = hex; current.sentAt = now; }, cause => {
          if (runRef.current === current) stop(`${cause?.message || 'The lights stopped answering.'} They go back to their look on their own.`);
        }).finally(() => { current.inFlight = false; });
      };
      current.raf = requestAnimationFrame(tick);
    } catch (cause) {
      const current = runRef.current;
      if (current) { runRef.current = null; window.removeEventListener('deviceorientation', current.onTilt); void current.sender.stop(); }
      setPhase('idle');
      setMessage(cause?.message || 'Play could not start. Try again.');
    }
  };

  // Hidden page, a lost card, or leaving the tab ends the run.
  useEffect(() => {
    const hide = () => { if (document.hidden && runRef.current) stop('Play stopped because the page was hidden. Your lights are back on their look.'); };
    document.addEventListener('visibilitychange', hide);
    return () => { document.removeEventListener('visibilitychange', hide); stop(); };
  }, []);
  const firstSession = useRef(true);
  useEffect(() => { if (firstSession.current) { firstSession.current = false; return; } if (runRef.current) stop('The connection changed, so Play stopped.'); }, [session]);

  const place = event => {
    const rect = canvasRef.current.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height };
  };
  const down = event => {
    if (!runRef.current) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const used = new Set([...pointers.current.values()].map(pointer => pointer.finger));
    let finger = 0; while (used.has(finger)) finger += 1;
    const at = place(event);
    pointers.current.set(event.pointerId, { ...at, px: at.x, py: at.y, finger });
  };
  const move = event => { const pointer = pointers.current.get(event.pointerId); if (pointer) Object.assign(pointer, place(event)); };
  const up = event => { pointers.current.delete(event.pointerId); };

  const playing = phase === 'playing';
  return <section className="cl-play" aria-labelledby="play-title" data-testid="client-play">
    <h2 id="play-title">Play with light</h2>
    {!gate.ok
      ? <div className="cl-empty" role="status" data-testid="play-gate"><h3>{gate.sentence}</h3></div>
      : <>
        <p className="cl-hint">{playing ? `Drag a finger over the map. Two fingers paint two trails. Colours come from ${lookName || 'this look'}.` : 'Paint light onto your piece with a finger. When you leave, it goes back to its look on its own.'}</p>
        <div className="cl-play-frame">
          <canvas ref={canvasRef} width={W} height={H} className="cl-play-canvas" data-testid="play-canvas" data-playing={playing}
            role="img" aria-label="Map of your lights. Drag to paint."
            onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
        </div>
        <div className="cl-play-actions">
          <button type="button" className={`cl-big ${playing ? '' : 'cl-primary'}`} data-testid="play-toggle" disabled={phase === 'starting' || (blackout && !playing)}
            onClick={() => (playing ? stop() : void start())}>{phase === 'starting' ? 'Starting…' : playing ? 'Leave Play' : 'Start Play'}</button>
          <button type="button" className="cl-big" aria-pressed={ambient} data-testid="play-glow" onClick={() => setAmbient(value => !value)}>Soft glow underneath: {ambient ? 'On' : 'Off'}</button>
        </div>
        {!playing && <p className="cl-hint">{TILT_SENTENCE}</p>}
        {playing && tiltState === 'denied' && <p className="cl-hint" role="status">Tilt is off. You can still paint.</p>}
        {playing && tiltState === 'unavailable' && <p className="cl-hint" role="status">This phone has no tilt sensor. You can still paint.</p>}
        {playing && <p className="cl-hint" role="status">Never brighter than your brightness setting ({Math.round(cap * 100)}%).</p>}
        {blackout && !playing && <p className="cl-hint" role="status">The lights are off. Turn them on to play.</p>}
      </>}
    {message && <div className="cl-message" role="status" data-testid="play-message">{message}</div>}
  </section>;
}

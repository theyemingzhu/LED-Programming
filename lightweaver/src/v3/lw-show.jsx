/* Light Weaver v3 — Show (sound-reactive) screen */
/* The piece listens: nine hand-tuned mandala modes driven by live audio
   (microphone or a song file), previewed on canvas with the simulator's
   radial-halo look, and optionally streamed to the card's LEDs through
   the bridge frame protocol (v1). Compute lives in lib/mandalaEngine.js;
   transport in lib/cardFrameStream.js — this file is UI + wiring only. */
import './live-show-groups.css';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useProject } from '../state/ProjectContext.jsx';
import {
  createMandalaEngine,
  frameToHex,
  KNOB_DEFAULTS,
  KNOB_META,
  KNOB_RANGES,
  MODE_KEYS,
  MODE_LIBRARY,
  RINGS,
  TOTAL_PIXELS,
} from '../lib/mandalaEngine.js';
import { createShowAudioFeatures } from '../lib/showAudioFeatures.js';
import { createDemoTrack, DEMO_TRACKS } from '../lib/demoTracks.js';
import { ShowVoices } from './ShowVoices.jsx';
import { exportComposition, importCompositionFile, loadCompositions, persistCompositions } from '../lib/showComposition.js';
import { download } from '../lib/export.js';
import {
  buildStarterComposition,
  characterKeyOf,
  patchGround,
  patchVoice,
  performanceComposition,
  restoreCharacters,
} from '../lib/showEnsembleBench.js';
import {
  createConnectedSpatialTemplate,
  createMandalaSpatialTemplate,
} from '../lib/showSpatialTemplate.js';
import { DEFAULT_FRAME_FPS } from '../lib/cardFrameStream.js';
import { onLightsLetGo } from '../lib/lightsHold.js';
import { lightsDirector } from '../lib/lightsDirector.js';
import { cardControlGeneration } from '../lib/cardController.js';
import { claimShowLights, SHOW_LIGHTS_CLAIM_ID, showLightDelivery, stopShowLights } from '../lib/showLights.js';
import { applyBenchStripView, templateStripIds, templateStripLength } from '../lib/benchStripView.js';
import { cardBridgeFeatureGap, hasCardBridge, pingCardBridge } from '../lib/cardBridge.js';
import { canPushDirectlyToCard } from '../lib/cardConnection.js';
import { createLiveControlAuthorityGate } from '../lib/cardLiveControl.js';
import { studioFingerprintForCard } from '../lib/cardCapabilityEvidence.js';
import { handBackToOnlineStudio } from '../lib/runtimeMode.js';
import { RoomSlot } from '../components/RoomSlot.jsx';
import { PaneBar, PaneDock, PanesMenu, usePanesFit } from './PaneDock.jsx';
import { SHOW_PANES } from '../lib/panePages.js';

const SLOW_MODES = MODE_LIBRARY.filter((m) => m.tier === 'slow');
const LIVELY_MODES = MODE_LIBRARY.filter((m) => m.tier === 'lively');

// Per-mode tuning knobs are the user's to set and keep. They live in the browser
// (survives app updates on the same device), can be exported to a file (portable
// to any device or a new piece), and that file is what gets baked into the code
// as the shipped defaults for every future build.
const MODE_PARAMS_KEY = 'lw.show.modeParams.v1';

function loadSavedParams() {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(MODE_PARAMS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch { return {}; }
}

function persistParams(allParams) {
  if (typeof localStorage === 'undefined') return;
  try { localStorage.setItem(MODE_PARAMS_KEY, JSON.stringify(allParams)); } catch { /* storage full/blocked */ }
}

function isTunedAway(knobs) {
  return KNOB_META.some(({ key }) => Math.abs((knobs?.[key] ?? KNOB_DEFAULTS[key]) - KNOB_DEFAULTS[key]) > 1e-6);
}

// ── canvas render (port of the simulator's fused halo render) ─────────────
function rgbaStr(r, g, b, a) {
  return `rgba(${r | 0},${g | 0},${b | 0},${a})`;
}

function frameHash(rgb) {
  let hash = 0x811C9DC5;
  for (let i = 0; i < rgb.length; i += 1) hash = Math.imul(hash ^ rgb[i], 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, '0');
}

// One pre-rendered white radial-glow sprite, tinted per pixel — replaces the
// old per-pixel ctx.createRadialGradient (up to 675 gradient allocations per
// frame). Same soft three-stop falloff and the same additive 'lighter'
// compositing; per-pixel halo brightness rides on globalAlpha at draw time
// (the 0.444 mid stop is the full-brightness 0.4/0.9 stop ratio).
const GLOW_SPRITE_R = 32;
const LAYOUT_INK = 'rgba(150,120,80,1)';
let glowSprite = null;
let glowTintCtx = null;
function ensureGlowSprite() {
  if (glowTintCtx) return true;
  if (typeof document === 'undefined') return false;
  const size = GLOW_SPRITE_R * 2;
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = size;
  const sctx = sprite.getContext('2d');
  const g = sctx.createRadialGradient(GLOW_SPRITE_R, GLOW_SPRITE_R, 0, GLOW_SPRITE_R, GLOW_SPRITE_R, GLOW_SPRITE_R);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.4, 'rgba(255,255,255,0.444)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  sctx.fillStyle = g;
  sctx.fillRect(0, 0, size, size);
  glowSprite = sprite;
  const tint = document.createElement('canvas');
  tint.width = tint.height = size;
  glowTintCtx = tint.getContext('2d');
  return true;
}

// `colors` is the engine's shared colorFrame() buffer (Float32Array TOTAL*3),
// computed once per frame and reused by the LED-frame encode.
function renderSpatial(ctx, engine, geom, colors, samples, templateKind, quiet) {
  const { W, cx, cy, maxR } = geom;
  const master = engine.getRenderMaster();
  const haveGlow = ensureGlowSprite();
  const glowSize = GLOW_SPRITE_R * 2;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#050403';
  if (templateKind === 'mandala') {
    ctx.beginPath(); ctx.arc(cx, cy, maxR * 1.08, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = LAYOUT_INK;
    ctx.globalAlpha = 0.04;
    ctx.lineWidth = Math.max(1, W * 0.002);
    for (let r = 0; r < RINGS.length; r++) {
      ctx.beginPath(); ctx.arc(cx, cy, RINGS[r].rf * maxR, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  } else {
    ctx.fillRect(0, 0, geom.W, geom.H);
  }
  // Dot size follows the light COUNT so a sparse piece fills in instead of
  // scattering: total lit area stays roughly constant as pixels thin out.
  // 0.338/sqrt(675) ≈ 0.013 — the Mandala's original dot — so dense layouts are
  // unchanged; sparse ones get proportionally larger, softer dots.
  const activeCount = Math.max(1, engine.getDensity().activeCount);
  const dot = Math.max(0.010 * maxR, Math.min(0.05 * maxR, 0.338 * maxR / Math.sqrt(activeCount)));
  // This outline is preview-only. Never alter RGB data sent to the card.
  if (quiet) {
    ctx.strokeStyle = LAYOUT_INK;
    ctx.lineWidth = 1;
  }
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < samples.length; i++) {
    if (samples[i].stripId === null) continue;
    const v = Math.min(1, engine.getIntensity(i) * master);
    const x = cx + samples[i].x * maxR;
    const y = cy + samples[i].y * maxR;
    const cr = colors[i * 3], cg = colors[i * 3 + 1], cb = colors[i * 3 + 2];
    if (v > 0.03 && haveGlow) {
      const gr = dot * (1.4 + v * 3.0);
      // tint the white sprite with this pixel's color, then draw it additively
      glowTintCtx.globalCompositeOperation = 'copy';
      glowTintCtx.fillStyle = rgbaStr(cr, cg, cb, 1);
      glowTintCtx.fillRect(0, 0, glowSize, glowSize);
      glowTintCtx.globalCompositeOperation = 'destination-in';
      glowTintCtx.drawImage(glowSprite, 0, 0);
      ctx.globalAlpha = Math.min(0.9, 0.22 + v * 0.7);
      ctx.drawImage(glowTintCtx.canvas, x - gr, y - gr, gr * 2, gr * 2);
      ctx.globalAlpha = 1;
    }
    const lit = Math.max(0.05, v);
    ctx.fillStyle = rgbaStr(cr, cg, cb, Math.min(1, 0.12 + lit * 0.85));
    ctx.beginPath(); ctx.arc(x, y, dot, 0, Math.PI * 2); ctx.fill();
    if (quiet) {
      ctx.globalAlpha = 0.48;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }
  ctx.globalCompositeOperation = 'source-over';
}

// LED-frame encodes (frameRGB → resample → hex) are gated to the stream's
// ~18fps wire cadence instead of every RAF tick; the small epsilon keeps RAF's
// ~16.7ms quantization from landing the cadence a whole tick late.
const STREAM_ENCODE_GAP_MS = 1000 / DEFAULT_FRAME_FPS - 8;

// The canvas repaint (a full palette walk + a tinted glow sprite per lit pixel)
// is the heavy part of the loop. On a 120Hz display RAF fires every ~8ms, so
// painting every tick did that work up to 120×/sec for a slow, warm look the
// eye reads fine at ~48fps. Physics still ticks every RAF (smooth motion); only
// the paint is capped, which is the lag fix.
const PAINT_GAP_MS = 1000 / 48 - 4;

// ── small UI pieces (v3 token styling, inline where no class fits) ─────────
// Every selectable thing on this screen is drawn by this one function —
// sound source, template, bench strip, engine mode, the demo tracks — so it
// is the only place the screen's selected-state vocabulary is decided.
//
// A chosen chip wears the shared selected green. Amber is kept for what is playing now.
const chipStyle = (on) => ({
  padding: '7px 10px',
  borderRadius: 2,
  fontSize: 'var(--text-small)',
  fontWeight: on ? 500 : 400,
  cursor: 'pointer',
  border: `1px solid ${on ? 'var(--control-selected-edge)' : 'var(--border-hair)'}`,
  background: on ? 'var(--control-selected)' : 'var(--bg-elev)',
  color: on ? 'var(--control-selected-ink)' : 'var(--text-mid)',
});

// Why the lights were let go (the reason strings suspendLights is called with), in plain words.
const LIGHTS_LET_GO_TEXT = {
  stop: 'Live sound stopped: the lights were stopped.',
  recover: 'Live sound stopped: the card was recovering its lights.',
};

// Prepare the new track while it is still disconnected from the analyser.
// Until this succeeds, leave the running song, mic or demo untouched.
export function prepareShowDemo(ensureAudio, id) {
  let track;
  try {
    const audio = ensureAudio();
    track = createDemoTrack(audio.ctx, id);
    track.start();
    return { audio, track };
  } catch {
    try { track?.dispose(); } catch { /* context closing */ }
    return null;
  }
}

export function AudioRecovery({ issue, onRetry, onDismiss }) {
  const retryRef = useRef(null);
  useEffect(() => {
    const retry = retryRef.current;
    // A request can settle with Show hidden behind a different tab.
    if (!retry?.getClientRects().length || document.hidden) return;
    retry.focus({ preventScroll: true });
    retry.parentElement.scrollIntoView({ block: 'center', inline: 'nearest' });
  }, [issue]);
  const mic = issue.type === 'mic';
  let message;
  const demo = issue.type === 'demo';
  if (demo) {
    message = 'Unable to start this built-in track. Retry or choose a different track under Built-in.';
  } else if (!mic) {
    message = issue.name === 'NotAllowedError'
      ? 'Playback was blocked. Choose another file or use Resume song to try again.'
      : 'Studio could not play this song. Try an MP3 or WAV file.';
  } else if (issue.name === 'NotAllowedError') {
    message = "Couldn't use the microphone: permission denied. Allow microphone access in site settings or choose Built-in.";
  } else if (issue.name === 'NotFoundError') {
    message = 'No microphone found. Connect a microphone or choose Built-in.';
  } else {
    message = 'Microphone unavailable. Check your input device or choose Built-in.';
  }
  return (
    <div className="sh-audio-recovery" data-testid="show-audio-recovery">
      <p role="alert">{message}</p>
      <button ref={retryRef} className="btn" type="button" onClick={onRetry}>{mic ? 'Retry mic' : demo ? 'Retry track' : 'Choose another file'}</button>
      <button className="btn" type="button" onClick={onDismiss}>Dismiss</button>
    </div>
  );
}

function Chip({ on, onClick, children, title, buttonRef }) {
  return (
    <button type="button" ref={buttonRef} title={title} aria-pressed={on} style={chipStyle(on)} onClick={onClick}>{children}</button>
  );
}

function ChipRow({ children }) {
  return <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{children}</div>;
}

const rangeFill = (value, min, max) => `${Math.round(((value - min) / ((max - min) || 1)) * 100)}%`;

function Slider({ k, v, value, min, max, step, onChange }) {
  return (
    <div className="slider-row">
      <div className="lab"><span className="k">{k}</span><span className="v">{v}</span></div>
      <input className="lw" type="range" aria-label={k} aria-valuetext={typeof v === 'string' ? v : undefined} style={{ '--fill': rangeFill(value, min, max) }} min={min} max={max} step={step} value={value} onChange={(e) => onChange(parseFloat(e.target.value))} />
    </div>
  );
}

function BandMeter({ label, value }) {
  return (
    <div style={{ flex: 1 }}>
      <div className="mono" style={{ fontSize: 'var(--text-micro)', color: 'var(--text-faint)', textAlign: 'center', marginBottom: 3 }}>{label}</div>
      <div style={{ height: 6, borderRadius: 3, background: 'var(--bg-elev)', overflow: 'hidden' }}>
        <div style={{ height: '100%', width: `${Math.round(Math.min(1, value) * 100)}%`, background: 'var(--accent)' }} />
      </div>
    </div>
  );
}

function ShowScreen({
  connected, cardLink, currentProject, go, onOpenSecureStudioTool, onOpenConnectionCenter,
  active = true,
}) {
  const panesFit = usePanesFit();
  const project = useProject();
  // Play keeps Show loaded behind its Playlist tab. Hidden and not streaming,
  // the animation loop idles; the sound itself keeps playing.
  const activeRef = useRef(active);
  activeRef.current = active;
  // A hidden stage measures 0x0; measure it again the moment it shows.
  const resizeStageRef = useRef(null);
  useEffect(() => { if (active) resizeStageRef.current?.(); }, [active]);
  const { strips, hidden, patchBoard, layerGroups } = project;
  const mandalaTemplate = useMemo(() => createMandalaSpatialTemplate(), []);
  const connectedTemplate = useMemo(
    () => createConnectedSpatialTemplate({ strips, hidden, patchBoard }),
    [strips, hidden, patchBoard],
  );
  const connectedUsable = useMemo(
    () => connectedTemplate.some(sample => sample.stripId !== null),
    [connectedTemplate],
  );
  const [requestedTemplate, setRequestedTemplate] = useState('connected');
  // Which one strip of the design goes to the card that is plugged in. Empty is
  // the whole design. This exists so a four-hundred-light piece that has not been
  // built yet can still be seen in real light on one short test strip: pick a
  // strip, its lights land on the front of the attached one. Preview only — it
  // streams frames and writes nothing, so there is no mode to remember to leave.
  const [benchStripId, setBenchStripId] = useState('');
  const activeTemplateKind = requestedTemplate === 'connected' && connectedUsable
    ? 'connected'
    : 'mandala';
  const activeTemplate = activeTemplateKind === 'connected' ? connectedTemplate : mandalaTemplate;
  const activePixels = activeTemplate.length || TOTAL_PIXELS;
  const outputOrder = useMemo(() => {
    const byStrip = new Map();
    return activeTemplate.map((sample) => {
      const pixelIndex = byStrip.get(sample.stripId) || 0;
      byStrip.set(sample.stripId, pixelIndex + 1);
      return `${sample.stripId}:${pixelIndex}`;
    }).join(',');
  }, [activeTemplate]);
  // One entry per strip the active template actually carries lights for. Offered
  // only when there is more than one — with a single strip there is nothing to
  // choose between, and "whole design" already IS that strip.
  const benchStripChoices = useMemo(() => templateStripIds(activeTemplate).map((id) => ({
    id,
    name: strips.find(strip => strip.id === id)?.name || id,
    length: templateStripLength(activeTemplate, id),
  })), [activeTemplate, strips]);
  // A strip that has been deleted or hidden must not stay selected, or the card
  // would quietly go dark with nothing on screen explaining why.
  useEffect(() => {
    setBenchStripId(current => (current && !benchStripChoices.some(choice => choice.id === current) ? '' : current));
  }, [benchStripChoices]);
  const samplePositions = useMemo(() => activeTemplate
    .map((sample) => `${sample.x.toFixed(3)}:${sample.y.toFixed(3)}`)
    .join(','), [activeTemplate]);

  // ── engine + mutable per-frame machinery live in refs ────────────────────
  const engineRef = useRef(null);
  if (!engineRef.current) engineRef.current = createMandalaEngine();
  const canvasRef = useRef(null);
  const stageRef = useRef(null);
  const templateRef = useRef(activeTemplate);
  const templateKindRef = useRef(activeTemplateKind);
  // Read inside the frame loop, so changing the choice does not tear down the
  // running animation.
  const benchStripRef = useRef('');
  benchStripRef.current = benchStripId;
  const audioRef = useRef({ ctx: null, analyser: null, source: null, micStream: null, elSource: null, objectUrl: '', demo: null });
  const featureRef = useRef(null);
  const playerRef = useRef(null);
  const fileInputRef = useRef(null);
  const streamRef = useRef(null); // this screen's claim on the lights, or null
  const startingLightsRef = useRef(null);
  const latestFrameRef = useRef(null); // the newest frame for the card, read by the lights director
  const authorityGateRef = useRef(null);
  const rgbBufRef = useRef(null);
  const colorBufRef = useRef(null);
  const hexBufRef = useRef(null);
  const renderFrameRef = useRef(null);
  const healthNoticeShownRef = useRef(false);
  const pausedRef = useRef(false);
  const resetTimingRef = useRef(false);
  const sourceRequestGenerationRef = useRef(0);
  const showProjectFingerprint = studioFingerprintForCard(currentProject || {}, cardLink, cardLink?.readiness?.projectFingerprint);
  const showRenderingContract = `${currentProject?.id || ''}:${showProjectFingerprint}:${activeTemplateKind}:${outputOrder}`;
  useEffect(() => () => startingLightsRef.current?.abort(), [active, showRenderingContract]);
  const showAuthorityInput = {
    connected: connected || cardLink?.readiness?.playbackReady === true,
    studioProject: {
      ...currentProject,
      projectFingerprint: showProjectFingerprint,
    },
    cardStatus: cardLink?.readiness || {},
  };
  if (!authorityGateRef.current) {
    authorityGateRef.current = createLiveControlAuthorityGate(showAuthorityInput);
  }
  const showTransition = authorityGateRef.current.update(showAuthorityInput, {
    contractKey: showRenderingContract,
    streamActive: Boolean(streamRef.current),
  });

  // ── UI state ──────────────────────────────────────────────────────────────
  const [modeKey, setModeKey] = useState('strata');
  const [preset, setPreset] = useState('Calm');
  const [sensitivity, setSensitivity] = useState(1.0);
  const [master, setMaster] = useState(0.75);
  const [source, setSource] = useState('quiet'); // quiet | mic | file | demo
  const [showTracks, setShowTracks] = useState(false);
  const [demoId, setDemoId] = useState('');
  const [fileName, setFileName] = useState('');
  const [songPaused, setSongPaused] = useState(false);
  const [onLights, setOnLights] = useState(false); // frames are reaching the card
  const [lightsClaimed, setLightsClaimed] = useState(false); // this screen holds the lights, delivered or not
  const [lightsBusy, setLightsBusy] = useState(false);
  const [audioIssue, setAudioIssue] = useState(null);
  const demoButtonRef = useRef(null);
  const micButtonRef = useRef(null);
  const fileButtonRef = useRef(null);
  const [notice, setNotice] = useState(null); // { kind: 'err'|'info', text, action? }
  const [levels, setLevels] = useState({ bass: 0, mid: 0, high: 0, energy: 0 });
  const [knobs, setKnobs] = useState(KNOB_DEFAULTS);
  const [tuneOpen, setTuneOpen] = useState(false);
  const [tuneStatus, setTuneStatus] = useState('');

  // ── the ensemble ("Voices") ───────────────────────────────────────────────
  // Two ways for the same piece to listen, switchable while the music plays:
  // 'modes' is the nine hand-tuned whole-piece effects, byte-for-byte what
  // shipped before this screen learned about voices; 'voices' hands the paint
  // step to an ensemble composition. Nothing else is torn down when this
  // changes — the audio graph, the analyser, and the card stream all belong to
  // refs that never see it — so the two can be A/B'd against one song.
  const [engineMode, setEngineMode] = useState('modes');   // 'modes' | 'voices'
  const [composition, setComposition] = useState(null);
  const [expandedVoiceId, setExpandedVoiceId] = useState(null);
  const [soloVoiceId, setSoloVoiceId] = useState(null);
  const [audition, setAudition] = useState(null);          // { voiceId, patch } | null
  const projectId = currentProject?.id || '';
  const compositionFileInput = useRef(null);
  const compositionTargetRef = useRef(null);
  useEffect(() => {
    compositionTargetRef.current = {
      projectId,
      stripIds: activeTemplateKind === 'mandala' ? templateStripIds(mandalaTemplate) : strips.map(strip => strip.id),
    };
    return () => { compositionTargetRef.current = null; };
  }, [activeTemplateKind, mandalaTemplate, projectId, strips]);
  const [compositionImporting, setCompositionImporting] = useState(false);
  const [pendingVoicesFile, setPendingVoicesFile] = useState(null);
  const [compositionFileStatus, setCompositionFileStatus] = useState('');

  const modeInfo = MODE_LIBRARY.find((m) => m.key === modeKey) || MODE_LIBRARY[0];

  // Load the user's saved defaults once and push them into the engine for every
  // mode, so tuning persists across app updates on this device.
  useEffect(() => {
    const saved = loadSavedParams();
    for (const key of MODE_KEYS) {
      if (saved[key]) engineRef.current.setModeParams(key, saved[key]);
    }
    setKnobs(engineRef.current.getModeParams(modeKey));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const changeKnob = useCallback((knob, value) => {
    engineRef.current.setModeParam(modeKey, knob, value);
    setKnobs(engineRef.current.getModeParams(modeKey));
    setTuneStatus('');
  }, [modeKey]);

  const saveDefaults = useCallback(() => {
    persistParams(engineRef.current.getAllModeParams());
    setTuneStatus('Saved as default on this device.');
  }, []);

  const resetKnobs = useCallback(() => {
    engineRef.current.resetModeParams(modeKey);
    setKnobs(engineRef.current.getModeParams(modeKey));
    setTuneStatus('');
  }, [modeKey]);

  const exportDefaults = useCallback(() => {
    if (typeof document === 'undefined') return;
    const payload = JSON.stringify(engineRef.current.getAllModeParams(), null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'lightweaver-mode-defaults.json';
    link.click();
    URL.revokeObjectURL(url);
    setTuneStatus('Exported. Keep this file to carry your settings anywhere.');
  }, []);

  useEffect(() => {
    templateRef.current = activeTemplate;
    templateKindRef.current = activeTemplateKind;
    engineRef.current.setTemplate(activeTemplate);
    rgbBufRef.current = null;
    colorBufRef.current = null;
    hexBufRef.current = null;
    if (pausedRef.current) renderFrameRef.current?.({ push: true });
  }, [activeTemplate, activeTemplateKind]);

  // ── composition: load, build, play, save ─────────────────────────────────
  // Saved silently under the project id, a sibling of the project file (never
  // inside it — see the header of showComposition.js: a knob turned mid-song
  // would otherwise change the project fingerprint and revoke this tab's live
  // control of the card).
  useEffect(() => {
    setSoloVoiceId(null);
    setAudition(null);
    setExpandedVoiceId(null);
    setCompositionFileStatus('');
    setPendingVoicesFile(null);
    if (!projectId) { setComposition(null); return; }
    const saved = loadCompositions(projectId);
    setComposition(saved.length > 0 ? restoreCharacters(saved[0]) : null);
  }, [projectId]);

  // The starter is built the first time Voices is opened, not on load: a
  // project the owner has not looked at yet should not get a composition
  // written under it.
  const buildStarter = useCallback(
    () => buildStarterComposition({ strips, layerGroups, template: activeTemplate }),
    [activeTemplate, layerGroups, strips],
  );

  const chooseEngineMode = useCallback((next) => {
    if (next === 'voices') setComposition((current) => current || buildStarter());
    setEngineMode(next);
  }, [buildStarter]);

  const rebuildComposition = useCallback(() => {
    setSoloVoiceId(null);
    setAudition(null);
    setComposition(buildStarter());
  }, [buildStarter]);

  const exportVoices = () => {
    if (!composition || !projectId) return;
    download(exportComposition({ ...composition, projectId }), 'lightweaver.voices.json');
  };

  const importVoices = async (event) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file || !projectId) return;
    setCompositionImporting(true);
    setCompositionFileStatus('');
    try {
      const json = await file.text();
      const target = compositionTargetRef.current;
      if (!target) return;
      if (target.projectId !== projectId) throw new Error('The project changed. Open the source project and try again.');
      const imported = importCompositionFile(json, target);
      setPendingVoicesFile({ json, imported, target });
      setCompositionFileStatus('Replace the current Voices with this file?');
    } catch (error) {
      if (compositionTargetRef.current) setCompositionFileStatus(error.message || 'Could not read the Voices file.');
    } finally {
      if (compositionTargetRef.current) setCompositionImporting(false);
    }
  };

  const replaceVoices = () => {
    if (!pendingVoicesFile || !projectId) return;
    const { json, imported, target } = pendingVoicesFile;
    try {
      const currentTarget = compositionTargetRef.current;
      if (currentTarget?.projectId !== target.projectId) throw new Error('The project changed. Open the source project and try again.');
      const next = currentTarget === target ? imported : importCompositionFile(json, currentTarget);
      const [saved] = persistCompositions(projectId, [next], { strict: true });
      setSoloVoiceId(null);
      setAudition(null);
      setExpandedVoiceId(null);
      setComposition(restoreCharacters(saved));
      setCompositionFileStatus('Voices imported.');
    } catch (error) {
      setCompositionFileStatus(error.message || 'Could not import Voices.');
    } finally {
      setPendingVoicesFile(null);
    }
  };

  // What the ENGINE gets: the authored composition plus the two live overlays
  // (solo dimming, held-chip audition) that are deliberately never saved.
  // Named `livePerformance`, not `performance` — a local called `performance`
  // would shadow the global the animation loop's `performance.now()` needs.
  const livePerformance = useMemo(
    () => (engineMode === 'voices'
      ? performanceComposition(composition, { soloVoiceId, audition })
      : null),
    [audition, composition, engineMode, soloVoiceId],
  );

  // Pushed straight through, not coalesced behind requestAnimationFrame: a
  // hidden or throttled tab never fires RAF, and an edit that waits for a
  // frame that never comes is an edit the owner watched do nothing. React
  // renders at most once per input event, so a Depth drag already arrives here
  // about once a frame anyway.
  useEffect(() => {
    if (livePerformance) engineRef.current.setComposition(livePerformance);
    else engineRef.current.clearComposition();
    // A paused song still has to show the edit — the loop is not painting.
    if (pausedRef.current) renderFrameRef.current?.({ push: true });
  }, [livePerformance]);

  useEffect(() => {
    if (!projectId || !composition) return undefined;
    const timer = setTimeout(() => { persistCompositions(projectId, [composition]); }, 400);
    return () => clearTimeout(timer);
  }, [composition, projectId]);

  // One card per area, in composition order (which buildStarterComposition
  // sorts centre-outwards). `fold` is the authored instance count, which is
  // what decides whether spread/direction are worth showing at all.
  const voiceCards = useMemo(() => {
    if (!composition) return [];
    const areaById = new Map((composition.areas || []).map((area) => [area.id, area]));
    return (composition.voices || []).map((voice) => {
      const area = areaById.get(voice.areaId) || null;
      return {
        id: voice.id,
        areaId: voice.areaId,
        name: area?.name || 'Motif',
        character: characterKeyOf(voice),
        band: typeof voice.band === 'string' ? voice.band : 'mid',
        depth: Number.isFinite(voice.depth) ? voice.depth : 0.5,
        spread: Number.isFinite(voice.spread) ? voice.spread : 0,
        direction: voice.direction === -1 ? -1 : 1,
        fold: area && Array.isArray(area.instances) ? Math.max(1, area.instances.length) : 1,
        unresolved: !area,
      };
    });
  }, [composition]);

  const commitVoice = useCallback((voiceId, patch) => {
    setAudition(null);
    setComposition((current) => patchVoice(current, voiceId, patch));
  }, []);

  const changeGround = useCallback((patch) => {
    setComposition((current) => patchGround(current, patch));
  }, []);

  // ── the one animation loop: analyze → tick → paint → (stream) ───────────
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    const geom = { W: 0, H: 0, cx: 0, cy: 0, maxR: 0 };
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const size = () => {
      const rect = canvas.getBoundingClientRect();
      geom.W = rect.width; geom.H = rect.height;
      canvas.width = rect.width * dpr; canvas.height = rect.height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      geom.cx = rect.width / 2; geom.cy = rect.height / 2;
      geom.maxR = Math.min(rect.width, rect.height) * 0.46;
    };
    size();
    let resizeTimer = 0;
    const onResize = () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(size, 150); };
    window.addEventListener('resize', onResize);
    resizeStageRef.current = size;

    let raf = 0;
    let prev = performance.now();
    let meterAt = 0;
    let encodeAt = 0;
    let paintAt = 0;
    let frameVersion = 0;
    const encodeFrame = () => {
      if (!authorityGateRef.current.canSend()) return;
      const stream = streamRef.current;
      if (!stream) return;
      rgbBufRef.current = engineRef.current.frameRGB(rgbBufRef.current, colorBufRef.current);
      hexBufRef.current = frameToHex(rgbBufRef.current, hexBufRef.current);
      if (stageRef.current) stageRef.current.dataset.frameHash = frameHash(rgbBufRef.current);
      // Only what goes to the card is narrowed. The canvas above keeps showing
      // the whole design, which is the point: the piece on screen, one strip of
      // it in real light. Same length either way, so the card is never sent a
      // different number of lights than it is configured for.
      latestFrameRef.current = applyBenchStripView(
        hexBufRef.current,
        templateRef.current,
        benchStripRef.current ? { mode: 'compact', stripId: benchStripRef.current } : null,
      );
    };
    const renderFrame = ({ push = false } = {}) => {
      const engine = engineRef.current;
      colorBufRef.current = engine.colorFrame(colorBufRef.current);
      renderSpatial(
        ctx,
        engine,
        geom,
        colorBufRef.current,
        templateRef.current,
        templateKindRef.current,
        canvas.dataset.quiet === 'true',
      );
      frameVersion += 1;
      if (stageRef.current) stageRef.current.dataset.frameVersion = String(frameVersion);
      if (push) encodeFrame();
    };
    renderFrameRef.current = renderFrame;
    const step = (now) => {
      if (resetTimingRef.current) {
        prev = now;
        resetTimingRef.current = false;
      }
      if (pausedRef.current || (!activeRef.current && !streamRef.current)) {
        raf = requestAnimationFrame(step);
        return;
      }
      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;
      const engine = engineRef.current;
      const audio = audioRef.current;
      if (audio.analyser && featureRef.current && engine.isListening()) {
        featureRef.current.updateAnalyser(audio.analyser, dt);
        engine.setFeatures(featureRef.current.getFeatures());
      }
      engine.tick(dt);
      // Per-pixel colors are computed once (in renderFrame) and shared by the
      // canvas paint and the wire encode. Paint is capped to ~48fps; force a
      // paint on an encode frame so the wire never sends stale colors.
      const stream = streamRef.current;
      const wantEncode = stream && now - encodeAt >= STREAM_ENCODE_GAP_MS;
      if (now - paintAt >= PAINT_GAP_MS || wantEncode) {
        paintAt = now;
        renderFrame();
      }
      if (wantEncode) {
        encodeAt = now;
        encodeFrame();
      }
      if (now - meterAt > 120) {
        meterAt = now;
        setLevels(engine.getLevels());
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);

    return () => {
      renderFrameRef.current = null;
      cancelAnimationFrame(raf);
      clearTimeout(resizeTimer);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  // ── teardown on unmount: lights released, audio closed ───────────────────
  useEffect(() => () => {
    sourceRequestGenerationRef.current += 1;
    const stream = streamRef.current;
    streamRef.current = null;
    latestFrameRef.current = null;
    if (stream) stream.release();
    const audio = audioRef.current;
    audio.micStream?.getTracks?.().forEach((track) => track.stop());
    audio.micStream = null;
    if (audio.demo) { try { audio.demo.dispose(); } catch { /* already closing */ } }
    audio.demo = null;
    if (audio.objectUrl) URL.revokeObjectURL(audio.objectUrl);
    try { audio.ctx?.close(); } catch { /* already closed */ }
    audio.ctx = null;
    audio.analyser = null;
  }, []);

  // ── returning to a backgrounded tab: revive audio, explain any pause ─────
  // Browsers clamp timers in hidden tabs (Chrome's 5-minute intensive
  // throttling clamps them to once a minute), so the stream's keepalive can
  // gap past the card's 2s watchdog and the lights fall back to their own
  // pattern until we resume. RAF pausing is fine — the pump re-sends the
  // latest frame — but a long gap deserves a friendly word.
  useEffect(() => {
    const onVisibility = () => {
      if (typeof document === 'undefined' || document.visibilityState !== 'visible') return;
      const audio = audioRef.current;
      if (!pausedRef.current && audio.ctx && (audio.ctx.state === 'suspended' || audio.ctx.state === 'interrupted')) {
        audio.ctx.resume().catch(() => { /* resumes on the next user gesture */ });
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // ── audio plumbing (mirrors the simulator's Web Audio pipeline) ──────────
  const ensureAudio = useCallback(() => {
    const audio = audioRef.current;
    if (!audio.ctx || !audio.analyser) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      audio.ctx ??= new Ctx();
      audio.analyser = audio.ctx.createAnalyser();
      audio.analyser.fftSize = 2048;
      // Feature extraction owns the musical envelope, so the browser analyser
      // only gets a light anti-jitter pass instead of a second heavy smoother.
      audio.analyser.smoothingTimeConstant = 0.15;
      featureRef.current = createShowAudioFeatures({
        sampleRate: audio.ctx.sampleRate,
        fftSize: audio.analyser.fftSize,
      });
    }
    // iOS reports 'interrupted' (phone call, Siri, control center) — treat it
    // exactly like 'suspended' and try to resume.
    if (audio.ctx.state === 'suspended' || audio.ctx.state === 'interrupted') {
      audio.ctx.resume().catch(() => { /* resumes on the next user gesture */ });
    }
    return audio;
  }, []);

  const connectSource = useCallback((node, toSpeakers) => {
    const audio = audioRef.current;
    if (audio.source) { try { audio.source.disconnect(); } catch { /* noop */ } }
    try { audio.analyser.disconnect(); } catch { /* noop */ }
    node.connect(audio.analyser);
    if (toSpeakers) audio.analyser.connect(audio.ctx.destination);
    audio.source = node;
  }, []);

  const stopMicTracks = useCallback(() => {
    const audio = audioRef.current;
    audio.micStream?.getTracks?.().forEach((track) => track.stop());
    audio.micStream = null;
  }, []);

  // A demo track is a third kind of source, alongside the mic and a file: an
  // ordinary AudioNode that connects to the same analyser. Only one is ever
  // alive, and it is disposed rather than parked — its scheduler is a timer.
  const stopDemo = useCallback(() => {
    const audio = audioRef.current;
    const demo = audio.demo;
    audio.demo = null;
    if (demo) { try { demo.dispose(); } catch { /* context closing */ } }
    setDemoId('');
  }, []);

  const goQuiet = useCallback(() => {
    sourceRequestGenerationRef.current += 1;
    stopMicTracks();
    stopDemo();
    try { playerRef.current?.pause(); } catch { /* noop */ }
    pausedRef.current = false;
    resetTimingRef.current = true;
    setSongPaused(false);
    engineRef.current.setListening(false);
    setShowTracks(false);
    setAudioIssue(null);
    setSource('quiet');
  }, [stopDemo, stopMicTracks]);

  const startMic = useCallback(async () => {
    if (globalThis.__LW_RUNTIME_MODE__?.secureTools === false) {
      if (onOpenSecureStudioTool) await onOpenSecureStudioTool('microphone');
      else handBackToOnlineStudio('microphone');
      return;
    }
    // iOS: the AudioContext must be created/resumed synchronously inside the
    // tap — any await first (like getUserMedia's permission prompt) consumes
    // the user-gesture activation and the context stays suspended forever.
    const requestGeneration = sourceRequestGenerationRef.current + 1;
    sourceRequestGenerationRef.current = requestGeneration;
    try {
      const audio = ensureAudio();
      const mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      if (sourceRequestGenerationRef.current !== requestGeneration) {
        mic?.getTracks?.().forEach((track) => track.stop());
        return;
      }
      try { playerRef.current?.pause(); } catch { /* noop */ }
      pausedRef.current = false;
      resetTimingRef.current = true;
      setSongPaused(false);
      stopMicTracks();
      stopDemo();
      audio.micStream = mic;
      connectSource(audio.ctx.createMediaStreamSource(mic), false);
      engineRef.current.setListening(true);
      setShowTracks(false);
      setSource('mic');
      setAudioIssue(null);
    } catch (error) {
      if (sourceRequestGenerationRef.current !== requestGeneration) return;
      const denied = /permission denied/i.test(error?.message);
      setAudioIssue({ type: 'mic', name: denied ? 'NotAllowedError' : error?.name });
    }
  }, [connectSource, ensureAudio, onOpenSecureStudioTool, stopDemo, stopMicTracks]);

  // Built-in music: no microphone, no file to find. Synthesised in the browser
  // (src/lib/demoTracks.js) and looping until something else takes the source.
  const startDemoTrack = useCallback((id, trigger) => {
    const requestGeneration = sourceRequestGenerationRef.current + 1;
    sourceRequestGenerationRef.current = requestGeneration;
    const prepared = prepareShowDemo(ensureAudio, id);
    if (!prepared) {
      setAudioIssue({ type: 'demo', id, trigger });
      return;
    }
    const { audio, track } = prepared;
    try { playerRef.current?.pause(); } catch { /* noop */ }
    stopMicTracks();
    stopDemo();
    audio.demo = track;
    try {
      connectSource(track.node, true);
    } catch {
      goQuiet();
      setAudioIssue({ type: 'demo', id, trigger });
      return;
    }
    pausedRef.current = false;
    resetTimingRef.current = true;
    setSongPaused(false);
    engineRef.current.setListening(true);
    setDemoId(id);
    setShowTracks(true);
    setSource('demo');
    setAudioIssue(null);
  }, [connectSource, ensureAudio, goQuiet, stopDemo, stopMicTracks]);

  const pickFile = useCallback(() => fileInputRef.current?.click(), []);

  const onFile = useCallback((e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const requestGeneration = sourceRequestGenerationRef.current + 1;
    sourceRequestGenerationRef.current = requestGeneration;
    let audio;
    try {
      audio = ensureAudio();
    } catch (error) {
      setAudioIssue({ type: 'file', name: error?.name });
      return;
    }
    const player = playerRef.current;
    stopMicTracks();
    stopDemo();
    if (audio.objectUrl) URL.revokeObjectURL(audio.objectUrl);
    audio.objectUrl = URL.createObjectURL(file);
    player.src = audio.objectUrl;
    player.loop = true;
    // A media element can only be wrapped in a source node once — create it the
    // first time, re-route it back through the analyser on every later pick
    // (the mic disconnects it when it takes over).
    if (!audio.elSource) audio.elSource = audio.ctx.createMediaElementSource(player);
    connectSource(audio.elSource, true);
    let playResult;
    try {
      playResult = player.play();
    } catch (error) {
      playResult = Promise.reject(error);
    }
    pausedRef.current = false;
    resetTimingRef.current = true;
    setSongPaused(false);
    engineRef.current.setListening(true);
    setFileName(file.name);
    setShowTracks(false);
    setSource('file');
    setAudioIssue(null);
    Promise.resolve(playResult).catch((error) => {
      if (sourceRequestGenerationRef.current !== requestGeneration) return;
      pausedRef.current = true;
      setSongPaused(true);
      setAudioIssue({ type: 'file', name: error?.name });
    });
  }, [connectSource, ensureAudio, stopDemo, stopMicTracks]);

  const toggleSongPause = useCallback(() => {
    if (source !== 'file' || !fileName) return;
    const requestGeneration = sourceRequestGenerationRef.current;
    const audio = audioRef.current;
    const player = playerRef.current;
    if (pausedRef.current) {
      let resumeResult = Promise.resolve();
      try {
        if (audio.ctx) resumeResult = Promise.resolve(audio.ctx.resume());
      } catch (error) {
        resumeResult = Promise.reject(error);
      }
      let playResult;
      try {
        playResult = player?.play();
      } catch (error) {
        playResult = Promise.reject(error);
      }
      Promise.all([resumeResult, Promise.resolve(playResult)]).then(() => {
        if (sourceRequestGenerationRef.current === requestGeneration && source === 'file') {
          pausedRef.current = false;
          resetTimingRef.current = true;
          setSongPaused(false);
          setAudioIssue(null);
        }
      }).catch((error) => {
        if (sourceRequestGenerationRef.current !== requestGeneration || source !== 'file') return;
        try { player?.pause(); } catch { /* noop */ }
        pausedRef.current = true;
        setSongPaused(true);
        setAudioIssue({ type: 'file', name: error?.name });
      });
      return;
    }
    try { player?.pause(); } catch { /* noop */ }
    renderFrameRef.current?.({ push: true });
    pausedRef.current = true;
    setSongPaused(true);
  }, [fileName, source]);

  // ── control handlers ─────────────────────────────────────────────────────
  const chooseMode = useCallback((key) => {
    engineRef.current.setMode(key);
    setModeKey(key);
    setKnobs(engineRef.current.getModeParams(key));
    setTuneStatus('');
  }, []);
  const choosePreset = useCallback((name) => {
    engineRef.current.setPreset(name);
    setPreset(name);
    setMaster(engineRef.current.getMaster());
  }, []);
  const changeSensitivity = useCallback((value) => {
    engineRef.current.setSensitivity(value);
    setSensitivity(value);
  }, []);
  const changeMaster = useCallback((value) => {
    engineRef.current.setMaster(value);
    setMaster(value);
  }, []);

  // ── the lights: start/stop the card frame stream ─────────────────────────
  const stopLights = useCallback(async (stopNotice) => {
    const claim = streamRef.current;
    if (!claim) return;
    streamRef.current = null;
    latestFrameRef.current = null;
    healthNoticeShownRef.current = false;
    setOnLights(false);
    setLightsClaimed(false);
    if (stopNotice) setNotice(stopNotice);
    else setNotice(current => current?.kind === 'pending' ? null : current);
    // An explicit Stop must queue the final cancel before waiting for it.
    const end = await stopShowLights(claim).catch(() => ({ state: 'error' }));
    if (!stopNotice && !streamRef.current && end?.state === 'error') {
      setNotice({ kind: 'err', text: 'Studio stopped sending frames but could not confirm the card stopped the preview. Check the connection.' });
    }
  }, []);

  useEffect(() => {
    if (!streamRef.current || !showTransition.requiresStop) return;
    void stopLights(showTransition.ok ? undefined : { kind: 'err', text: showTransition.message });
  }, [showTransition.message, showTransition.ok, showTransition.requiresStop, stopLights]);

  // What the lights director says about this screen's claim. It reconnects by
  // itself after a card restart or a Wi-Fi gap; this only words it, and lets
  // go when something else took the lights.
  const handleLightsStatus = useCallback(() => {
    const claim = streamRef.current;
    if (!claim) return;
    const status = lightsDirector.statusFor(SHOW_LIGHTS_CLAIM_ID);
    const delivery = showLightDelivery(status);
    setOnLights(delivery === 'streaming');
    if (!status) return;
    if (delivery === 'streaming') {
      if (healthNoticeShownRef.current) {
        healthNoticeShownRef.current = false;
        setNotice(current => current?.kind === 'pending' ? null : current);
      }
      return;
    }
    if (status.state === 'superseded' || status.state === 'error') {
      const hidden = /hidden/.test(status.error?.message || '');
      void stopLights({
        kind: status.state === 'error' ? 'err' : 'info',
        text: status.state === 'error'
          ? "The lights stopped receiving the show, so it's been paused. Check that your card is on and its page is open, then try again."
          : status.otherWindow === true
            ? 'Live sound stopped: another Studio window took the lights.'
            : (hidden
              ? 'Live sound stopped: Studio let go of the lights while this window was hidden.'
              : 'Live sound stopped: another screen took over the lights.'),
      });
      return;
    }
    if (delivery === 'waiting' && !healthNoticeShownRef.current) {
      healthNoticeShownRef.current = true;
      setNotice({ kind: 'pending', text: 'Waiting for the lights to answer… the show keeps playing here and resumes on the lights by itself.' });
    }
  }, [stopLights]);
  useEffect(() => lightsDirector.subscribe(handleLightsStatus), [handleLightsStatus]);
  // Another part of the app let the lights go on purpose (a Playlist preview
  // on the Play room's other tab). This claim is parked without a word, so
  // let it go here and say why.
  useEffect(() => onLightsLetGo(reason => {
    startingLightsRef.current?.abort();
    if (!streamRef.current) return;
    void stopLights({
      kind: 'info',
      text: LIGHTS_LET_GO_TEXT[reason] || 'Live sound stopped.',
    });
  }), [stopLights]);

  const toggleLights = useCallback(async event => {
    if (lightsBusy || startingLightsRef.current) return;
    if (streamRef.current) {
      setLightsBusy(true);
      await stopLights();
      setLightsBusy(false);
      return;
    }
    if (!event?.isTrusted || !activeRef.current || document.hidden) return;
    const start = new AbortController();
    startingLightsRef.current = start;
    const generation = cardControlGeneration(cardLink?.card?.id);
    setLightsBusy(true);
    try {
      const authority = authorityGateRef.current.update(showAuthorityInput, {
        contractKey: showRenderingContract,
        streamActive: false,
      });
      if (!authority.ok) {
        setNotice({ kind: 'err', text: authority.message });
        return;
      }
      if (!canPushDirectlyToCard()) {
        if (!hasCardBridge()) {
          setNotice({
            kind: 'err',
            text: "Studio can't reach your lights from here yet. Open your piece's card page once (tap “Open Lightweaver Studio” on it) so it can carry the show.",
          });
          return;
        }
        // Elicit a versioned reply so a quietly-bootstrapped bridge reports
        // its real protocol version before we gate on it. Retry once — a
        // sleepy card page often misses the first ping.
        // Three tries, 4 s each, a second apart: a quiet but healthy card
        // answers within that, and only then is it worth saying anything.
        let pinged = false;
        for (let attempt = 0; attempt < 3 && !pinged; attempt += 1) {
          if (attempt > 0) await new Promise(resolve => setTimeout(resolve, 1000));
          if (start.signal.aborted) return;
          try {
            await pingCardBridge({ timeoutMs: 4000 });
            pinged = true;
          } catch { /* the card never answered — handled below */ }
        }
        if (start.signal.aborted) return;
        const gap = cardBridgeFeatureGap('frame');
        if (gap) {
          if (!pinged && gap.reported === 0) {
            // The card never replied, so we don't actually know its firmware
            // is old — don't send anyone to reflash over a connection hiccup.
            setNotice({ kind: 'err', text: "Couldn't check your card. Make sure the card page is open, then try again." });
          } else {
            // The card really reported a version below what streaming needs.
            setNotice({ kind: 'err', text: gap.message, action: 'flash' });
          }
          return;
        }
      }
      healthNoticeShownRef.current = false;
      // The lights director holds one stream for the whole window. The Play
      // room keeps Playlist loaded beside Live sound; a Playlist preview lets
      // this claim go (see handleLightsStatus) and the owner is told.
      latestFrameRef.current = null;
      streamRef.current = await claimShowLights({
        link: cardLink,
        generation,
        signal: start.signal,
        mayStart: () => activeRef.current && !document.hidden && authorityGateRef.current.canSend(),
        // Nothing to send while the live-control authority says no.
        getFrame: () => (authorityGateRef.current.canSend() ? latestFrameRef.current : null),
        projectId: currentProject?.id || '',
      });
      // The claim is held from here on, delivered or not: the director keeps
      // trying by itself, so the owner needs Stop, not a second Play.
      setLightsClaimed(true);
      setNotice(null);
    } catch (error) {
      if (!start.signal.aborted) setNotice({ kind: 'err', text: error?.message || 'Check who has control before playing on the lights.' });
    } finally {
      startingLightsRef.current = null;
      setLightsBusy(false);
    }
  }, [cardLink, currentProject?.id, lightsBusy, showAuthorityInput, showRenderingContract, stopLights]);

  const needsCard = !lightsClaimed && !showAuthorityInput.connected;
  const listening = source !== 'quiet';
  const demoTrack = useMemo(() => DEMO_TRACKS.find((track) => track.id === demoId) || null, [demoId]);
  const hearing = source === 'mic'
    ? 'the room'
    : (source === 'demo' ? (demoTrack?.name || 'a demo track') : (fileName || 'your song'));

  const soundStatus = songPaused ? `Paused · ${hearing}`
    : listening ? `Hearing ${hearing} · ${engineMode === 'voices' ? `${voiceCards.length} voices` : modeInfo.name.toLowerCase()}`
      : 'Quiet · no audio input';
  const outputStrip = benchStripChoices.find(strip => strip.id === benchStripId);
  const destination = outputStrip?.name || 'Whole piece';


  return (
    <>
    <div className="screen">
      <div className="sh">
        {/* top bar */}
        <div className="transport">
          <div className="show-transport-source">
            <div className="sh-source-name">
              {onLights ? 'Live sound' : <span className="sh-preview-label">Studio preview</span>}
            </div>
            <span className="sh-sound-status" role="status" title={soundStatus}>
              {soundStatus}
            </span>
          </div>
          {(source === 'demo' || (!listening && !lightsClaimed)) && (
            <button
              type="button"
              className="sh-try-demo"
              data-testid="show-try-demo"
              onClick={source === 'demo' ? goQuiet : event => startDemoTrack(DEMO_TRACKS[0].id, event.currentTarget)}
            >
              {source === 'demo' ? 'Stop music' : 'Try built-in music'}
            </button>
          )}
          <div className="tp-spring" />
          {!needsCard && (
            <span className="show-stream-execution">
              {onLights ? 'Streaming from Studio · keep this tab visible' : 'Keep this Studio tab visible during playback'}
            </span>
          )}
        </div>
        <div className="transport sh-output-row">
          <RoomSlot name="primary" active={active}>
            <div className="sh-destination" id="show-destination" data-testid="show-destination">
              <strong title={destination}><span className="sh-output-label">Output</span> {destination}</strong>
              <span role="status" className={onLights ? 'sh-playing' : undefined}>{onLights ? 'Playing on the lights' : showAuthorityInput.connected ? 'Card connected' : 'No card connected'}</span>
            </div>
            <button
              type="button"
              className={'btn' + (lightsClaimed ? ' primary' : '')}
              data-testid="show-output-action"
              onClick={needsCard ? onOpenConnectionCenter : toggleLights}
              aria-describedby="show-destination"
              data-needs-card={needsCard || undefined}
              disabled={lightsBusy}
              aria-pressed={needsCard ? undefined : lightsClaimed}
            >
              {lightsClaimed ? 'Stop playing on the lights' : needsCard ? 'Connect a card' : 'Play on the lights'}
            </button>
            {panesFit && <PanesMenu set={SHOW_PANES}/>}
          </RoomSlot>
        </div>

        {/* body: stage + controls */}
        <div className="sh-body">
          {/*
            `safe center`, not `center`: a centred flex column that overflows
            pushes its FIRST child off the top, behind the sticky transport bar,
            where it cannot be clicked. Adding the on-the-card picker below made
            that happen to the template chips. `safe` falls back to flex-start
            the moment the content is taller than the column, so anything added
            here later stays reachable.
          */}
          <div className="sh-piece" style={{ minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'safe center', gap: 14, padding: 24, background: 'var(--bg-canvas)', overflow: 'auto' }}>
            <div
              role="group"
              aria-label="Show layout template"
              className="sh-preview-layout"
            >
              <span>Preview layout</span>
              <button
                type="button"
                data-testid="show-template-mandala"
                aria-pressed={activeTemplateKind === 'mandala'}
                onClick={() => setRequestedTemplate('mandala')}
                title="Preview and stream the five-ring Mandala map"
                style={chipStyle(activeTemplateKind === 'mandala')}
              >
                Mandala
              </button>
              <button
                type="button"
                data-testid="show-template-connected"
                aria-pressed={activeTemplateKind === 'connected'}
                disabled={!connectedUsable}
                onClick={() => setRequestedTemplate('connected')}
                title={connectedUsable ? 'Preview and stream your piece layout' : 'No visible pixels in the piece layout'}
                style={{ ...chipStyle(activeTemplateKind === 'connected'), opacity: connectedUsable ? 1 : 0.45, cursor: connectedUsable ? 'pointer' : 'not-allowed' }}
              >
                Piece layout
              </button>
            </div>
            {!connectedUsable && (
              <div style={{ maxWidth: 460, fontSize: 11.5, lineHeight: 1.5, color: 'var(--text-faint)', textAlign: 'center' }}>
                Piece layout has no visible pixels, so Show is using the Mandala template.
              </div>
            )}
            <div
              ref={stageRef}
              data-testid="show-stage"
              data-template={activeTemplateKind}
              data-frame-size={activePixels}
              data-output-order={outputOrder}
              data-sample-positions={samplePositions}
              style={{
              position: 'relative',
              width: 'min(100%, 520px)',
              aspectRatio: '1 / 1',
              borderRadius: activeTemplateKind === 'mandala' ? '50%' : 'var(--r-lg)',
              background: 'radial-gradient(circle at 50% 44%, #160f09 0%, #0b0705 78%, #060403 100%)',
              boxShadow: '0 40px 90px rgba(0,0,0,.55), inset 0 0 0 2px rgba(120,90,55,.22), inset 0 0 60px rgba(0,0,0,.7)',
            }}>
              <canvas data-quiet={source === 'quiet'} ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block', borderRadius: activeTemplateKind === 'mandala' ? '50%' : 'var(--r-lg)' }} />
            </div>
            {/* The band meter belongs under the piece, at the width of the
                piece. The board draws it there because it is the answer to
                "is it hearing anything?" — the question you ask while looking
                at the artwork, not while reaching for the Sensitivity slider
                three panels away, where a 6px copy of it was hiding. Same
                three levels off the same analyser; nothing new is measured. */}
            <div className="sh-stage-bands" data-testid="show-stage-bands" aria-hidden="true">
              <i style={{ height: `${Math.round(Math.min(1, levels.bass) * 100)}%` }} />
              <i style={{ height: `${Math.round(Math.min(1, levels.mid) * 100)}%` }} />
              <i style={{ height: `${Math.round(Math.min(1, levels.high) * 100)}%` }} />
              <i style={{ height: `${Math.round(Math.min(1, levels.energy) * 100)}%` }} />
            </div>
            <div className="mono" style={{ fontSize: 'var(--text-micro)', color: 'var(--text-lo)', textAlign: 'center' }}>
              {engineMode === 'voices'
                ? `${soloVoiceId ? `${voiceCards.find((v) => v.id === soloVoiceId)?.name || 'one voice'} in front` : 'Voices'} · ${preset === 'Calm' ? 'calm' : 'listening closely'}`
                : `${modeInfo.name} · ${preset === 'Calm' ? 'calm' : 'listening closely'}`}
            </div>
            {/*
              Which part of the design goes to the card. The screen above always
              shows the whole piece; this only narrows what is SENT to the
              hardware, so a design bigger than the strip on the desk can still be
              seen in real light. Nothing is installed and nothing is scaled.

              It sits below the canvas on purpose: the template chips above are
              pinned right under the sticky transport bar, and a second row up
              there pushed them underneath it on a short window.
            */}
            {(benchStripChoices.length > 1 || outputStrip) && (
              <div
                role="group"
                aria-label="What plays on the card"
                data-testid="show-bench-strip"
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, flexWrap: 'wrap' }}
              >
                <span className="mono" style={{ fontSize: 'var(--text-micro)', color: 'var(--text-faint)' }}>Output</span>
                <button
                  type="button"
                  data-testid="show-bench-whole"
                  aria-pressed={benchStripId === ''}
                  onClick={() => setBenchStripId('')}
                  title="Send the whole piece to the card."
                  style={chipStyle(benchStripId === '')}
                >
                  Whole piece
                </button>
                {benchStripChoices.map(choice => (
                  <button
                    key={choice.id}
                    type="button"
                    data-testid={`show-bench-strip-${choice.id}`}
                    aria-pressed={benchStripId === choice.id}
                    onClick={() => setBenchStripId(choice.id)}
                    title={`Send only ${choice.name} to the card, starting at its first light. The screen still shows the whole piece.`}
                    style={chipStyle(benchStripId === choice.id)}
                  >
                    {choice.name} · {choice.length}
                  </button>
                ))}
                {outputStrip && (
                  <p className="sh-strip-note" data-testid="show-strip-note" role="status">
                    When playing, only {outputStrip.name} goes to the card, starting at LED 1. Preview shows the whole piece.
                  </p>
                )}
              </div>
            )}
            {notice && (
              <div style={{
                maxWidth: 460,
                padding: '10px 14px',
                borderRadius: 'var(--r-md)',
                border: `1px solid ${notice.kind === 'err' ? 'var(--danger)' : 'var(--border)'}`,
                background: 'var(--bg-panel)',
                color: 'var(--text-mid)',
                fontSize: 12.5,
                lineHeight: 1.5,
                display: 'flex',
                alignItems: 'center',
                gap: 10,
              }}>
                {notice.kind === 'pending' && <span className="lw-notice-spinner" aria-hidden="true" />}
                <span style={{ flex: 1 }} role={notice.kind === 'err' ? 'alert' : 'status'} data-testid="show-notice">{notice.text}</span>
                {notice.action === 'flash' && (
                  <button type="button" className="btn primary" onClick={() => go?.('flash')}>Open Flash</button>
                )}
                <button type="button" className="btn" onClick={() => setNotice(null)}>Dismiss</button>
              </div>
            )}
          </div>

          {/* controls */}
          <aside className="sh-insp">
            {panesFit && <PaneBar name="Controls"/>}
            <div className="sh-insp-body">
              <section className="sh-mod" data-testid="show-section-sound">
              <div className="sec-h"><span className="t">Sound</span><span className="m">{songPaused ? 'Paused' : listening ? 'Listening' : 'Quiet'}</span><span className="line" /></div>
              <div className="sh-source-options" role="group" aria-label="Sound source">
                <Chip buttonRef={micButtonRef} on={source === 'mic'} onClick={startMic} title="Listen through your device's microphone">Microphone</Chip>
                <Chip buttonRef={fileButtonRef} on={source === 'file'} onClick={pickFile} title="Play a song from a file">Song file</Chip>
                <button type="button" ref={demoButtonRef} data-testid="show-source-demo" aria-expanded={showTracks}
                  style={chipStyle(source === 'demo')} onClick={() => setShowTracks(open => !open)}>
                  Built-in<svg aria-hidden="true" viewBox="0 0 12 12" width="12" height="12">
                    <path d={showTracks ? 'M2 8l4-4 4 4' : 'M2 4l4 4 4-4'} fill="none" stroke="currentColor" strokeWidth="1.5" />
                  </svg>
                </button>
                <Chip on={source === 'quiet'} onClick={goQuiet} title="Stop listening: the piece settles to a dim glow">Quiet</Chip>
              </div>
              {audioIssue && (
                <AudioRecovery
                  issue={audioIssue}
                  onRetry={() => {
                    if (audioIssue.type === 'demo') {
                      demoButtonRef.current?.focus({ preventScroll: true });
                      startDemoTrack(audioIssue.id, audioIssue.trigger);
                    } else if (audioIssue.type === 'mic') {
                      micButtonRef.current?.focus();
                      startMic();
                    } else {
                      fileButtonRef.current?.focus();
                      pickFile();
                    }
                  }}
                  onDismiss={() => {
                    const fallback = { mic: micButtonRef, file: fileButtonRef, demo: demoButtonRef }[audioIssue.type];
                    const trigger = audioIssue.trigger;
                    (trigger?.getClientRects().length ? trigger : fallback.current)?.focus();
                    setAudioIssue(null);
                  }}
                />
              )}
              {showTracks && (
                <div className="sh-track-options" data-testid="show-demo-tracks" role="group" aria-label="Built-in music">
                  {DEMO_TRACKS.map(track => {
                    const on = source === 'demo' && demoId === track.id;
                    return (
                      <button
                        key={track.id}
                        type="button"
                        data-testid={`show-demo-${track.id}`}
                        aria-pressed={on}
                        onClick={event => startDemoTrack(track.id, event.currentTarget)}
                        style={chipStyle(on)}
                      >
                        {track.name}
                      </button>
                    );
                  })}
                  {demoTrack && <p>{demoTrack.description}</p>}
                </div>
              )}
              {source === 'file' && fileName && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
                  <button type="button" className="btn" data-testid="show-pause" onClick={toggleSongPause}>
                    {songPaused ? 'Resume song' : 'Pause song'}
                  </button>
                  <span className="mono" data-testid="show-transport-state" style={{ fontSize: 'var(--text-micro)', color: 'var(--text-faint)' }}>
                    {songPaused ? 'Paused' : 'Playing'}
                  </span>
                  <span className="mono" style={{ minWidth: 0, fontSize: 'var(--text-micro)', color: 'var(--text-faint)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{fileName}</span>
                </div>
              )}
              <div className="sh-input-level" role="group" aria-label="Input level">
                <div className="sh-input-meters">
                  <BandMeter label="Deep" value={levels.bass} />
                  <BandMeter label="Middle" value={levels.mid} />
                  <BandMeter label="Sparkle" value={levels.high} />
                </div>
                <Slider k="Sensitivity" v={`${sensitivity.toFixed(1)}×`} value={sensitivity} min={0.3} max={3} step={0.05} onChange={changeSensitivity} />
              </div>
              <details className="sh-sound-help">
                <summary>How sound works</summary>
                <p>Choose Built-in to try a track without a mic. Raise Sensitivity if the meters barely move.</p>
                <p>Quiet stops the audio. To end live output, choose Stop playing on the lights.</p>
              </details>
              </section>

              {/*
                The A/B. Both sides read the same live audio and feed the same
                canvas and the same card stream, so the owner can stand in
                front of the piece with one song playing and flip between the
                nine whole-piece modes and his own named motifs reacting one by
                one. Switching costs one engine call and nothing else.
              */}
              <section className="sh-mod sh-engine" aria-label="Playback style">
              <div className="sh-engine-switch" role="group" aria-label="What plays" data-testid="show-section-what-plays">
                <button
                  type="button"
                  data-testid="show-engine-modes"
                  aria-pressed={engineMode === 'modes'}
                  onClick={() => chooseEngineMode('modes')}
                  title="The nine hand-tuned effects, painted across the whole piece"
                  style={chipStyle(engineMode === 'modes')}
                >
                  Modes
                </button>
                <button
                  type="button"
                  data-testid="show-engine-voices"
                  aria-pressed={engineMode === 'voices'}
                  onClick={() => chooseEngineMode('voices')}
                  title="Each named part of your piece listening to its own part of the music"
                  style={chipStyle(engineMode === 'voices')}
                >
                  Voices
                </button>
              </div>

              {engineMode === 'voices' ? (
                <div data-testid="show-section-voices">
                <p className="show-voices-storage">Voices are saved in this browser, separately from project and library backups. Import with the same project and preview open.</p>
                {compositionFileStatus && <p className="show-voices-storage" role="status">{compositionFileStatus}</p>}
                <div className="show-voices-file-actions">
                  {pendingVoicesFile ? (
                    <>
                      <button type="button" className="btn primary" onClick={replaceVoices}>Replace Voices</button>
                      <button type="button" className="btn" onClick={() => {
                        setPendingVoicesFile(null);
                        setCompositionFileStatus('');
                      }}>Cancel</button>
                    </>
                  ) : (
                    <>
                      <button type="button" className="btn" onClick={exportVoices} disabled={!composition || !projectId}>Export Voices</button>
                      <button type="button" className="btn" onClick={() => compositionFileInput.current?.click()} disabled={!projectId || compositionImporting}>Import Voices</button>
                    </>
                  )}
                  <input ref={compositionFileInput} type="file" accept=".json" hidden onChange={importVoices} data-testid="show-voices-file" />
                </div>
                <ShowVoices
                  voices={voiceCards}
                  ground={composition?.ground || null}
                  levels={levels}
                  soloVoiceId={soloVoiceId}
                  expandedId={expandedVoiceId}
                  onExpand={setExpandedVoiceId}
                  onSolo={setSoloVoiceId}
                  onCommit={commitVoice}
                  onAudition={setAudition}
                  onGround={changeGround}
                  onRebuild={rebuildComposition}
                />
                </div>
              ) : (
              <div data-testid="show-section-mode">
              <div className="mono" style={{ fontSize: 'var(--text-micro)', color: 'var(--text-faint)', margin: '2px 0 6px' }}>Slow &amp; meditative</div>
              <ChipRow>
                {SLOW_MODES.map((m) => (
                  <Chip key={m.key} on={modeKey === m.key} onClick={() => chooseMode(m.key)} title={m.desc}>{m.name}</Chip>
                ))}
              </ChipRow>
              <div className="mono" style={{ fontSize: 'var(--text-micro)', color: 'var(--text-faint)', margin: '10px 0 6px' }}>Livelier</div>
              <ChipRow>
                {LIVELY_MODES.map((m) => (
                  <Chip key={m.key} on={modeKey === m.key} onClick={() => chooseMode(m.key)} title={m.desc}>{m.name}</Chip>
                ))}
              </ChipRow>
              <div style={{ fontSize: 12, lineHeight: 1.55, color: 'var(--text-lo)', marginTop: 9, minHeight: '3.1em' }}>{modeInfo.desc}</div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 10 }}>
                <button
                  type="button"
                  data-testid="show-tune-toggle"
                  onClick={() => setTuneOpen((v) => !v)}
                  style={{ ...chipStyle(tuneOpen), fontSize: 11 }}
                  title="Adjust how this mode responds to the sound, and save it as the default"
                >
                  {tuneOpen ? 'Hide tuning' : `Tune ${modeInfo.name}`}{isTunedAway(knobs) ? ' ·' : ''}
                </button>
                {tuneOpen && (
                  <button type="button" className="btn" style={{ fontSize: 11 }} onClick={resetKnobs} title="Return this mode to its shipped defaults">
                    Reset
                  </button>
                )}
              </div>
              {tuneOpen && (
                <div data-testid="show-tune-panel" style={{ marginTop: 8 }}>
                  {KNOB_META.map(({ key, label, hint }) => (
                    <Slider
                      key={key}
                      k={label}
                      v={key === 'freq'
                        ? (knobs[key] < -0.05 ? 'Deep' : knobs[key] > 0.05 ? 'Bright' : 'Even')
                        : `${knobs[key].toFixed(2)}×`}
                      value={knobs[key]}
                      min={KNOB_RANGES[key].min}
                      max={KNOB_RANGES[key].max}
                      step={KNOB_RANGES[key].step}
                      onChange={(val) => changeKnob(key, val)}
                    />
                  ))}
                  <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                    <button type="button" className="btn primary" style={{ fontSize: 11 }} data-testid="show-tune-save" onClick={saveDefaults}>
                      Save as default
                    </button>
                    <button type="button" className="btn" style={{ fontSize: 11 }} onClick={exportDefaults} title="Download your settings as a file to keep or bake into a build">
                      Export file
                    </button>
                  </div>
                  <div className="mono" style={{ fontSize: 'var(--text-micro)', lineHeight: 1.5, color: 'var(--text-faint)', marginTop: 8, minHeight: '1.4em' }}>
                    {tuneStatus || KNOB_META.find(({ key }) => Math.abs(knobs[key] - KNOB_DEFAULTS[key]) > 1e-6)?.hint || 'Move a slider to hear the piece change, then Save as default.'}
                  </div>
                </div>
              )}
              </div>
              )}
              </section>

              <section className="sh-mod" data-testid="show-section-feel">
              <div className="sec-h"><span className="t">Feel</span><span className="line" /></div>
              <ChipRow>
                <Chip on={preset === 'Calm'} onClick={() => choosePreset('Calm')} title="The piece's true self, gentle, warm">Calm</Chip>
                <Chip on={preset === 'Active'} onClick={() => choosePreset('Active')} title="Listens more closely, deeper swells, never faster">Active</Chip>
              </ChipRow>
              <Slider k="Brightness" v={master.toFixed(2)} value={master} min={0.2} max={0.85} step={0.01} onChange={changeMaster} />
              <div style={{ fontSize: 11, lineHeight: 1.5, color: 'var(--text-faint)', marginTop: 8 }}>
                Warm, never harsh. Nothing spins fast or snaps. Mostly dark is allowed, which makes the gold precious.
              </div>
              </section>
            </div>
          </aside>
          {panesFit && <PaneDock set={SHOW_PANES}/>}
        </div>
      </div>

      {/* hidden audio plumbing */}
      <input ref={fileInputRef} data-testid="show-song-input" type="file" accept="audio/*" style={{ display: 'none' }} onChange={onFile} />
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      <audio ref={playerRef} style={{ display: 'none' }} />
    </div>
    </>
  );
}

export { ShowScreen };
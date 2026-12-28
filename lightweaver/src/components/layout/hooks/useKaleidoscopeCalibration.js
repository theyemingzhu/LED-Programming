import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { deriveReflectionPointIndices } from '../../../lib/kaleidoscope.js';
import { buildKaleidoscopeCalibrationFrame } from '../../../lib/kaleidoscopeCalibration.js';
import { getLightsDirector } from '../../../lib/lightsDirector.js';
import { beginControllerTest, canControlCard } from '../../../lib/cardController.js';
import { getCardLinkState } from '../../../lib/cardLink.js';
import { lightsStateOf, RECONNECTING_LINE } from '../../../lib/lightsStateLine.js';

let hookCount = 0;
const subscribeToLights = listener => getLightsDirector().subscribe(listener);

// Kaleidoscope calibration holds a `test` claim on the lights director while a
// strip's reflection points are being picked. The director owns the stream, the
// reconnects and the hand-back; this hook only says what to show.
export function useKaleidoscopeCalibration({
  editor,
  strips,
  compiledWiring,
  connected,
  host,
  cardId = '',
  projectId = '',
  selectedStripId,
  layoutMode,
} = {}) {
  const id = useRef(null);
  if (id.current === null) id.current = `kaleidoscope-calibration-${hookCount += 1}`;
  const strip = strips.find(item => item.id === editor?.stripId);
  const active = Boolean(
    strip?.kaleidoscope
    && strip.id === selectedStripId
    && layoutMode === 'draw'
    && (editor?.mode === 'pick' || editor?.mode === 'fine'),
  );
  const hasPixels = Boolean(compiledWiring?.pixels?.length);
  const running = active && Boolean(connected) && Boolean(host) && hasPixels;
  const pointIndices = useMemo(
    () => strip?.kaleidoscope ? deriveReflectionPointIndices(strip.kaleidoscope, strip.pixelCount) : [],
    [strip?.kaleidoscope, strip?.pixelCount],
  );
  const physicalGeometryKey = useMemo(() => JSON.stringify(
    (compiledWiring?.pixels || []).map(pixel => [
      pixel?.outputId ?? null, pixel?.stripId ?? null, pixel?.sourceLed ?? null, Boolean(pixel?.inactive),
    ]),
  ), [compiledWiring]);

  // Read fresh every tick by the director.
  const latest = useRef(null);
  latest.current = { compiledWiring, stripId: strip?.id, pointIndices, selectedPointIndex: editor?.selectedPointIndex, running, physicalGeometryKey };

  useEffect(() => {
    if (running || !active || !host || !canControlCard(getCardLinkState())) return;
    void getLightsDirector().prewarm({ host });
  }, [running, active, host]);

  useEffect(() => {
    if (!running) return undefined;
    const link = getCardLinkState();
    if (link.card?.id !== cardId || link.host !== host || link.readiness?.projectId !== projectId) return undefined;
    const started = { stripId: latest.current.stripId, geometry: latest.current.physicalGeometryKey };
    let ended = false;
    let hold;
    let claim;
    void beginControllerTest(link, 'Calibration').then(test => {
      if (!test.ok) return;
      if (ended || !test.current()) { test.end(); return; }
      hold = test;
      claim = getLightsDirector().claim({
        id: id.current,
        level: 'test',
        screen: 'layout',
        getFrame: seconds => buildKaleidoscopeCalibrationFrame({
          ...latest.current,
          pulse: (Math.sin(seconds * 1000 / 260) + 1) / 2,
        }),
        // The strip or its place in the wiring changed under this claim: drop it.
        validate: () => test.current() && latest.current.running
          && latest.current.stripId === started.stripId
          && latest.current.physicalGeometryKey === started.geometry,
        host,
        cardId,
        projectId,
      });
    });
    return () => {
      ended = true;
      claim?.release();
      hold?.end();
    };
  }, [running, host, cardId, projectId, strip?.id, physicalGeometryKey]);
  useEffect(() => () => getLightsDirector().forget(id.current), []);

  const status = useSyncExternalStore(
    subscribeToLights,
    () => {
      const next = getLightsDirector().statusFor(id.current);
      return running && next?.released ? null : next;
    },
    () => null,
  );
  const physicalDelivered = Boolean(running && status?.state === 'live' && status.delivered === true);
  const line = running ? lightsStateOf({ wanted: true, live: status }) : null;
  const reconnecting = line?.tone === 'reconnecting';
  const error = !active ? null
    : !running ? new Error('Physical preview unavailable')
      : status?.state === 'error' ? status.error : null;
  return {
    active,
    canvasUpdated: Boolean(strip?.kaleidoscope),
    physicalDelivered,
    reconnecting,
    error,
    message: !active ? '' : reconnecting ? RECONNECTING_LINE : physicalDelivered ? 'Preview live' : 'Preview off',
  };
}

// The red calibration frame. Delivery to the card goes through the lights
// director (see useKaleidoscopeCalibration), not a session of its own.

function redHex(level) {
  return `${Math.max(0, Math.min(255, Math.round(level))).toString(16).padStart(2, '0')}0000`;
}

export function buildKaleidoscopeCalibrationFrame({
  compiledWiring,
  stripId,
  pointIndices = [],
  selectedPointIndex = null,
  pulse = 0,
} = {}) {
  const points = new Set(pointIndices);
  const selectedLed = Number.isInteger(selectedPointIndex) ? pointIndices[selectedPointIndex] : null;
  const selectedLevel = 128 + 127 * Math.max(0, Math.min(1, Number(pulse) || 0));
  return (compiledWiring?.pixels || []).map(pixel => {
    if (pixel?.inactive || pixel?.stripId !== stripId || !points.has(pixel.sourceLed)) return '000000';
    return pixel.sourceLed === selectedLed ? redHex(selectedLevel) : '800000';
  });
}

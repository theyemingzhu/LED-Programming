// Keep the probe priority within each connector. Only the display changes,
// never the independent sweep order or the list of allowed GPIOs.
export function pinGroups(eligiblePins, profile) {
  const groups = new Map();
  for (const gpio of eligiblePins) {
    const connector = profile?.groups.find(group => group.pins.some(pin => pin.gpio === gpio));
    const label = profile ? connector?.name || 'Other pins' : '';
    if (!groups.has(label)) groups.set(label, { label, pins: [] });
    groups.get(label).pins.push(gpio);
  }
  return [...groups.values()];
}

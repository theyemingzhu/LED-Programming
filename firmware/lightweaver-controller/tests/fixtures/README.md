sound-reaction-golden.json is Studio's lightweaver/src/lib/soundReaction.golden.json
(its `effects`) converted to the shape tests/sound-reaction.mjs reads: each effect
becomes {name: "<id> case <n>", bytes: bytes[id], levels: state.quick,
slowLevels: state.slow, presence: state.presence, expect: {bright: brightScale,
hue: hueShift, sat: satScale}}. Regenerate with a few lines of script over those keys.

// A card can already answer at its new address while the original Wi-Fi
// setup is still waiting for confirmation. Discovery must never confirm it.
export function wifiJoinPending(wifi) {
  return wifi?.transitionPending === true || wifi?.transition === 'handoff-ready' || wifi?.transition === 'handoff-abandoned';
}

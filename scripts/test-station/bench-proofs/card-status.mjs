// Proof: the card answers and says something sensible about itself.
export default {
  id: 'card-status',
  title: 'Card status is sane (firmware, build, project head)',
  needs: ['card'],
  async run(ctx) {
    const s = await ctx.http.get('/api/status');
    const problems = [];
    if (!/^lw-[0-9a-f]{12}$/.test(String(s.cardId || ''))) problems.push('cardId missing or malformed');
    if (!s.firmwareVersion) problems.push('no firmwareVersion');
    if (!Number.isInteger(s.buildNumber)) problems.push('no buildNumber');
    if (s.runtimePhase !== undefined && s.runtimePhase !== 'ready') problems.push(`runtimePhase is ${JSON.stringify(s.runtimePhase)}, not ready`);
    if (s.configValid === false) problems.push('configValid is false');
    if (s.outputReady === false) problems.push('outputReady is false');
    const build = s.buildId === 'dev' || s.buildNumber === 0 ? 'dev build' : `build ${s.buildNumber}`;
    const head = s.projectHead ? String(s.projectHead).slice(0, 12) : 'none';
    const detail = `${s.cardId}, firmware ${s.firmwareVersion} (${build}), project ${s.projectId || 'none'} head ${head}, ${s.led?.pixels ?? '?'} LEDs`;
    return { pass: problems.length === 0, detail: problems.length ? `${problems.join('; ')}. ${detail}` : detail };
  },
};

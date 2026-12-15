// Proof: after POST /api/reboot the card comes back with the same project and look.
export const RESTART_LIMIT_MS = 45000;

async function identity(http) {
  const s = await http.get('/api/status');
  let look = null;
  try { look = (await http.get('/api/patterns')).currentId ?? null; } catch { /* look unreadable */ }
  return {
    bootId: s.bootId, ready: s.runtimePhase === undefined || s.runtimePhase === 'ready',
    project: [s.projectId ?? '', s.projectRevision ?? '', s.projectFingerprint ?? '', s.projectHead ?? ''].join('|'),
    projectId: s.projectId, look,
  };
}

export default {
  id: 'restart-recovery',
  title: 'Restart: card returns with the same project and look',
  needs: ['card'],
  async run(ctx) {
    const before = await identity(ctx.http);
    await ctx.http.post('/api/reboot', {});
    const begin = ctx.now();
    let after = null;
    await ctx.sleep(1500);
    while (ctx.now() - begin < RESTART_LIMIT_MS && !ctx.aborted) {
      try {
        const now = await identity(ctx.http);
        if (now.bootId && now.bootId !== before.bootId && now.ready) { after = now; break; }
      } catch { /* still restarting */ }
      await ctx.sleep(1000);
    }
    if (!after) return { pass: false, detail: `no new boot reported ready within ${RESTART_LIMIT_MS / 1000} s` };
    const took = ctx.now() - begin;
    const problems = [];
    if (after.project !== before.project) problems.push('project id, revision, fingerprint or head changed');
    if (after.look !== before.look) problems.push(`look changed (${before.look} -> ${after.look})`);
    return {
      pass: problems.length === 0,
      detail: problems.length ? `${problems.join('; ')} after ${took} ms` : `back in ${took} ms, project ${after.projectId || 'none'} and look ${after.look ?? 'unreadable'} unchanged`,
    };
  },
};

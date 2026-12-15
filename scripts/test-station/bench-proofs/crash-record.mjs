// Proof: the crash record is readable and the bench run itself did not crash the card.
export default {
  id: 'crash-record',
  title: 'Crash record readable; no new crash during this run',
  needs: ['card'],
  async run(ctx) {
    const s = await ctx.http.get('/api/status');
    const c = s.crash;
    if (!c || typeof c !== 'object') return { skip: 'this firmware has no crash recorder (status has no crash summary)' };
    const count = Number(c.count ?? c.total ?? 0);
    let kept = '';
    try {
      const log = await ctx.http.get('/api/crash-log');
      if (log.ok === false) throw new Error('crash log refused');
      kept = `, ${Array.isArray(log.records) ? log.records.length : 0} kept in full`;
    } catch (e) { kept = `, full log unreadable (${e.message})`; }
    const last = count > 0 ? `last reason ${c.lastReasonName || c.lastReason}, uptime ${Math.round((c.lastUptimeMs || 0) / 1000)} s then` : 'no crash recorded';
    const grew = count > ctx.crashBefore;
    return {
      pass: !grew,
      detail: `${count} on record (${last})${kept}; boots ${c.bootCount ?? '?'}, current uptime ${Math.round((s.uptimeMs || 0) / 1000)} s${grew ? `. The count rose from ${ctx.crashBefore} during this run` : ''}`,
    };
  },
};

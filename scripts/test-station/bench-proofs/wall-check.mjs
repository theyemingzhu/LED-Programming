// Proof: the card's frame (GET /api/frame) agrees with its zones (GET /api/zones)
// the way Studio's "Check the wall" reads them. The expected layout here is the
// card's own zones, so this proves readback is coherent (every mirror copies
// pixel for pixel, flip included); it cannot prove Studio's project matches.
import { runWallCheck } from '../../../lightweaver/src/lib/wallCheck.js';

export default {
  id: 'wall-check',
  title: 'Wall check: frame readback agrees with zones',
  needs: ['card'],
  async run(ctx) {
    const status = await ctx.http.get('/api/status');
    if (!(Number(status.capabilities?.frameReadback) >= 1)) return { skip: 'this firmware has no frame readback (capability frameReadback)' };
    const zonesBody = await ctx.http.get('/api/zones');
    const result = await runWallCheck({
      expectedConfig: { led: { pixels: Number(status.led?.pixels) }, zones: zonesBody.zones || [] },
      readStatus: () => ctx.http.get('/api/status'),
      readZones: () => ctx.http.get('/api/zones'),
      readFrame: (start, count) => ctx.http.getBytes(`/api/frame?start=${start}&count=${count}`),
    });
    return { pass: result.ok, detail: result.sentence };
  },
};

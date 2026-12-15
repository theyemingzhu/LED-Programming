// Proof: live frame stream turns on, shows as streaming, and releases fast.
// Uses the same owner-permission + lease + frame + stop calls Studio makes
// (lightweaver/src/lib/cardFrameStream.js). Pixels are dim (0a0a0a) and only
// the first few LEDs; the card's own brightness limit still applies on top.
import { parseCardFrame } from '../../../lightweaver/src/lib/wallCheck.js';

export const STREAM_SECONDS = 3;
export const RELEASE_LIMIT_MS = 1500;
const PIXEL = '0a0a0a';
const FRAME_GAP_MS = 100;

export async function isStreaming(http) {
  const s = await http.get('/api/status');
  if (typeof s.streaming === 'boolean') return s.streaming;
  const bytes = await http.getBytes('/api/frame?start=0&count=1');
  return parseCardFrame(bytes).streaming;
}

export default {
  id: 'stream-timing',
  title: 'Live frame stream on for 3 s, released within 1.5 s',
  needs: ['card'],
  async run(ctx) {
    const { http } = ctx;
    const st = await http.get('/api/status');
    const total = Number(st.led?.pixels ?? st.pixels ?? 0);
    if (!total) return { pass: false, detail: 'the card did not say how many LEDs it has' };
    const bind = {
      cardId: st.cardId, bootId: st.bootId, ownerSessionId: `bench-${ctx.now().toString(36)}`,
      operationGeneration: 1, host: http.host,
    };
    const owner = await http.post('/api/owner/capability', { ...bind, expectedProjectHead: st.projectHead || '' });
    if (!owner?.capability) return { pass: false, detail: 'the card did not issue owner permission' };
    const auth = { ...bind, capability: owner.capability, expectedHead: st.projectHead || '' };

    let lease = null;
    let stopped = false;
    const stop = async () => {
      if (stopped || !lease) return;
      stopped = true;
      await http.post('/api/stream/stop', { ...auth, leaseId: lease.leaseId });
    };
    ctx.onCleanup(stop); // Ctrl-C or a throw still releases the lights

    const grant = await http.post('/api/stream/lease', auth);
    if (!grant?.leaseId) return { pass: false, detail: 'the card did not grant a stream lease' };
    lease = { leaseId: grant.leaseId };
    let sequence = Number.isSafeInteger(grant.nextSequence) ? grant.nextSequence : 1;
    const pixels = Array.from({ length: Math.min(total, 24) }, () => PIXEL);

    const sendFrame = async () => {
      const r = await http.post('/api/stream/frame', { ...auth, leaseId: lease.leaseId, sequence, start: 0, pixels });
      sequence = Number.isSafeInteger(r?.nextSequence) && r.nextSequence > sequence ? r.nextSequence : sequence + 1;
    };

    const begin = ctx.now();
    await sendFrame();
    let onMs = null;
    let frames = 1;
    while (ctx.now() - begin < STREAM_SECONDS * 1000 && !ctx.aborted) {
      if (onMs === null && await isStreaming(http)) onMs = ctx.now() - begin;
      await sendFrame();
      frames += 1;
      await ctx.sleep(FRAME_GAP_MS);
    }
    if (onMs === null && await isStreaming(http)) onMs = ctx.now() - begin;

    const releaseAt = ctx.now();
    await stop();
    let offMs = null;
    while (ctx.now() - releaseAt <= RELEASE_LIMIT_MS + 500) {
      if (!(await isStreaming(http))) { offMs = ctx.now() - releaseAt; break; }
      await ctx.sleep(50);
    }
    const detail = `streaming seen after ${onMs === null ? 'never' : `${onMs} ms`}, ${frames} frames over ${STREAM_SECONDS} s, released in ${offMs === null ? 'more than 2 s (still streaming)' : `${offMs} ms`}`;
    return { pass: onMs !== null && offMs !== null && offMs <= RELEASE_LIMIT_MS, detail };
  },
};

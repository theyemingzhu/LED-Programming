// An independent wire-level witness for the optional controllerLease capability.
// Share ONE instance per practice board across browser contexts. It applies the
// target binding after any simulated latency, immediately before the mutation.
import type { CardSimulator } from './cardSimulator';

type Board = CardSimulator['state'];
type Outcome = { body: unknown; status: number };
type Visit = { path: string; action: string; label: string; generation: number; status: number; reason: string };

export class ControllerGuard {
  private boot = '';
  private secret = '';
  private number = 0;
  private label = '';
  private screen = '';
  private source = '';
  private reserved = false;
  private expiry = 0;
  private onRetire = () => {};
  critical = false;
  visits: Visit[] = [];
  // A pagehide after a power cycle can only release the old boot. Keep
  // independent evidence of exactly which 409s were this intended refusal.
  retiredReleases: { cardId: string; oldBoot: string; newBoot: string; visit: Visit }[] = [];

  // Like the on-card job check, a staged config and a rebooted wiring
  // trial have different continuations. The simulated endpoint still
  // validates the specific activation ID before applying the request.
  private job(board: Board) {
    return this.critical || !!board.wiringTransactionOpen || !!board.wiringTestActive;
  }

  private retire() {
    this.number = ((this.number + 1) >>> 0) || 1;
    this.label = this.screen = this.source = this.secret = '';
    this.reserved = false;
    this.expiry = 0;
    this.onRetire();
  }

  status(board: Board) {
    if (board.bootId !== this.boot) {
      this.retire();
      this.number = 0;
      this.boot = board.bootId;
      this.critical = false;
    }
    if (this.secret && !this.job(board) && this.expiry <= Date.now()) this.retire();
    return {
      active: !!this.secret, generation: this.number, label: this.label, screen: this.screen, source: this.source,
      busy: this.job(board) || this.reserved, expiresInMs: Math.max(0, this.expiry - Date.now()),
    };
  }

  handle(board: Board, path: string, body: unknown, headers: Record<string, string>,
         process: () => Outcome, retireStream: () => void): Outcome {
    this.onRetire = retireStream;
    this.status(board);
    const mutation = path !== '/api/controller';
    const data = (body || {}) as Record<string, unknown>;
    const action = mutation ? '' : String(data.action || '');
    const reply = (reason = '') => ({
      status: reason === 'controller-invalid' ? 400 : reason ? 409 : 200,
      body: { ok: !reason, ...(reason && { reason, error: reason }), cardId: board.cardId,
        bootId: board.bootId, controller: this.status(board) },
    });
    const record = (answer: Outcome) => {
      this.visits.push({ action, path, label: this.label, generation: this.number,
        status: answer.status, reason: (answer.body as { reason?: string })?.reason || '' });
      return answer;
    };
    const refused = (why: string) => record(reply(why));
    if (mutation) {
      const held = headers['x-lightweaver-controller'];
      const generation = headers['x-lightweaver-controller-generation'];
      const accelerated = (path === '/api/stream/lease' && 'rgbBase64' in data)
        || (path === '/api/stream/frame' && 'solidRgb' in data)
        || (path === '/api/control' && 'patternId' in data && 'clockMs' in data)
        || (path === '/api/config' && headers['x-lightweaver-live-look'] != null);
      if (accelerated && (held == null || generation == null || this.job(board))) return refused('controller-held');
      if (held != null || generation != null) {
        if (headers['x-lightweaver-card-id'] !== board.cardId || headers['x-lightweaver-boot-id'] !== board.bootId)
          return refused('binding-changed');
        if (!this.secret || generation !== String(this.number)) return refused('controller-changed');
        if (held !== this.secret) return refused('controller-held');
      } else if (this.secret) return refused('controller-held');
      if (this.critical
        || (board.wiringTransactionOpen && !['/api/wiring/activate', '/api/wiring/rollback'].includes(path))
        || (board.wiringTestActive && !['/api/wiring/confirm', '/api/wiring/rollback'].includes(path))) {
        return refused('controller-busy');
      }
      return record(process());
    }

    if (data.cardId !== board.cardId || data.bootId !== board.bootId
        || data.expectedProjectHead !== (board.projectStore?.head || (board.independentLayoutHead ? '' : board.projectFingerprint) || '')) {
      const result = refused('binding-changed');
      if (action === 'release' && data.cardId === board.cardId && data.bootId && data.bootId !== board.bootId) {
        this.retiredReleases.push({ cardId: board.cardId, oldBoot: String(data.bootId), newBoot: board.bootId, visit: this.visits.at(-1)! });
      }
      return result;
    }
    const id = String(data.controllerId || '');
    const label = String(data.label || '');
    const screen = String(data.screen || '');
    if (!/^[a-zA-Z0-9_-]{16,64}$/.test(id)
        || [label, screen].some(text => Buffer.byteLength(text) > 48 || text.includes(id))
        || ('source' in data && (typeof data.source !== 'string' || Buffer.byteLength(data.source) > 96
          || /[\x00-\x1f\x7f]/.test(data.source) || data.source.includes(id)))
        || (data.busy != null && typeof data.busy !== 'boolean'))
      return refused('controller-invalid');
    if (data.expectedGeneration !== this.number) return refused('controller-changed');
    if (action === 'renew' || action === 'release') {
      if (!this.secret) return refused('controller-changed');
      if (this.secret !== id) return refused('controller-held');
      if (action === 'release') {
        if (this.job(board) || this.reserved) return refused('controller-busy');
        this.retire();
        return record(reply());
      }
    } else {
      if (action !== 'claim' && action !== 'take') return refused('controller-invalid');
      if (this.job(board) || this.reserved) return refused('controller-busy');
      if (action === 'claim' && this.secret) return refused('controller-held');
      if (action === 'take' && (!this.secret || id === this.secret)) return refused('controller-changed');
      this.retire();
      this.secret = id;
    }
    this.label = label || this.label || 'Studio';
    this.screen = screen || this.screen;
    if (typeof data.source === 'string') this.source = data.source;
    if (typeof data.busy === 'boolean') this.reserved = data.busy;
    this.expiry = Date.now() + 15_000;
    return record(reply());
  }
}

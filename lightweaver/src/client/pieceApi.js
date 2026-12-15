// What the phone player asks the website, and nothing else. Three requests, each
// sent only because a person pressed a button, each carrying the private link in
// an Authorization header (never in the address). No cookie, no account.
// Contract: docs/artwork-refresh.md, "The private link".

export const PIECE_SITE = 'https://led.mandalacodes.com';

export const PIECE_SENTENCES = Object.freeze({
  noLink: 'This private link no longer works. Ask the maker for a new one.',
  nothingSent: 'Nothing has been sent to this piece yet.',
  offline: 'The website could not be reached. Check your connection and try again.',
  unavailable: 'Versions are unavailable right now. Try again later.',
});

export class PieceApiError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.name = 'PieceApiError';
    this.code = code;
    this.status = status;
  }
}

function toError(status, payload) {
  if (status === 404) return new PieceApiError('no-link', PIECE_SENTENCES.noLink, status);
  if (status === 409 && payload?.error?.code === 'nothing_published') return new PieceApiError('nothing-sent', PIECE_SENTENCES.nothingSent, status);
  return new PieceApiError('unavailable', PIECE_SENTENCES.unavailable, status);
}

export function createPieceApi({ token, fetchImpl = (...args) => globalThis.fetch(...args), site = PIECE_SITE, timeoutMs = 20000 } = {}) {
  if (!token) throw new PieceApiError('no-link', PIECE_SENTENCES.noLink);
  async function call(path, { method = 'GET', body } = {}) {
    let response;
    try {
      response = await fetchImpl(new URL(path, site).href, {
        method,
        cache: 'no-store',
        credentials: 'omit',
        headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new PieceApiError('offline', PIECE_SENTENCES.offline);
    }
    const payload = await response.json().catch(() => null);
    if (!response.ok) throw toError(response.status, payload);
    return payload;
  }
  return {
    // { name, publishedRevision, publishedAt, installedRevision }
    async version() {
      const { artwork } = await call('/api/piece/version') || {};
      if (!artwork || !Number.isSafeInteger(artwork.publishedRevision) || artwork.publishedRevision < 1) throw new PieceApiError('unavailable', PIECE_SENTENCES.unavailable);
      return artwork;
    },
    // { artwork, project } exactly as the sent version.
    async project() {
      const answer = await call('/api/piece/project');
      if (!answer?.project || typeof answer.project !== 'object' || !Number.isSafeInteger(answer.artwork?.publishedRevision)) throw new PieceApiError('unavailable', PIECE_SENTENCES.unavailable);
      return answer;
    },
    // revision, and optionally firmwareVersion and buildNumber.
    async report(report) {
      await call('/api/piece/report', { method: 'POST', body: report });
    },
  };
}

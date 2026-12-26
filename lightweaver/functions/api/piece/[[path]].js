// The phone player's way to the website. Public on purpose: the owner of a
// piece has no account. The only credential is the private link's token, sent
// in an Authorization: Bearer header (never in a URL), and checked by its hash.
// One token opens one artwork and nothing else. Unknown, malformed and turned-off
// tokens all get the same 404 and the same sentence.
//
//   GET  /api/piece/version   the name, the sent version and what was last heard
//   GET  /api/piece/project   the sent version's project
//   POST /api/piece/report    what the piece now holds
//
// Contract: docs/artwork-refresh.md, "The private link".
//
// And a piece's own way to ask once a day, with the token its card was given.
// It is not the private link: neither token opens the other's routes.
//
//   POST /api/piece/check                      what the card holds; the answer says what is next
//   GET  /api/piece/offer/<id>/config          what it was offered at its last ask
//   GET  /api/piece/offer/<id>/file/<sha256>
//
// Contract: docs/card-daily-check.md, section 3.
import { createD1R2LibraryStore } from '../library/_shared/store.js';
import { bearerLinkToken, hashLinkToken } from '../library/_shared/artworkLinks.js';
import { CHECK_BODY_MAX, readCheckBody } from '../library/_shared/dailyCheck.js';
import { publishedRelease } from '../library/_shared/dailyCheckService.js';
import { validatePieceReport } from '../library/_shared/artworks.js';
import { LibraryValidationError } from '../library/_shared/validation.js';

// Local development serves the player on localhost or 127.0.0.1, any port.
const LOCAL_ORIGIN = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/;

const NO_LINK_SENTENCE = 'This private link no longer works. Ask the maker for a new one.';
const MAX_BODY_BYTES = 1024;
const OFFER_PATH = /^\/api\/piece\/offer\/([a-z0-9-]{1,40})\/(?:config|file\/([0-9a-f]{64}))$/;

export function playerOriginAllowed(origin) {
  return typeof origin === 'string' && (origin === 'https://light.mandalacodes.com' || LOCAL_ORIGIN.test(origin));
}

function corsHeaders(request) {
  const origin = request.headers.get('origin');
  return {
    'cache-control': 'no-store',
    'content-type': 'application/json; charset=utf-8',
    'x-content-type-options': 'nosniff',
    vary: 'Origin',
    ...(playerOriginAllowed(origin) ? {
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'Authorization, Content-Type',
      'access-control-max-age': '600',
    } : {}),
  };
}

function reply(request, value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: corsHeaders(request) });
}

function failure(request, status, code, message) {
  return reply(request, { error: { code, message } }, status);
}

const noLink = request => failure(request, 404, 'not_found', NO_LINK_SENTENCE);

async function readJsonBody(request, maxBytes) {
  if ((request.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    throw new LibraryValidationError('invalid_request', 'A JSON request body is required.', 415);
  }
  if (Number(request.headers.get('content-length')) > maxBytes) throw new LibraryValidationError('payload_too_large', 'The report is too large.', 413);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > maxBytes) throw new LibraryValidationError('payload_too_large', 'The report is too large.', 413);
  try {
    const value = JSON.parse(new TextDecoder().decode(bytes));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw new LibraryValidationError('invalid_request', 'The report must be a JSON object.');
  }
}

const SAFE_STORE_ERRORS = {
  nothing_published: [409, 'No version has been sent for this piece yet.'],
  revision_unavailable: [409, 'The project has no such version.'],
};

export async function handlePiecePagesRequest(context, { store: injectedStore } = {}) {
  const { request } = context;
  const { method } = request;
  const origin = request.headers.get('origin');
  // A browser page from any other origin gets nothing useful: no CORS headers
  // on the reply, and no work done for it.
  if (origin !== null && !playerOriginAllowed(origin)) {
    return failure(request, 403, 'invalid_origin', 'The request origin is not allowed.');
  }
  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(request) });

  const path = new URL(request.url).pathname.replace(/\/+$/, '');
  const route = path === '/api/piece/version' ? 'version'
    : path === '/api/piece/project' ? 'project'
      : path === '/api/piece/report' ? 'report'
        : path === '/api/piece/check' ? 'check'
          : OFFER_PATH.test(path) ? 'offer' : null;
  if (!route) return failure(request, 404, 'not_found', 'The requested route was not found.');
  if (method !== (route === 'report' || route === 'check' ? 'POST' : 'GET')) {
    return failure(request, 405, 'method_not_allowed', 'The method is not allowed for this route.');
  }
  const store = injectedStore || createD1R2LibraryStore(context.env);
  if (!store) return failure(request, 503, 'library_unavailable', 'Versions are unavailable right now. Try again later.');

  try {
    const token = bearerLinkToken(request);
    if (!token) return noLink(request);
    const tokenHash = await hashLinkToken(token);
    if (route === 'check') {
      const { limited, body } = await store.checkIn({
        tokenHash,
        check: readCheckBody(await readJsonBody(request, CHECK_BODY_MAX)),
        timeZone: request.cf?.timezone,
        readPublished: () => publishedRelease(context.env, request),
      });
      return reply(request, body, limited ? 429 : 200);
    }
    if (route === 'offer') {
      const [, offerId, sha256] = OFFER_PATH.exec(path);
      const { type, bytes } = await store.readOffer({ tokenHash, offerId, sha256 });
      return new Response(bytes, { headers: { ...corsHeaders(request), 'content-type': type, 'content-length': String(bytes.length) } });
    }
    if (route === 'version') return reply(request, await store.readPieceVersion({ tokenHash }));
    if (route === 'project') {
      const published = await store.readPiecePublished({ tokenHash });
      return reply(request, published);
    }
    const report = validatePieceReport(await readJsonBody(request, MAX_BODY_BYTES));
    return reply(request, { artwork: await store.reportPiece({ tokenHash, report }) });
  } catch (error) {
    if (error instanceof LibraryValidationError) return failure(request, error.status || 400, error.code, error.message);
    if (error?.code === 'not_found') return noLink(request);
    const safe = SAFE_STORE_ERRORS[error?.code];
    if (safe) return failure(request, safe[0], error.code, safe[1]);
    return failure(request, 503, 'library_unavailable', 'Versions are unavailable right now. Try again later.');
  }
}

export function onRequest(context) {
  return handlePiecePagesRequest(context);
}

// "Is its light out?" from a piece's plate. Public on purpose: the person has no
// account. POST /api/help saves what they saw and tells the maker. It answers
// only that it was sent: never who owns the piece, where it is, or its name.
// Same origin only (the screen is this site's own #screen=help). Limited per
// address and per plate. Contract: docs/dark-piece.md.
import { HELP_BODY_MAX, createDarkReports, validateHelpBody } from '../library/_shared/darkReports.js';
import { listRegistryPlates, registryPlateReader } from '../library/_shared/registryPlates.js';
import { LibraryValidationError } from '../library/_shared/validation.js';

const reply = (value, status = 200) => new Response(JSON.stringify(value), {
  status,
  headers: { 'cache-control': 'no-store', 'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff' },
});
const failure = (status, code, message) => reply({ error: { code, message } }, status);
const TRY_AGAIN = 'It could not be sent. Try again in a moment.';

async function readBody(request) {
  if (!(request.headers.get('content-type') || '').toLowerCase().startsWith('application/json')) {
    throw new LibraryValidationError('invalid_request', 'A JSON request body is required.', 415);
  }
  const tooLarge = () => { throw new LibraryValidationError('payload_too_large', 'The photo is too large.', 413); };
  if (Number(request.headers.get('content-length')) > HELP_BODY_MAX) tooLarge();
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > HELP_BODY_MAX) tooLarge();
  let value = null;
  try { value = JSON.parse(new TextDecoder().decode(bytes)); } catch { /* refused below */ }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new LibraryValidationError('invalid_request', 'The report must be a JSON object.');
  return value;
}

export async function handleHelpRequest(context, options = {}) {
  const { request, env } = context;
  const url = new URL(request.url);
  if (url.pathname.replace(/\/+$/, '') !== '/api/help') return failure(404, 'not_found', 'The requested route was not found.');
  if (request.method !== 'POST') return failure(405, 'method_not_allowed', 'The method is not allowed for this route.');
  if (request.headers.get('origin') !== url.origin) return failure(403, 'invalid_origin', 'The request origin is not allowed.');
  const reports = createDarkReports(env, { waitUntil: context.waitUntil?.bind(context), ...options });
  if (!reports) return failure(503, 'unavailable', TRY_AGAIN);
  try {
    const report = validateHelpBody(await readBody(request), { plate: true });
    const plates = registryPlateReader(env, options.registryPlates);
    const sent = await reports.createFromPlate({
      report,
      address: request.headers.get('cf-connecting-ip') || 'unidentified-client',
      plateTitle: async code => (await listRegistryPlates(plates, code)).find(plate => plate.code === code)?.title ?? null,
    });
    return reply({ report: sent }, 201);
  } catch (error) {
    if (error instanceof LibraryValidationError) return failure(error.status || 400, error.code, error.message);
    if (error?.code === 'unknown_plate' || error?.code === 'too_many_reports') return failure(error.status, error.code, error.message);
    return failure(503, 'unavailable', TRY_AGAIN);
  }
}

export function onRequest(context) {
  return handleHelpRequest(context);
}

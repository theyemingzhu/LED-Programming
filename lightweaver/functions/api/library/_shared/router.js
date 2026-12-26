import { canManageStudio } from '../../../../src/lib/studioAccess.js';
import {
  DEFAULT_MAX_BACKUP_BYTES,
  LibraryValidationError,
  validateAssetKind,
  validateBaseRevision,
  validateMasterBackup,
  validatePortableProject,
  validateProjectTitle,
  validateWorkspaceAsset,
} from './validation.js';
import { validateAccountCard, validateAccountCardId } from './accountCards.js';
import {
  validateArtworkChanges,
  validateArtworkCreate,
  validateArtworkGrantBody,
  validateArtworkReport,
  validatePlaceBody,
  validatePlaceLinkBody,
  validateSceneChanges,
  validateSceneCreate,
  validatePublishBody,
  validateRecordId,
} from './artworks.js';
import { hashLinkToken, makeLinkToken } from './artworkLinks.js';
import { BUILD_BODY_MAX, readBuildBody, validateSoftwareBody } from './dailyCheck.js';
import { HELP_BODY_MAX, validateHelpBody } from './darkReports.js';
import { AccountStoreError } from './accountStore.js';
import { accountChanged, savedSessionTokens } from './accountAuth.js';
import { accessRequestOrigin } from './accessRequests.js';
import { isShareToken } from './projectShares.js';
import { OWNER_SET_BODY_MAX, validateOwnerSetBody } from './ownerSets.js';
import { validateCheckId, validateCheckResult, validateOwnCheckBody, validateOwnCheckId } from './pieceChecks.js';
import { heldPlateCodes, keptPlateCodes } from './registryKeepers.js';
import { writePieceLight } from './registryLight.js';
import { listRegistryPlates } from './registryPlates.js';
import {
  FirmwareUpdateGrantUnavailableError,
  FirmwareUpdateGrantValidationError,
} from './firmwareUpdateGrant.js';

const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
const SAFE_STORE_ERRORS = {
  backup_too_large: [413, 'The project library is too large for one backup response.'],
  idempotency_conflict: [409, 'The idempotency key was already accepted.'],
  invalid_project: [400, 'The project is not a supported Lightweaver project.'],
  invalid_assignment: [400, 'Assignments require an active customer and official project.'],
  forbidden: [403, 'This library operation is not allowed.'],
  owner_access_required: [403, 'This change would affect someone’s access. Ask an Owner to make it.'],
  not_found: [404, 'The requested library record was not found.'],
  share_limit: [409, 'This project already has 20 active share links. Turn one off first.'],
  share_unavailable: [404, 'This share link is not available.'],
  rate_limited: [429, 'Too many share link attempts. Try again in a few minutes.'],
  too_many_reports: [429, 'This has been sent many times today. Write to the maker instead.'],
  revision_conflict: [409, 'The library record changed since it was opened.'],
  revision_not_found: [404, 'The requested revision was not found.'],
  place_not_empty: [409, 'This place still holds artworks. Move or remove them first.'],
  card_in_use: [409, 'That card already belongs to another artwork.'],
  plate_in_use: [409, 'That plate already belongs to another artwork.'],
  revision_unavailable: [409, 'The project has no such version.'],
  no_card: [409, 'This piece has no card yet.'],
  build_stale: [409, 'This piece changed while the version was being prepared.'],
  software_changed: [409, 'Another card software was released. Look at the piece again.'],
  software_by_hand: [409, 'This piece cannot install card software by itself.'],
  nothing_published: [409, 'No version has been sent for this artwork yet.'],
  project_in_use: [409, 'An artwork still uses this project. Remove the artwork first.'],
  too_many_checks: [409, 'A piece can have 24 checks of your own.'],
  set_changed: [409, 'These looks were changed on another device.'],
  scene_name_in_use: [409, 'This place already has a mood with that name.'],
  too_many_scenes: [409, 'A place can hold 24 moods.'],
  scene_piece_unknown: [400, 'Every piece in a mood must be an artwork of this place.'],
  link_piece_unknown: [400, 'Every linked piece must be an artwork of this place.'],
  link_changed: [409, 'The linked pieces were changed on another device.'],
};
const NO_STORE_HEADERS = {
  'cache-control': 'no-store',
  'content-type': 'application/json; charset=utf-8',
};

function jsonResponse(value, status = 200, headers = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { ...NO_STORE_HEADERS, ...headers },
  });
}

function redirectResponse(location) {
  return new Response(null, {
    status: 302,
    headers: {
      'cache-control': 'no-store',
      location,
    },
  });
}

function sanitizedStudioReturnPath(request) {
  const url = new URL(request.url);
  const candidate = url.searchParams.get('returnTo');
  if (!candidate
    || !candidate.startsWith('/')
    || candidate.startsWith('//')
    || candidate.includes('\\')
    || /[\u0000-\u0020\u007f]/.test(candidate)
    || /%(?:0a|0d)/i.test(candidate)) return '/';
  try {
    const resolved = new URL(candidate, url.origin);
    if (resolved.origin !== url.origin) return '/';
    return `${resolved.pathname}${resolved.search}${resolved.hash}` || '/';
  } catch {
    return '/';
  }
}

function errorResponse(status, code, message, requestId) {
  return jsonResponse({
    error: {
      code,
      message: String(message).slice(0, 200),
      requestId,
    },
  }, status);
}

function requestIdentifier(request) {
  const supplied = request.headers.get('x-lightweaver-request');
  return supplied && /^[a-zA-Z0-9_-]{1,128}$/.test(supplied)
    ? supplied
    : crypto.randomUUID();
}

export function librarySessionUnavailable(request) {
  return errorResponse(503, 'library_unavailable', 'Studio could not check access to the online library. Try again.', requestIdentifier(request));
}

async function readJson(request, maxBytes) {
  const contentType = request.headers.get('content-type') || '';
  if (!contentType.toLowerCase().startsWith('application/json')) {
    throw new LibraryValidationError('invalid_request', 'A JSON request body is required.', 415);
  }
  const declaredLength = Number(request.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new LibraryValidationError('payload_too_large', 'The JSON payload is too large.', 413);
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > maxBytes) {
    throw new LibraryValidationError('payload_too_large', 'The JSON payload is too large.', 413);
  }
  try {
    const value = JSON.parse(new TextDecoder().decode(bytes));
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('object required');
    }
    return value;
  } catch {
    throw new LibraryValidationError('invalid_request', 'The request body must be a JSON object.');
  }
}

function mutationContext(identity, requestId) {
  const actor = isNativeIdentity(identity)
    ? { ...identity, email: `${identity.displayName} (${identity.username})` }
    : identity;
  return { actor, idempotencyKey: requestId };
}

function parsePath(request) {
  const pathname = new URL(request.url).pathname;
  const prefix = '/api/library';
  if (pathname !== prefix && !pathname.startsWith(`${prefix}/`)) return null;
  try {
    return pathname.slice(prefix.length).split('/').filter(Boolean).map(segment => decodeURIComponent(segment));
  } catch {
    throw new LibraryValidationError('invalid_request', 'The library route is malformed.');
  }
}

function isAccessIdentity(identity) {
  return identity
    && typeof identity.email === 'string'
    && typeof identity.subject === 'string'
    && (identity.role === 'owner' || identity.role === 'worker');
}

function isNativeIdentity(identity) {
  return identity
    && typeof identity.accountId === 'string'
    && typeof identity.username === 'string'
    && typeof identity.displayName === 'string'
    && typeof identity.subject === 'string'
    && typeof identity.mustChangePassword === 'boolean'
    && (identity.role === 'owner' || identity.role === 'worker' || identity.role === 'customer');
}

function isIdentity(identity) {
  return isAccessIdentity(identity) || isNativeIdentity(identity);
}

function publicSession(identity) {
  return isNativeIdentity(identity)
    ? {
        username: identity.username,
        displayName: identity.displayName,
        role: identity.role,
        ...(identity.role === 'worker' && identity.studioAdmin === true ? { studioAdmin: true } : {}),
        mustChangePassword: identity.mustChangePassword,
      }
    : { email: identity.email, role: identity.role };
}

function requireSameOrigin(request) {
  return request.headers.get('origin') === new URL(request.url).origin;
}

export async function handleLibraryRequest({
  request,
  identity,
  store,
  accountStore,
  passwordlessAccounts = false,
  accessRequests = null,
  accessLinks = null,
  firmwareUpdateGrantIssuer,
  registryHeld,
  registryKeepers,
  registryLight,
  registryPlates,
  reports = null,
  readPublishedRelease = async () => null,
  maxBytes = DEFAULT_MAX_BYTES,
  maxBackupBytes = DEFAULT_MAX_BACKUP_BYTES,
}) {
  const requestId = requestIdentifier(request);
  try {
    if (!isIdentity(identity)) {
      return errorResponse(401, 'unauthenticated', 'Authentication is required.', requestId);
    }

    const segments = parsePath(request);
    if (!segments) return errorResponse(404, 'not_found', 'The requested library route was not found.', requestId);
    const { method } = request;
    const requireAccount = passwordlessAccounts && isNativeIdentity(identity)
      && method !== 'GET' && method !== 'HEAD' && savedSessionTokens(request).some(Boolean);
    // A stale native request must not fall through to another person's Access session.
    if (accountChanged(request, identity, requireAccount)) {
      return errorResponse(409, 'account_changed', 'The signed-in account changed. Check your account and try again.', requestId);
    }

    if (segments.length === 1 && segments[0] === 'session') {
      if (method !== 'GET') return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      if (isAccessIdentity(identity) && !store) {
        return errorResponse(503, 'library_unavailable', 'The project library is unavailable.', requestId);
      }
      return jsonResponse({ session: publicSession(identity) });
    }

    if (isNativeIdentity(identity) && identity.mustChangePassword) {
      return errorResponse(
        403,
        'password_change_required',
        'Change the temporary password before using the project library.',
        requestId,
      );
    }

    if (segments.length === 1 && segments[0] === 'login') {
      if (method !== 'GET') return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      return redirectResponse(sanitizedStudioReturnPath(request));
    }

    if (method !== 'GET' && method !== 'HEAD' && !requireSameOrigin(request)) {
      return errorResponse(403, 'invalid_origin', 'The request origin is not allowed.', requestId);
    }

    if (segments.length === 1 && segments[0] === 'firmware-update-grant') {
      if (method !== 'POST') {
        return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      }
      if (identity.role !== 'owner') {
        return errorResponse(403, 'forbidden', 'Only an authenticated owner may authorize firmware updates.', requestId);
      }
      if (typeof firmwareUpdateGrantIssuer !== 'function') {
        return errorResponse(503, 'update_grant_unavailable', 'Firmware update authorization is unavailable.', requestId);
      }
      const body = await readJson(request, 4096);
      if (typeof body.grantPayload !== 'string' || Object.keys(body).length !== 1) {
        throw new LibraryValidationError('invalid_request', 'An exact firmware update grant payload is required.');
      }
      return jsonResponse(await firmwareUpdateGrantIssuer(body.grantPayload, {
        studioOrigin: new URL(request.url).origin,
      }));
    }

    if (segments[0] === 'access-links') {
      if (!isNativeIdentity(identity) || identity.role !== 'owner') {
        return errorResponse(403, 'forbidden', 'Only a Studio Owner can manage access links.', requestId);
      }
      if (!accessRequestOrigin(request)) {
        return errorResponse(403, 'invalid_origin', 'The request origin is not allowed.', requestId);
      }
      if (!accessLinks) return errorResponse(503, 'account_unavailable', 'Account access is unavailable.', requestId);
      if (segments.length === 1 && method === 'GET') return jsonResponse(await accessLinks.list(request, identity));
      const cancel = segments.length === 3 && segments[2] === 'cancel';
      if (method !== 'POST' || (segments.length !== 1 && !cancel)) {
        return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      }
      if (accountChanged(request, identity, true)) {
        return errorResponse(409, 'account_changed', 'Check the signed-in account.', requestId);
      }
      if (Object.keys(await readJson(request, 1024)).length) {
        throw new LibraryValidationError('invalid_request', 'No account details are accepted.');
      }
      if (cancel) {
        return await accessLinks.cancel(request, identity, segments[1]) ? jsonResponse({ cancelled: true })
          : errorResponse(409, 'access_link_unavailable', 'This link is no longer available.', requestId);
      }
      const result = await accessLinks.issue(request, identity);
      if (result?.changed) return errorResponse(409, 'account_changed', 'Check the signed-in account.', requestId);
      return result ? jsonResponse(result, 201)
        : errorResponse(409, 'access_link_limit', 'Check your account or cancel an unused link first.', requestId);
    }

    if (segments[0] === 'access-requests') {
      if (!isNativeIdentity(identity) || identity.role !== 'owner') {
        return errorResponse(403, 'forbidden', 'Only a Studio Owner can review requests.', requestId);
      }
      if (!accessRequestOrigin(request)) {
        return errorResponse(403, 'invalid_origin', 'The request origin is not allowed.', requestId);
      }
      const list = segments.length === 1 && method === 'GET';
      const decision = segments.length === 3 && method === 'POST' && ['approve', 'decline'].includes(segments[2]);
      if (!list && !decision) {
        return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      }
      if (decision && Object.keys(await readJson(request, 1024)).length) {
        throw new LibraryValidationError('invalid_request', 'No account details are accepted.');
      }
      if (!accessRequests) return errorResponse(503, 'account_unavailable', 'Account access is unavailable.', requestId);
      const result = await accessRequests.review(request, identity, segments[1], segments[2]);
      return result ? jsonResponse(result)
        : errorResponse(409, 'access_request_unavailable', 'This request is no longer available.', requestId);
    }

    if (segments.length >= 1 && segments[0] === 'accounts') {
      if (!accountStore) {
        return errorResponse(503, 'account_unavailable', 'Account access is unavailable.', requestId);
      }

      if (segments.length === 2 && segments[1] === 'bootstrap') {
        if (method !== 'POST') {
          return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
        }
        if (passwordlessAccounts || !isAccessIdentity(identity) || identity.role !== 'owner') {
          return errorResponse(403, 'forbidden', 'Only the verified Access owner may create the first native owner.', requestId);
        }
        if (!requireSameOrigin(request)) {
          return errorResponse(403, 'invalid_origin', 'The request origin is not allowed.', requestId);
        }
        const body = await readJson(request, maxBytes);
        const account = await accountStore.bootstrapOwner({
          username: body.username,
          displayName: body.displayName,
          temporaryPassword: body.temporaryPassword,
        });
        return jsonResponse({ account }, 201);
      }

      if (!isNativeIdentity(identity) || identity.role !== 'owner') {
        return errorResponse(403, 'forbidden', 'Only a native owner may manage accounts.', requestId);
      }

      if (segments.length === 3 && segments[2] === 'assignments') {
        if (!store) {
          return errorResponse(503, 'library_unavailable', 'The project library is unavailable.', requestId);
        }
        const targetAccount = await accountStore.getAccount(segments[1]);
        if (method === 'GET') {
          return jsonResponse({
            assignments: await store.listCustomerAssignments({ targetAccount, identity }),
          });
        }
        if (method === 'POST') {
          const body = await readJson(request, maxBytes);
          const result = await store.assignCustomerProject({
            targetAccount,
            projectId: body.projectId,
            ...mutationContext(identity, requestId),
          });
          return jsonResponse({ assignment: result.assignment }, result.created ? 201 : 200);
        }
        return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      }

      if (segments.length === 4 && segments[2] === 'assignments') {
        if (method !== 'DELETE') {
          return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
        }
        if (!store) {
          return errorResponse(503, 'library_unavailable', 'The project library is unavailable.', requestId);
        }
        const targetAccount = await accountStore.getAccount(segments[1]);
        return jsonResponse(await store.unassignCustomerProject({
          targetAccount,
          projectId: segments[3],
          ...mutationContext(identity, requestId),
        }));
      }

      if (segments.length === 3 && segments[2] === 'artwork-access') {
        if (!store) {
          return errorResponse(503, 'library_unavailable', 'The project library is unavailable.', requestId);
        }
        const targetAccount = await accountStore.getAccount(segments[1]);
        if (method === 'GET') {
          return jsonResponse({ grants: await store.listArtworkGrants({ targetAccount, identity }) });
        }
        if (method === 'POST') {
          const grant = validateArtworkGrantBody(await readJson(request, 4096));
          const result = await store.grantArtworkAccess({
            targetAccount,
            ...grant,
            ...mutationContext(identity, requestId),
          });
          return jsonResponse({ grant: result.grant }, result.created ? 201 : 200);
        }
        return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      }

      if (segments.length === 4 && segments[2] === 'artwork-access') {
        if (method !== 'DELETE') {
          return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
        }
        if (!store) {
          return errorResponse(503, 'library_unavailable', 'The project library is unavailable.', requestId);
        }
        const targetAccount = await accountStore.getAccount(segments[1]);
        return jsonResponse(await store.revokeArtworkAccess({
          targetAccount,
          grantId: segments[3],
          ...mutationContext(identity, requestId),
        }));
      }

      if (segments.length === 1) {
        if (method === 'GET') {
          return jsonResponse({ accounts: await accountStore.listAccounts({ viewerRole: identity.role }) });
        }
        if (method === 'POST') {
          if (!requireSameOrigin(request)) {
            return errorResponse(403, 'invalid_origin', 'The request origin is not allowed.', requestId);
          }
          const body = await readJson(request, maxBytes);
          const account = passwordlessAccounts
            ? await accountStore.createPasswordlessAccount({
                email: body.email,
                displayName: body.displayName,
                role: body.role,
              })
            : await accountStore.createAccount({
                username: body.username,
                displayName: body.displayName,
                role: body.role,
                temporaryPassword: body.temporaryPassword,
              });
          return jsonResponse({ account }, 201);
        }
        return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      }

      if (segments.length === 3) {
        if (method !== 'POST') {
          return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
        }
        if (!requireSameOrigin(request)) {
          return errorResponse(403, 'invalid_origin', 'The request origin is not allowed.', requestId);
        }
        const id = segments[1];
        if (passwordlessAccounts && segments[2] === 'reset') {
          return errorResponse(404, 'not_found', 'The requested library route was not found.', requestId);
        }
        if (segments[2] === 'reset' && id === identity.accountId) {
          return errorResponse(
            409,
            'use_change_password',
            'Use Change Password for your own account.',
            requestId,
          );
        }
        const body = await readJson(request, maxBytes);
        let account;
        if (segments[2] === 'reset') {
          account = await accountStore.resetPassword({
            id,
            temporaryPassword: body.temporaryPassword,
          });
        } else if (segments[2] === 'status') {
          account = await accountStore.setAccountStatus({ id, status: body.status });
        } else if (segments[2] === 'role') {
          account = await accountStore.setAccountRole({ id, role: body.role });
        } else {
          return errorResponse(404, 'not_found', 'The requested library route was not found.', requestId);
        }
        return jsonResponse({ account });
      }

      return errorResponse(404, 'not_found', 'The requested library route was not found.', requestId);
    }

    if (!store) return errorResponse(503, 'library_unavailable', 'The project library is unavailable.', requestId);

    if (segments[0] === 'cards') {
      if (segments.length === 1) {
        if (method !== 'GET') return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
        return jsonResponse({ cards: await store.listAccountCards({ identity }) });
      }
      if (segments.length === 2) {
        const cardId = validateAccountCardId(segments[1]);
        if (method === 'PUT') {
          const card = validateAccountCard(await readJson(request, 4096));
          return jsonResponse({ card: await store.saveAccountCard({ identity, cardId, card }) });
        }
        if (method === 'DELETE') {
          return jsonResponse(await store.forgetAccountCard({ identity, cardId }));
        }
        return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      }
    }

    if (segments[0] === 'places') {
      if (segments.length === 1) {
        if (method !== 'POST') return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
        if (identity.role !== 'owner' && identity.role !== 'worker') {
          return errorResponse(403, 'forbidden', 'Only an owner or a worker may add places and artworks.', requestId);
        }
        const place = validatePlaceBody(await readJson(request, 4096));
        return jsonResponse({ place: await store.createPlace({ place, ...mutationContext(identity, requestId) }) }, 201);
      }
      if (segments.length === 2) {
        const id = validateRecordId(segments[1], 'place');
        if (method === 'PUT') {
          const place = validatePlaceBody(await readJson(request, 4096));
          return jsonResponse({ place: await store.updatePlace({ id, place, ...mutationContext(identity, requestId) }) });
        }
        if (method === 'DELETE') {
          return jsonResponse(await store.deletePlace({ id, ...mutationContext(identity, requestId) }));
        }
        return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      }
      if ((segments[2] === 'scenes' && segments.length <= 4) || (segments[2] === 'link' && segments.length === 3)) {
        const placeId = validateRecordId(segments[1], 'place');
        // A customer also sees the places whose plate they keep in the registry.
        if (identity.role === 'customer' && isNativeIdentity(identity)) {
          const subjects = await accountStore?.listMandalaSubjects?.(identity.accountId);
          identity = { ...identity, keptPlateCodes: await keptPlateCodes(registryKeepers, subjects) };
        }
        // Which pieces play together, left to right. docs/place-set.md
        if (segments[2] === 'link') {
          if (method === 'GET') return jsonResponse(await store.readPlaceLink({ placeId, identity }));
          if (method === 'PUT') {
            const { linked } = validatePlaceLinkBody(await readJson(request, 4096));
            return jsonResponse(await store.savePlaceLink({ placeId, linked, ...mutationContext(identity, requestId) }));
          }
          return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
        }
        if (segments.length === 3) {
          if (method === 'GET') {
            return jsonResponse(await store.listPlaceScenes({ placeId, identity }));
          }
          if (method === 'POST') {
            const scene = validateSceneCreate(await readJson(request, 16384));
            return jsonResponse({
              scene: await store.createPlaceScene({ placeId, scene, ...mutationContext(identity, requestId) }),
            }, 201);
          }
          return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
        }
        const sceneId = validateRecordId(segments[3], 'scene');
        if (method === 'PUT') {
          const changes = validateSceneChanges(await readJson(request, 16384));
          return jsonResponse({
            scene: await store.updatePlaceScene({ placeId, sceneId, changes, ...mutationContext(identity, requestId) }),
          });
        }
        if (method === 'DELETE') {
          return jsonResponse(await store.deletePlaceScene({ placeId, sceneId, ...mutationContext(identity, requestId) }));
        }
        return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      }
    }

    if (segments.length === 2 && segments[0] === 'registry' && segments[1] === 'plates') {
      if (method !== 'GET') return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      if (identity.role !== 'owner' && identity.role !== 'worker') {
        return errorResponse(403, 'forbidden', 'Only an owner or a worker may look up plates.', requestId);
      }
      const q = new URL(request.url).searchParams.get('q') || '';
      return jsonResponse({ plates: await listRegistryPlates(registryPlates, q) });
    }

    // The maker's checks for every piece: build, test and hand over.
    if (segments[0] === 'piece-checks' && segments.length <= 2) {
      if (identity.role !== 'owner' && identity.role !== 'worker') {
        return errorResponse(403, 'forbidden', 'This library operation is not allowed.', requestId);
      }
      if (segments.length === 1 && method === 'GET') {
        const { plates, ...checks } = await store.listPieceChecks({ identity });
        const held = new Set(await heldPlateCodes(registryHeld, plates.map(plate => plate.code)));
        return jsonResponse({
          ...checks, claimed: plates.filter(plate => held.has(plate.code)).map(plate => plate.artworkId),
        });
      }
      if (segments.length === 1 && method === 'POST') {
        const { label } = validateOwnCheckBody(await readJson(request, 1024));
        return jsonResponse({ check: await store.addOwnCheck({ label, identity }) }, 201);
      }
      if (segments.length === 2 && method === 'DELETE') {
        return jsonResponse(await store.removeOwnCheck({ id: validateOwnCheckId(segments[1]), identity }));
      }
      return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
    }

    // The maker's side of a dark piece: what is open, the photo, seen, back on.
    if (segments[0] === 'reports') {
      if (identity.role !== 'owner' && identity.role !== 'worker') {
        return errorResponse(403, 'forbidden', 'Only an owner or a worker may read reports.', requestId);
      }
      if (!reports) return errorResponse(503, 'library_unavailable', 'Reports are unavailable right now.', requestId);
      if (segments.length === 1 && method === 'GET') return jsonResponse({ reports: await reports.listOpen() });
      if (segments.length === 3) {
        const reportId = validateRecordId(segments[1], 'report');
        if (segments[2] === 'photo' && method === 'GET') {
          const photo = await reports.photo(reportId);
          if (!photo) return errorResponse(404, 'not_found', 'The requested library record was not found.', requestId);
          return new Response(photo.body, {
            headers: { 'cache-control': 'private, no-store', 'content-type': 'image/jpeg', 'x-content-type-options': 'nosniff' },
          });
        }
        if (segments[2] === 'seen' && method === 'POST') return jsonResponse({ report: await reports.markSeen(reportId) });
        if (segments[2] === 'back-on' && method === 'POST') return jsonResponse({ report: await reports.resolve(reportId) });
      }
      return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
    }

    if (segments[0] === 'artworks') {
      // A customer also sees the artworks whose plate they keep in the art
      // registry. Only customers on these routes pay for the lookup.
      if (identity.role === 'customer' && isNativeIdentity(identity)) {
        const subjects = await accountStore?.listMandalaSubjects?.(identity.accountId);
        identity = { ...identity, keptPlateCodes: await keptPlateCodes(registryKeepers, subjects) };
      }
      if (segments.length === 1) {
        if (method === 'GET') return jsonResponse(await store.listArtworks({ identity }));
        if (method === 'POST') {
          if (identity.role !== 'owner' && identity.role !== 'worker') {
            return errorResponse(403, 'forbidden', 'Only an owner or a worker may add places and artworks.', requestId);
          }
          const artwork = validateArtworkCreate(await readJson(request, 4096));
          return jsonResponse({
            artwork: await store.createArtwork({ artwork, ...mutationContext(identity, requestId) }),
          }, 201);
        }
        return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      }
      const id = validateRecordId(segments[1], 'artwork');
      if (segments.length === 2) {
        if (method === 'PUT') {
          const changes = validateArtworkChanges(await readJson(request, 4096));
          return jsonResponse({
            artwork: await store.updateArtwork({ id, changes, ...mutationContext(identity, requestId) }),
          });
        }
        if (method === 'DELETE') {
          return jsonResponse(await store.deleteArtwork({ id, ...mutationContext(identity, requestId) }));
        }
        return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      }
      if (segments.length === 3 && segments[2] === 'publish') {
        if (method !== 'POST') return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
        const { revision, light } = validatePublishBody(await readJson(request, 4096));
        const artwork = await store.publishArtwork({ id, revision, ...mutationContext(identity, requestId) });
        // The version is recorded; the light on the piece is a courtesy and
        // can never change this answer.
        if (light && artwork?.registryCode) await writePieceLight(registryLight, artwork.registryCode, light);
        return jsonResponse({ artwork });
      }
      if (segments.length === 3 && segments[2] === 'published') {
        if (method !== 'GET') return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
        return jsonResponse(await store.readPublishedArtwork({ id, identity }));
      }
      if (segments.length === 3 && segments[2] === 'report') {
        if (method !== 'POST') return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
        const report = validateArtworkReport(await readJson(request, 4096));
        return jsonResponse({ artwork: await store.reportArtwork({ id, report, identity }) });
      }
      // What a person or a test found for this piece.
      if (segments.length === 4 && segments[2] === 'checks') {
        if (method !== 'PUT') return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
        const checkId = validateCheckId(segments[3]);
        const result = validateCheckResult(await readJson(request, 2048));
        return jsonResponse({ result: await store.recordCheck({ id, checkId, result, identity }) });
      }
      // The looks and playlists the people who live with the piece chose, kept
      // apart from the maker's project. Anyone who can see the piece. docs/owner-looks.md
      if (segments.length === 3 && segments[2] === 'owner-set') {
        if (method === 'GET') return jsonResponse(await store.readOwnerSet({ id, identity }));
        if (method === 'PUT') {
          const { set, baseVersion } = validateOwnerSetBody(await readJson(request, OWNER_SET_BODY_MAX));
          return jsonResponse(await store.saveOwnerSet({ id, set, baseVersion, identity }));
        }
        return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      }
      // Someone who can see the piece says it is dark. GET answers their open
      // report, POST sends one, DELETE says it came back on. docs/dark-piece.md
      if (segments.length === 3 && segments[2] === 'help') {
        if (!reports) return errorResponse(503, 'library_unavailable', 'Reports are unavailable right now.', requestId);
        const artwork = (await store.listArtworks({ identity })).artworks.find(item => item.id === id);
        if (!artwork) return errorResponse(404, 'not_found', 'The requested library record was not found.', requestId);
        if (method === 'GET') return jsonResponse({ report: await reports.latestFor(id), hasEmail: Boolean(await reports.emailFor(identity)) });
        if (method === 'POST') {
          const report = validateHelpBody(await readJson(request, HELP_BODY_MAX));
          return jsonResponse({ report: await reports.create({ artwork, identity, report }) }, 201);
        }
        if (method === 'DELETE') {
          await reports.resolveFor(id);
          return jsonResponse({ report: null });
        }
        return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      }
      // The daily check: a token for the card, what waits for it, and the card
      // software an owner chose. docs/card-daily-check.md
      if (segments[2] === 'daily-check') {
        if (segments.length === 3) {
          if (method === 'GET') return jsonResponse(await store.readDailyCheck({ id, identity }));
          if (method === 'POST') {
            const token = makeLinkToken();
            const artwork = await store.turnOnDailyCheck({ id, tokenHash: await hashLinkToken(token), ...mutationContext(identity, requestId) });
            return jsonResponse({ artwork, token }, 201);
          }
          if (method === 'DELETE') {
            return jsonResponse({ artwork: await store.turnOffDailyCheck({ id, ...mutationContext(identity, requestId) }) });
          }
        }
        if (segments.length === 4 && segments[3] === 'build' && method === 'PUT') {
          const build = await readBuildBody(await readJson(request, BUILD_BODY_MAX));
          return jsonResponse(await store.saveDailyBuild({ id, build, identity }));
        }
        if (segments.length === 4 && segments[3] === 'software' && method === 'PUT') {
          const build = validateSoftwareBody(await readJson(request, 256));
          return jsonResponse({
            artwork: await store.chooseDailySoftware({ id, build, readPublished: readPublishedRelease, ...mutationContext(identity, requestId) }),
          });
        }
        return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      }
      // The private link for the phone player. The token is made here, shown
      // once in the answer to POST, and only its hash is stored.
      if (segments.length === 3 && segments[2] === 'link') {
        if (method === 'GET') return jsonResponse(await store.readArtworkLink({ id, identity }));
        if (method === 'POST') {
          const token = makeLinkToken();
          const made = await store.createArtworkLink({
            id, tokenHash: await hashLinkToken(token), ...mutationContext(identity, requestId),
          });
          return jsonResponse({ ...made, token }, 201);
        }
        if (method === 'DELETE') {
          return jsonResponse(await store.revokeArtworkLink({ id, ...mutationContext(identity, requestId) }));
        }
        return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      }
    }

    if (segments.length === 1 && segments[0] === 'projects') {
      if (method === 'GET') {
        const state = new URL(request.url).searchParams.get('state') || 'active';
        if (state !== 'active' && state !== 'archived') {
          throw new LibraryValidationError('invalid_request', 'Project state must be active or archived.');
        }
        return jsonResponse({ projects: await store.listProjects({ state, identity }) });
      }
      if (method === 'POST') {
        if (identity.role === 'customer') {
          return errorResponse(403, 'forbidden', 'Customers cannot create shared projects.', requestId);
        }
        const body = await readJson(request, maxBytes);
        const project = validatePortableProject(body.project, { maxBytes });
        const result = await store.createProject({
          title: validateProjectTitle(body.title || project.name),
          project,
          ...mutationContext(identity, requestId),
        });
        return jsonResponse({ project: result }, 201);
      }
      return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
    }

    if (segments.length === 2 && segments[0] === 'projects') {
      const id = segments[1];
      if (method === 'GET') return jsonResponse({ project: await store.readProject({ id, identity }) });
      if (method === 'PUT') {
        const body = await readJson(request, maxBytes);
        const project = validatePortableProject(body.project, { maxBytes });
        const result = await store.updateProject({
          id,
          baseRevision: validateBaseRevision(body.baseRevision),
          title: body.title === undefined ? undefined : validateProjectTitle(body.title),
          project,
          ...mutationContext(identity, requestId),
        });
        return jsonResponse({ project: result });
      }
      if (method === 'DELETE') {
        if (!canManageStudio(identity)) {
          return errorResponse(403, 'forbidden', 'Only an Owner or Studio Admin may permanently delete projects.', requestId);
        }
        const body = await readJson(request, maxBytes);
        if (body.confirmation !== 'DELETE') {
          throw new LibraryValidationError('invalid_request', 'Explicit delete confirmation is required.');
        }
        const result = await store.deleteProject({
          id,
          baseRevision: validateBaseRevision(body.baseRevision),
          ...mutationContext(identity, requestId),
        });
        return jsonResponse(result);
      }
      return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
    }

    if (segments.length === 3 && segments[0] === 'projects' && segments[2] === 'duplicate') {
      if (method !== 'POST') return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      if (identity.role === 'customer') {
        return errorResponse(403, 'forbidden', 'Customers cannot duplicate projects.', requestId);
      }
      const body = await readJson(request, maxBytes);
      const result = await store.duplicateProject({
        id: segments[1],
        title: body.title === undefined ? undefined : validateProjectTitle(body.title),
        ...mutationContext(identity, requestId),
      });
      return jsonResponse({ project: result }, 201);
    }

    if (segments.length === 3
      && segments[0] === 'projects'
      && (segments[2] === 'archive' || segments[2] === 'unarchive')) {
      if (method !== 'POST') return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      if (identity.role === 'customer') {
        return errorResponse(403, 'forbidden', 'Customers cannot archive projects.', requestId);
      }
      const body = await readJson(request, maxBytes);
      const result = await store.setArchived({
        id: segments[1],
        archived: segments[2] === 'archive',
        baseRevision: validateBaseRevision(body.baseRevision),
        ...mutationContext(identity, requestId),
      });
      return jsonResponse({ project: result });
    }

    if (segments[0] === 'shares' && segments.length === 3 && segments[2] === 'redeem') {
      if (method !== 'POST') return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      if (!isShareToken(segments[1])) {
        return errorResponse(404, 'share_unavailable', 'This share link is not available.', requestId);
      }
      if (!isNativeIdentity(identity) || identity.role !== 'customer') {
        return errorResponse(403, 'forbidden', 'Sign in with your own Google account to open a shared copy.', requestId);
      }
      const result = await store.redeemProjectShare({
        token: segments[1],
        identity,
        ...mutationContext(identity, requestId),
      });
      return jsonResponse({ project: result.project }, result.created ? 201 : 200);
    }

    if (segments[0] === 'projects'
      && (segments[2] === 'share' || segments[2] === 'shares')
      && segments.length >= 3 && segments.length <= 4) {
      if (identity.role !== 'owner' && identity.role !== 'worker') {
        return errorResponse(403, 'forbidden', 'Only owners and workers may share projects.', requestId);
      }
      if (segments.length === 3 && method === 'POST') {
        const result = await store.createProjectShare({ id: segments[1], ...mutationContext(identity, requestId) });
        return jsonResponse({
          share: result.share,
          url: `${new URL(request.url).origin}/?share=${result.token}`,
        }, 201);
      }
      if (segments.length === 3 && method === 'GET') {
        return jsonResponse({ shares: await store.listProjectShares({ id: segments[1], identity }) });
      }
      if (segments.length === 4 && method === 'DELETE') {
        return jsonResponse({
          share: await store.revokeProjectShare({ id: segments[1], shareId: segments[3], identity }),
        });
      }
      return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
    }

    if (segments.length === 3 && segments[0] === 'projects' && segments[2] === 'revisions') {
      if (method !== 'GET') return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      return jsonResponse({ revisions: await store.listRevisions({ id: segments[1], identity }) });
    }

    if (segments.length === 3 && segments[0] === 'projects' && segments[2] === 'drafts') {
      if (method !== 'GET') return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      if (!canManageStudio(identity)) {
        return errorResponse(403, 'forbidden', 'Only an Owner or Studio Admin may review customer drafts.', requestId);
      }
      return jsonResponse({ drafts: await store.listProjectDrafts({ officialId: segments[1], identity }) });
    }

    if (segments.length === 3 && segments[0] === 'projects' && segments[2] === 'promote') {
      if (method !== 'POST') return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      if (!canManageStudio(identity)) {
        return errorResponse(403, 'forbidden', 'Only an Owner or Studio Admin may promote customer drafts.', requestId);
      }
      const body = await readJson(request, maxBytes);
      const result = await store.promoteDraft({
        draftId: segments[1],
        officialBaseRevision: validateBaseRevision(body.officialBaseRevision),
        draftBaseRevision: validateBaseRevision(body.draftBaseRevision),
        ...mutationContext(identity, requestId),
      });
      return jsonResponse({ project: result });
    }

    if (segments.length === 5
      && segments[0] === 'projects'
      && segments[2] === 'revisions'
      && segments[4] === 'restore') {
      if (method !== 'POST') return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      const revision = Number(segments[3]);
      if (!Number.isInteger(revision) || revision < 1) {
        throw new LibraryValidationError('invalid_request', 'A valid revision number is required.');
      }
      const body = await readJson(request, maxBytes);
      const result = await store.restoreRevision({
        id: segments[1],
        revision,
        baseRevision: validateBaseRevision(body.baseRevision),
        ...mutationContext(identity, requestId),
      });
      return jsonResponse({ project: result });
    }

    if (segments.length === 2 && segments[0] === 'assets') {
      if (identity.role === 'customer') {
        return errorResponse(403, 'forbidden', 'Customers cannot access workspace assets.', requestId);
      }
      const kind = validateAssetKind(segments[1]);
      if (method === 'GET') return jsonResponse({ asset: await store.readAsset({ kind, identity }) });
      if (method === 'PUT') {
        const body = await readJson(request, maxBytes);
        const result = await store.writeAsset({
          kind,
          value: validateWorkspaceAsset(kind, body.value, { maxBytes }),
          baseRevision: validateBaseRevision(body.baseRevision),
          ...mutationContext(identity, requestId),
        });
        return jsonResponse({ asset: result });
      }
      return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
    }

    // The full backup, its restore and recently deleted projects. docs/recovery.md
    if (segments.length === 2 && segments[0] === 'backup') {
      if (method !== 'GET') return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      const query = new URL(request.url).searchParams;
      const after = Number(query.get('after') || 0);
      if (!Number.isSafeInteger(after) || after < 0) throw new LibraryValidationError('invalid_request', 'The backup page is not valid.');
      if (segments[1] === 'plan') return jsonResponse(store.recovery.backupPlan({ identity }));
      if (segments[1] === 'rows') return jsonResponse(await store.recovery.backupRows({ table: query.get('table') || '', after, identity }));
      if (segments[1] === 'bodies') return jsonResponse(await store.recovery.backupBodies({ after, identity }));
    }

    if (segments.length === 2 && segments[0] === 'restore') {
      const step = {
        existing: 'existingProjects', bodies: 'restoreBodies', project: 'restoreProject', accounts: 'restoreAccounts', rows: 'restoreRows', asset: 'restoreAsset',
      }[segments[1]];
      if (step) {
        if (method !== 'POST') return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
        const body = await readJson(request, Math.max(maxBackupBytes, DEFAULT_MAX_BACKUP_BYTES));
        return jsonResponse(await store.recovery[step]({ ...body, identity: mutationContext(identity, requestId).actor, idempotencyKey: requestId }));
      }
    }

    if (segments[0] === 'deleted' && segments.length <= 3) {
      if (segments.length === 1 && method === 'GET') return jsonResponse(await store.recovery.listDeleted({ identity }));
      if (segments.length === 2 && method === 'DELETE') return jsonResponse(await store.recovery.eraseDeletedNow({ id: segments[1], identity }));
      if (segments.length === 3 && segments[2] === 'restore' && method === 'POST') {
        return jsonResponse(await store.recovery.putBackDeleted({ id: segments[1], identity }));
      }
      return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
    }

    if (segments.length === 1 && segments[0] === 'backup') {
      if (identity.role === 'customer') {
        return errorResponse(403, 'forbidden', 'Customers cannot export the shared library.', requestId);
      }
      if (method !== 'GET') return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      return jsonResponse(await store.exportBackup({ identity }));
    }

    if (segments.length === 1 && segments[0] === 'restore') {
      if (identity.role === 'customer') {
        return errorResponse(403, 'forbidden', 'Customers cannot import the shared library.', requestId);
      }
      if (method !== 'POST') return errorResponse(405, 'method_not_allowed', 'The method is not allowed for this route.', requestId);
      const body = await readJson(request, maxBackupBytes);
      const backup = validateMasterBackup(body, {
        maxBackupBytes,
        maxEntryBytes: maxBytes,
      });
      const summary = await store.importBackup({
        backup,
        ...mutationContext(identity, requestId),
      });
      return jsonResponse({ summary });
    }

    return errorResponse(404, 'not_found', 'The requested library route was not found.', requestId);
  } catch (error) {
    if (error instanceof LibraryValidationError) {
      return errorResponse(error.status || 400, error.code || 'invalid_request', error.message, requestId);
    }
    if (Object.hasOwn(SAFE_STORE_ERRORS, error?.code)) {
      const [status, message] = SAFE_STORE_ERRORS[error.code];
      return errorResponse(status, error.code, message, requestId);
    }
    if (error instanceof AccountStoreError) {
      return errorResponse(error.status || 400, error.code || 'invalid_request', error.message, requestId);
    }
    if (error instanceof FirmwareUpdateGrantValidationError) {
      return errorResponse(400, 'invalid_request', error.message, requestId);
    }
    if (error instanceof FirmwareUpdateGrantUnavailableError) {
      return errorResponse(503, 'update_grant_unavailable', 'Firmware update authorization is unavailable.', requestId);
    }
    return errorResponse(500, 'internal_error', 'The project library request could not be completed.', requestId);
  }
}

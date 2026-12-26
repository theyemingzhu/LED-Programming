import { authenticateAccessRequest } from './_shared/auth.js';
import { readSessionCookie } from './_shared/accountAuth.js';
import { createD1AccountStore } from './_shared/accountStore.js';
import { createAccessRequests } from './_shared/accessRequests.js';
import { createAccessLinks } from './_shared/accessLinks.js';
import { createFirmwareUpdateGrantIssuer } from './_shared/firmwareUpdateGrant.js';
import { handleLibraryRequest, librarySessionUnavailable } from './_shared/router.js';
import { publishedRelease } from './_shared/dailyCheckService.js';
import { createDarkReports } from './_shared/darkReports.js';
import { createD1R2LibraryStore } from './_shared/store.js';
import { registryHeldReader, registryKeeperReader } from './_shared/registryKeepers.js';
import { registryPlateReader } from './_shared/registryPlates.js';
import { pieceLightWriter } from './_shared/registryLight.js';
import { studioPasswordlessEnabled } from './_shared/passwordlessAuth.js';

const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;

function configuredMaxBytes(env) {
  const value = Number(env?.MAX_LIBRARY_BODY_BYTES);
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_MAX_BYTES;
}

function configuredPositiveInteger(env, name) {
  const value = Number(env?.[name]);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

export async function handleLibraryPagesRequest(context, options = {}) {
  const { accountStore: injectedAccountStore, registryHeld: injectedHeld, registryKeepers: injectedKeepers, registryLight: injectedLight, registryPlates: injectedPlates, ...authOptions } = options;
  const accountStore = injectedAccountStore || createD1AccountStore(context.env);
  const passwordlessAccounts = studioPasswordlessEnabled(context.env);
  let identity = null;
  const token = readSessionCookie(context.request);
  if (token && passwordlessAccounts && !accountStore) return librarySessionUnavailable(context.request);
  if (accountStore && token) {
    try {
      identity = await accountStore.authenticateSession(token);
    } catch {
      // A failed lookup says nothing about the current login. Refuse this
      // request without signing the browser out or trying another identity.
      return librarySessionUnavailable(context.request);
    }
  }
  if (!identity && !passwordlessAccounts) {
    try {
      const accessIdentity = await authenticateAccessRequest(
        context.request,
        context.env,
        authOptions,
      );
      if (accessIdentity.role === 'owner') {
        identity = accessIdentity;
      } else if (accountStore) {
        const accounts = await accountStore.listAccounts();
        identity = accounts.some(account => account.role === 'owner') ? null : accessIdentity;
      } else {
        identity = accessIdentity;
      }
    } catch {
      identity = null;
    }
  }
  const maxBytes = configuredMaxBytes(context.env);
  const firmwareUpdateGrantIssuer = createFirmwareUpdateGrantIssuer(context.env);
  const store = createD1R2LibraryStore(context.env, {
    maxBytes,
    maxBackupBytes: configuredPositiveInteger(context.env, 'MAX_LIBRARY_BACKUP_BYTES'),
    maxBackupRevisions: configuredPositiveInteger(context.env, 'MAX_LIBRARY_BACKUP_REVISIONS'),
    requestId: crypto.randomUUID(),
  });
  return handleLibraryRequest({
    request: context.request,
    identity,
    accountStore,
    passwordlessAccounts,
    accessRequests: passwordlessAccounts ? createAccessRequests(context.env, options) : null,
    accessLinks: passwordlessAccounts ? createAccessLinks(context.env, options) : null,
    firmwareUpdateGrantIssuer,
    registryHeld: registryHeldReader(context.env, injectedHeld),
    registryKeepers: registryKeeperReader(context.env, injectedKeepers),
    registryLight: pieceLightWriter(context.env, injectedLight),
    registryPlates: registryPlateReader(context.env, injectedPlates),
    reports: createDarkReports(context.env, { waitUntil: context.waitUntil?.bind(context) }),
    readPublishedRelease: () => publishedRelease(context.env, context.request),
    maxBytes,
    store,
  });
}

export function onRequest(context) {
  return handleLibraryPagesRequest(context);
}

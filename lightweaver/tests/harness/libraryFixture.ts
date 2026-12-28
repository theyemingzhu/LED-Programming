// The online project library as the Studio sees it, answered in the page.
// Moved out of cloud-project-library.spec.ts so other specs can sign in an
// owner and hand Studio a stored project without a second copy of this class.
import { normalizeOwnerSet } from '../../src/lib/ownerSetShape.js';
import { type Page, type Route } from '@playwright/test';
import { handleLibraryRequest } from '../../functions/api/library/_shared/router.js';
import { boundCardIdOf, boundCardRevisionOf } from '../../functions/api/library/_shared/validation.js';
import { createDefaultProject } from '../../src/lib/projectModel.js';
import { projectSummary } from '../../src/lib/projectSummary.js';
import { ownerGuideSeenKey } from '../../src/lib/ownerGuide.js';
import { FRONT_DOOR_SEEN_KEY } from '../../src/lib/frontDoor.js';

export type Role = 'owner' | 'worker' | 'customer' | null;
export type PortableProject = ReturnType<typeof createDefaultProject>;

type Revision = {
  revision: number;
  archived: boolean;
  createdAt: string;
  editor: string;
  document: PortableProject;
};

export type StoredProject = {
  id: string;
  title: string;
  archived: boolean;
  revision: number;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  lastEditor: string;
  document: PortableProject;
  revisions: Revision[];
  draftOfProjectId?: string;
  draftOwnerAccountId?: string;
  officialTitle?: string;
};

type StoredAsset = {
  kind: string;
  revision: number;
  value: Record<string, any>;
  revisions: Array<{
    revision: number;
    createdAt: string;
    editor: string;
    value: Record<string, any>;
  }>;
};

export function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({
    status,
    contentType: 'application/json',
    headers: { 'cache-control': 'no-store' },
    body: JSON.stringify(body),
  });
}

async function fulfillResponse(route: Route, response: Response) {
  return route.fulfill({
    status: response.status,
    headers: Object.fromEntries(response.headers.entries()),
    body: await response.text(),
  });
}

function metadata(project: StoredProject) {
  return {
    id: project.id,
    embeddedProjectId: project.document.id,
    boundCardId: boundCardIdOf(project.document),
    boundCardRevision: boundCardRevisionOf(project.document),
    // The server keeps a small summary with every revision; Home draws its picture from it.
    summary: projectSummary(project.document),
    title: project.title,
    archived: project.archived,
    revision: project.revision,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    createdBy: project.createdBy,
    lastEditor: project.lastEditor,
    ...(project.draftOfProjectId ? {
      draftOfProjectId: project.draftOfProjectId,
      draftOwnerAccountId: project.draftOwnerAccountId,
      officialTitle: project.officialTitle,
    } : {}),
  };
}

export function portable(name: string, id = `lwproj-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`) {
  const project = createDefaultProject();
  project.id = id;
  project.name = name;
  return project;
}

export type StoredScene = {
  id: string;
  placeId: string;
  name: string;
  payload: { version: 1; pieces: Array<{ artworkId: string; lookId: string | null; lookName: string | null; brightness: number | null }>; playing: boolean | null };
  updatedAt: string;
};

export type StoredArtwork = {
  id: string;
  name: string;
  placeId: string;
  position: number;
  projectId: string;
  cardId: string | null;
  registryCode?: string | null;
  plugNote?: string | null;
  // Where the card was last seen on its own network, as the library remembers it.
  cardHostname: string | null;
  cardAddress: string | null;
  publishedRevision: number | null;
  installedRevision: number | null;
  seenAt: string | null;
};

export class LibraryFixture {
  role: Role;
  email: string;
  username: string | null;
  accounts = new Map<string, {
    id: string;
    username: string;
    displayName: string;
    role: Exclude<Role, null>;
    status: 'active' | 'disabled';
    mustChangePassword: boolean;
    password: string;
    createdAt: string;
    updatedAt: string;
  }>();
  projects = new Map<string, StoredProject>();
  assignments = new Map<string, Set<string>>();
  assets = new Map<string, StoredAsset>();
  // Places, artworks and who may see them, answered the way the library does.
  places = new Map<string, { id: string; name: string }>();
  scenes = new Map<string, StoredScene>();
  // Which pieces of a place play together: the saved list by place id, and every save sent.
  placeLinks = new Map<string, string[]>();
  linkSaves: string[][] = [];
  // What the linked pieces were last told to play, by place id.
  placePlaying = new Map<string, any>();
  artworks = new Map<string, StoredArtwork>();
  // Plates the registry offers on the Edit form, and the searches asked of it.
  registryPlates: Array<{ code: string; title: string; edition: string }> = [];
  plateSearches: string[] = [];
  // The maker's checks: their own, what was found per artwork, and which plates someone has claimed.
  ownChecks: Array<{ id: string; label: string }> = [];
  checkResults: Record<string, Record<string, { done: boolean; detail: Record<string, unknown>; updatedAt: string }>> = {};
  claimedPlates: string[] = [];
  artworkGrants: Array<{ id: string; accountId: string; placeId: string | null; artworkId: string | null }> = [];
  // The cards the signed-in account remembers (GET /cards), as the library answers them.
  accountCards: Array<Record<string, string | number | null>> = [];
  // Every /api/library request this page made, in order: `${method} ${path}`.
  requestLog: string[] = [];
  reports: Array<Record<string, any>> = [];
  // Pieces someone said are dark, newest first, as the reports route answers them.
  darkReports: Array<Record<string, any>> = [];
  /** What each piece's owner changed: looks and playlists (docs/owner-looks.md). */
  readonly ownerSets = new Map<string, { set: Record<string, any>; version: number; updatedAt: string | null }>();
  // Private links for the phone player: the live token of each artwork, as the library keeps it (by hash).
  links = new Map<string, { token: string; createdAt: string }>();
  // The daily check of each artwork, as the library answers it, what a browser needs to
  // prepare a version, and the versions it prepared (docs/card-daily-check.md).
  dailyChecks = new Map<string, Record<string, any>>();
  dailyEvidence = new Map<string, Record<string, any>>();
  dailyBuilds: Array<Record<string, any>> = [];
  // Every request the player made to /api/piece, in order: `${method} ${path}`, with what it sent.
  pieceLog: Array<{ method: string; path: string; search: string; authorization: string | null; body: any }> = [];
  nextId = 1;
  nextLinkNumber = 1;
  delayNextUpdate = false;
  delayedUpdateStarted: Promise<void> | null = null;
  private signalDelayedUpdateStarted: (() => void) | null = null;
  private delayedUpdateGate: Promise<void> | null = null;
  private releaseDelayedUpdate: (() => void) | null = null;
  forceNextConflict = false;
  projectReadFailures: number[] = [];
  projectListFailures: number[] = [];
  updateFailures: number[] = [];
  updateRequestIds: string[] = [];
  updateCount = 0;
  assetWriteCount = 0;
  // Share links: token -> official project id. A revoked token answers 404.
  shareTokens = new Map<string, string>();
  revokedShares = new Set<string>();
  shareCreates: string[] = [];
  redeemRequests: string[] = [];
  // Each number answers one artwork-list request with that failure status, then the list works again.
  artworkListFailures: number[] = [];
  // When set, /api/account/methods offers Google and the Google start signs this customer in.
  googleSignInAs: string | null = null;
  googleStarts: string[] = [];
  // When set, /api/account/methods offers an email code, and the code 123456 signs this account in.
  emailSignInAs: string | null = null;
  emailCodeRequests: string[] = [];
  assetRequestCount = 0;
  promotionBodies: Array<{ officialBaseRevision: number; draftBaseRevision: number }> = [];
  assetWriteFailures: number[] = [];
  assetReadFailures: number[] = [];
  assetWriteRequestIds: string[] = [];
  acceptedAssetRequests = new Map<string, { kind: string; value: Record<string, any> }>();
  loseNextAssetWriteResponse = false;
  private delayedAssetWriteGate: Promise<void> | null = null;
  private releaseDelayedAssetWrite: (() => void) | null = null;
  delayedAssetWriteStarted: Promise<void> | null = null;
  private signalDelayedAssetWriteStarted: (() => void) | null = null;
  private delayedAssetSuccessGate: Promise<void> | null = null;
  private releaseDelayedAssetSuccess: (() => void) | null = null;
  delayedAssetSuccessStarted: Promise<void> | null = null;
  private signalDelayedAssetSuccessStarted: (() => void) | null = null;
  private heldAssetReadsRemaining = 0;
  private delayedAssetReadGate: Promise<void> | null = null;
  private releaseDelayedAssetReads: (() => void) | null = null;
  delayedAssetReadsStarted: Promise<void> | null = null;
  private signalDelayedAssetReadsStarted: (() => void) | null = null;
  loseNextUpdateResponse = false;
  acceptedUpdateRequestIds = new Set<string>();
  signInNavigations: string[] = [];
  sessionProbeFailures = 0;
  accessRequired = false;
  accessGranted = true;
  delayNextCreate = false;
  delayedCreateStarted: Promise<void> | null = null;
  private signalDelayedCreateStarted: (() => void) | null = null;
  // The owner's welcome card opens by itself the first time a customer reaches Your pieces with a
  // piece. Almost every spec is about something else, so install() marks it seen for each
  // account in the fixture. A spec about the guide sets this to false before install().
  markOwnerGuideSeen = true;
  // The first-visit door on the bare address is for strangers; specs are not.
  markFrontDoorSeen = true;
  private delayedCreateGate: Promise<void> | null = null;
  private releaseDelayedCreate: (() => void) | null = null;
  delayedReadStarted: Promise<void> | null = null;
  private delayedReadId = '';
  private signalDelayedReadStarted: (() => void) | null = null;
  private delayedReadGate: Promise<void> | null = null;
  private releaseDelayedRead: (() => void) | null = null;

  constructor(role: Role = 'worker', email = role === 'owner' ? 'owner@example.test' : 'worker@example.test') {
    this.role = role;
    this.email = email;
    const initialRole = role || 'worker';
    const username = email.split('@')[0];
    this.username = role ? username : null;
    this.accounts.set(username, {
      id: `account-${username}`,
      username,
      displayName: email,
      role: initialRole,
      status: 'active',
      mustChangePassword: false,
      password: 'temporary-password',
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-01T00:00:00.000Z',
    });
  }

  seed(title: string, options: { archived?: boolean; revisions?: PortableProject[] } = {}) {
    const id = `remote-${this.nextId++}`;
    const documents = options.revisions || [portable(title)];
    const createdAt = '2026-08-01T01:00:00.000Z';
    const revisions = documents.map((document, index) => ({
      revision: index + 1,
      archived: options.archived === true,
      createdAt: `2026-08-01T0${index + 1}:00:00.000Z`,
      editor: this.email,
      document: structuredClone(document),
    }));
    const document = structuredClone(documents.at(-1)!);
    const project: StoredProject = {
      id,
      title,
      archived: options.archived === true,
      revision: revisions.length,
      createdAt,
      updatedAt: revisions.at(-1)!.createdAt,
      createdBy: this.email,
      lastEditor: this.email,
      document,
      revisions,
    };
    this.projects.set(id, project);
    return project;
  }

  addAccount(username: string, role: 'owner' | 'worker' | 'customer', options: { displayName?: string; status?: 'active' | 'disabled'; password?: string; mustChangePassword?: boolean } = {}) {
    const account = {
      id: `account-${username}`,
      username,
      displayName: options.displayName || `${username} display`,
      role,
      status: options.status || 'active',
      mustChangePassword: options.mustChangePassword ?? true,
      password: options.password || 'temporary-password',
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-01T00:00:00.000Z',
    } as const;
    this.accounts.set(username, { ...account });
    return this.accounts.get(username)!;
  }

  seedAccountCard(card: { cardId: string; name?: string | null; hostname?: string | null; address?: string | null }) {
    const row = {
      name: null, hostname: null, address: null, firmwareVersion: null, buildNumber: null, projectId: null, projectTitle: null,
      lastSeenAt: '2026-12-11T00:00:00.000Z', ...card,
    };
    this.accountCards.push(row);
    return row;
  }

  seedPlace(name: string) {
    const place = { id: `place-${this.nextId++}`, name };
    this.places.set(place.id, place);
    return place;
  }

  seedScene(placeId: string, name: string, payload: StoredScene['payload']) {
    const scene: StoredScene = { id: `scene-${this.nextId++}`, placeId, name, payload: structuredClone(payload), updatedAt: '2026-12-14T00:00:00.000Z' };
    this.scenes.set(scene.id, scene);
    return scene;
  }

  seedArtwork(options: { name: string; placeId: string; projectId: string } & Partial<StoredArtwork>) {
    const artwork: StoredArtwork = {
      position: 0, cardId: null, cardHostname: null, cardAddress: null, publishedRevision: null, installedRevision: null, seenAt: null,
      id: `artwork-${this.nextId++}`, ...options,
    };
    this.artworks.set(artwork.id, artwork);
    return artwork;
  }

  addDarkReport(sent: Record<string, any>) {
    const { photo, email, ...rest } = sent;
    const report = {
      id: `dark-${this.nextId++}`, saw: 'dark', answered: null, restarted: false, brownouts: 0, note: null, createdAt: '2026-12-22T10:40:00.000Z',
      seenAt: null, resolvedAt: null, replyEmail: email ?? null, hasPhoto: Boolean(photo), ...rest,
    };
    this.darkReports.unshift(report);
    return report;
  }

  grantArtworks(username: string, target: { placeId: string } | { artworkId: string }) {
    const grant = {
      id: `grant-${this.nextId++}`,
      accountId: this.accounts.get(username)!.id,
      placeId: 'placeId' in target ? target.placeId : null,
      artworkId: 'artworkId' in target ? target.artworkId : null,
    };
    this.artworkGrants.push(grant);
    return grant;
  }

  private artworkAnswer(artwork: StoredArtwork) {
    const project = this.projects.get(artwork.projectId);
    return {
      ...artwork,
      projectTitle: project?.title ?? null,
      publishedAt: artwork.publishedRevision ? '2026-12-10T00:00:00.000Z' : null,
      installedAt: artwork.installedRevision ? '2026-12-10T00:00:00.000Z' : null,
      firmwareVersion: null,
      buildNumber: null,
      latestRevision: project?.revision ?? null,
      dailyCheck: structuredClone(this.dailyChecks.get(artwork.id) ?? { on: false }),
    };
  }

  private visibleArtworks(account: { id: string; role: string } | null | undefined) {
    const all = [...this.artworks.values()];
    if (account?.role === 'owner' || account?.role === 'worker' || !account) return all;
    return all.filter(artwork => this.artworkGrants.some(grant => grant.accountId === account.id
      && (grant.artworkId === artwork.id || grant.placeId === artwork.placeId)));
  }

  assignCustomer(username: string, official: StoredProject) {
    const customer = this.accounts.get(username)!;
    const draft = this.seed(official.title, { revisions: [structuredClone(official.document)] });
    draft.draftOfProjectId = official.id;
    draft.draftOwnerAccountId = customer.id;
    draft.officialTitle = official.title;
    const assigned = this.assignments.get(customer.id) || new Set<string>();
    assigned.add(official.id);
    this.assignments.set(customer.id, assigned);
    return draft;
  }

  seedAsset(kind: string, value: Record<string, any>) {
    const current = this.assets.get(kind);
    const revision = (current?.revision || 0) + 1;
    const stored = {
      kind,
      revision,
      value: structuredClone(value),
      revisions: [
        ...(current?.revisions || []),
        {
          revision,
          createdAt: `2026-08-01T${String(revision).padStart(2, '0')}:15:00.000Z`,
          editor: 'other-worker@example.test',
          value: structuredClone(value),
        },
      ],
    };
    this.assets.set(kind, stored);
    return stored;
  }

  assetResponse(asset: StoredAsset) {
    const head = asset.revisions.at(-1)!;
    return {
      kind: asset.kind,
      revision: asset.revision,
      hash: `fixture-${asset.kind}-${asset.revision}`,
      bytes: JSON.stringify(asset.value).length,
      updatedAt: head.createdAt,
      lastEditor: head.editor,
      value: structuredClone(asset.value),
    };
  }

  holdNextAssetWrite() {
    this.delayedAssetWriteStarted = new Promise(resolve => { this.signalDelayedAssetWriteStarted = resolve; });
    this.delayedAssetWriteGate = new Promise<void>(resolve => { this.releaseDelayedAssetWrite = resolve; });
  }

  releaseAssetWrite() {
    this.releaseDelayedAssetWrite?.();
    this.releaseDelayedAssetWrite = null;
  }

  holdNextAssetSuccessResponse() {
    this.delayedAssetSuccessStarted = new Promise(resolve => { this.signalDelayedAssetSuccessStarted = resolve; });
    this.delayedAssetSuccessGate = new Promise<void>(resolve => { this.releaseDelayedAssetSuccess = resolve; });
  }

  releaseAssetSuccessResponse() {
    this.releaseDelayedAssetSuccess?.();
    this.releaseDelayedAssetSuccess = null;
  }

  holdNextAssetLoad() {
    this.heldAssetReadsRemaining = 2;
    this.delayedAssetReadsStarted = new Promise(resolve => { this.signalDelayedAssetReadsStarted = resolve; });
    this.delayedAssetReadGate = new Promise<void>(resolve => { this.releaseDelayedAssetReads = resolve; });
  }

  releaseAssetReads() {
    this.releaseDelayedAssetReads?.();
    this.releaseDelayedAssetReads = null;
  }

  holdNextUpdate() {
    this.delayNextUpdate = true;
    this.delayedUpdateStarted = new Promise(resolve => { this.signalDelayedUpdateStarted = resolve; });
    this.delayedUpdateGate = new Promise<void>(resolve => { this.releaseDelayedUpdate = resolve; });
  }

  releaseUpdate() {
    this.releaseDelayedUpdate?.();
    this.releaseDelayedUpdate = null;
  }

  holdNextCreate() {
    this.delayNextCreate = true;
    this.delayedCreateStarted = new Promise(resolve => { this.signalDelayedCreateStarted = resolve; });
    this.delayedCreateGate = new Promise<void>(resolve => { this.releaseDelayedCreate = resolve; });
  }

  releaseCreate() {
    this.releaseDelayedCreate?.();
    this.releaseDelayedCreate = null;
  }

  holdRead(id: string) {
    this.delayedReadId = id;
    this.delayedReadStarted = new Promise(resolve => { this.signalDelayedReadStarted = resolve; });
    this.delayedReadGate = new Promise<void>(resolve => { this.releaseDelayedRead = resolve; });
  }

  releaseRead() {
    this.releaseDelayedRead?.();
    this.releaseDelayedRead = null;
  }

  requireAccessSignIn() {
    this.accessRequired = true;
    this.accessGranted = false;
  }

  // A fake 43-character token for tests: never a real one.
  nextLinkToken() {
    return `fixture-link-${String(this.nextLinkNumber++).padStart(4, '0')}`.padEnd(43, 'x');
  }

  // What the phone player asks the website, answered from the same records. The
  // token in an Authorization header picks one artwork and nothing else.
  async installPiece(page: Page) {
    await page.route('https://led.mandalacodes.com/api/piece/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'Authorization, Content-Type' };
      const fulfill = (status: number, body: unknown) => route.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(body) });
      if (request.method() === 'OPTIONS') { await route.fulfill({ status: 204, headers }); return; }
      const authorization = request.headers().authorization ?? null;
      this.pieceLog.push({ method: request.method(), path: url.pathname, search: url.search, authorization, body: request.postData() ? request.postDataJSON() : null });
      const token = /^Bearer (.+)$/.exec(authorization || '')?.[1];
      const entry = [...this.links.entries()].find(([, link]) => link.token === token);
      const target = entry ? this.artworks.get(entry[0]) : undefined;
      if (!target) {
        await fulfill(404, { error: { code: 'not_found', message: 'This private link no longer works. Ask the maker for a new one.' } });
        return;
      }
      if (target.publishedRevision === null) {
        await fulfill(409, { error: { code: 'nothing_published', message: 'No version has been sent for this piece yet.' } });
        return;
      }
      const project = this.projects.get(target.projectId);
      if (url.pathname === '/api/piece/version') {
        const answer = this.artworkAnswer(target);
        await fulfill(200, { artwork: { artworkId: answer.id, registryCode: answer.registryCode ?? null, name: answer.name, publishedRevision: answer.publishedRevision, publishedAt: answer.publishedAt, installedRevision: answer.installedRevision } });
        return;
      }
      if (url.pathname === '/api/piece/project') {
        const stored = project?.revisions.find(item => item.revision === target.publishedRevision);
        await fulfill(200, { artwork: this.artworkAnswer(target), project: structuredClone(stored!.document) });
        return;
      }
      if (url.pathname === '/api/piece/report') {
        const body = request.postDataJSON();
        target.installedRevision = body.revision;
        if (body.hostname) target.cardHostname = body.hostname;
        if (body.address) target.cardAddress = body.address;
        target.seenAt = '2026-12-15T11:00:00.000Z';
        this.reports.push({ artworkId: target.id, via: 'piece', ...body });
        await fulfill(200, { artwork: this.artworkAnswer(target) });
        return;
      }
      await fulfill(404, { error: { code: 'not_found', message: 'The requested route was not found.' } });
    });
  }

  async install(page: Page) {
    if (this.markFrontDoorSeen) {
      await page.addInitScript(key => { try { window.localStorage.setItem(key, '1'); } catch { /* no storage */ } }, FRONT_DOOR_SEEN_KEY);
    }
    if (this.markOwnerGuideSeen) {
      const keys = [...this.accounts.keys()].map(username => ownerGuideSeenKey({ username })).filter(Boolean);
      await page.addInitScript(seen => { for (const key of seen) window.localStorage.setItem(key, '1'); }, keys);
    }
    await page.route('**/api/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname.startsWith('/api/account/')) {
        const accountPath = url.pathname.slice('/api/account/'.length);
        const method = request.method();
        if (accountPath === 'session' && method === 'GET') {
          const account = this.username ? this.accounts.get(this.username) : null;
          if (!account || account.status !== 'active') {
            await json(route, { error: { code: 'unauthenticated', message: 'Authentication is required.' } }, 401);
            return;
          }
          await json(route, { session: {
            username: account.username,
            displayName: account.displayName,
            role: account.role,
            mustChangePassword: account.mustChangePassword,
          } });
          return;
        }
        if (accountPath === 'methods' && method === 'GET' && (this.googleSignInAs || this.emailSignInAs)) {
          await json(route, { enabled: true, google: Boolean(this.googleSignInAs), email: Boolean(this.emailSignInAs) });
          return;
        }
        if (accountPath === 'email/start' && method === 'POST' && this.emailSignInAs) {
          this.emailCodeRequests.push(String(request.postDataJSON()?.email || ''));
          await json(route, { accepted: true });
          return;
        }
        if (accountPath === 'email/verify' && method === 'POST' && this.emailSignInAs) {
          const guest = this.accounts.get(this.emailSignInAs)!;
          if (String(request.postDataJSON()?.code) !== '123456') {
            await json(route, { error: { code: 'invalid_code', message: 'That code is not valid.' } }, 401);
            return;
          }
          this.username = guest.username;
          this.role = guest.role;
          this.email = guest.displayName;
          await json(route, { session: { username: guest.username, displayName: guest.displayName, role: guest.role, mustChangePassword: false } });
          return;
        }
        if (accountPath === 'google/start' && method === 'GET' && this.googleSignInAs) {
          this.googleStarts.push(url.search);
          const guest = this.accounts.get(this.googleSignInAs)!;
          this.username = guest.username;
          this.role = guest.role;
          this.email = guest.displayName;
          await route.fulfill({ status: 302, headers: { location: '/?lwSignIn=success', 'cache-control': 'no-store' } });
          return;
        }
        if (accountPath === 'login' && method === 'POST') {
          const body = request.postDataJSON();
          const account = this.accounts.get(String(body.username || '').toLowerCase());
          if (!account || account.status !== 'active' || account.password !== body.password) {
            await json(route, { error: { code: 'invalid_credentials', message: 'Invalid username or password.' } }, 401);
            return;
          }
          this.username = account.username;
          this.role = account.role;
          this.email = account.displayName;
          await json(route, { session: {
            username: account.username,
            displayName: account.displayName,
            role: account.role,
            mustChangePassword: account.mustChangePassword,
          } });
          return;
        }
        if (accountPath === 'password' && method === 'POST') {
          const account = this.username ? this.accounts.get(this.username) : null;
          if (!account) {
            await json(route, { error: { code: 'unauthenticated', message: 'Authentication is required.' } }, 401);
            return;
          }
          account.password = request.postDataJSON().password;
          account.mustChangePassword = false;
          await json(route, { session: {
            username: account.username,
            displayName: account.displayName,
            role: account.role,
            mustChangePassword: false,
          } });
          return;
        }
        if (accountPath === 'logout' && method === 'POST') {
          this.username = null;
          this.role = null;
          await json(route, { loggedOut: true });
          return;
        }
        await json(route, { error: { code: 'not_found', message: 'Account route not found.' } }, 404);
        return;
      }
      const segments = url.pathname.slice('/api/library/'.length).split('/').filter(Boolean);
      const method = request.method();
      this.requestLog.push(`${method} /${segments.join('/')}`);
      if (segments[0] === 'assets' && segments.length === 2) this.assetRequestCount += 1;

      if (segments[0] === 'login' && method === 'GET' && request.isNavigationRequest()) {
        const returnTo = url.searchParams.get('returnTo') || '/';
        this.signInNavigations.push(returnTo);
        this.accessGranted = true;
        if (!this.username) this.role = 'worker';
        const response = await handleLibraryRequest({
          request: new Request(request.url()),
          identity: { email: this.email, role: this.role || 'worker', subject: 'fixture-access-subject' },
          store: null,
        });
        await fulfillResponse(route, response);
        return;
      }

      if (this.accessRequired && !this.accessGranted) {
        await route.fulfill({
          status: 302,
          headers: { location: 'https://team.cloudflareaccess.com/cdn-cgi/access/login/lightweaver' },
          body: '',
        });
        return;
      }

      const currentAccount = this.username ? this.accounts.get(this.username) : null;
      if (currentAccount?.mustChangePassword && segments[0] !== 'session') {
        await json(route, {
          error: {
            code: 'password_change_required',
            message: 'Change the temporary password before using the library.',
          },
        }, 403);
        return;
      }

      if (segments[0] === 'projects' && segments[2] === 'share' && segments.length === 3 && method === 'POST') {
        const official = this.projects.get(segments[1]);
        if (!official || official.draftOfProjectId) {
          await json(route, { error: { code: 'not_found', message: 'Project not found.' } }, 404);
          return;
        }
        if (this.role === 'customer') {
          await json(route, { error: { code: 'forbidden', message: 'Only owners and workers may share projects.' } }, 403);
          return;
        }
        const token = `${this.shareTokens.size}`.padStart(43, 'S');
        this.shareTokens.set(token, official.id);
        this.shareCreates.push(official.id);
        await json(route, {
          share: {
            id: `share-${this.shareTokens.size}`,
            projectId: official.id,
            revision: official.revision,
            createdBy: this.email,
            createdAt: '2026-12-02T00:00:00.000Z',
            expiresAt: '2027-01-01T00:00:00.000Z',
            revokedAt: null,
            redeemCount: 0,
            status: 'active',
          },
          url: `${url.origin}/?share=${token}`,
        }, 201);
        return;
      }
      if (segments[0] === 'projects' && segments[2] === 'shares' && segments.length === 4 && method === 'DELETE') {
        const token = [...this.shareTokens.keys()].find((_, index) => `share-${index + 1}` === segments[3]);
        if (token) this.revokedShares.add(token);
        await json(route, { share: {
          id: segments[3], projectId: segments[1], revision: 1, createdBy: this.email,
          createdAt: '2026-12-02T00:00:00.000Z', expiresAt: '2027-01-01T00:00:00.000Z',
          revokedAt: '2026-12-02T01:00:00.000Z', redeemCount: 0, status: 'revoked',
        } });
        return;
      }
      if (segments[0] === 'shares' && segments[2] === 'redeem' && segments.length === 3 && method === 'POST') {
        const redeemer = this.username ? this.accounts.get(this.username) : null;
        if (!redeemer) {
          await json(route, { error: { code: 'unauthenticated', message: 'Authentication is required.' } }, 401);
          return;
        }
        this.redeemRequests.push(segments[1]);
        const officialId = this.shareTokens.get(segments[1]);
        if (redeemer.role !== 'customer') {
          await json(route, { error: { code: 'forbidden', message: 'Sign in with your own Google account to open a shared copy.' } }, 403);
          return;
        }
        if (!officialId || this.revokedShares.has(segments[1])) {
          await json(route, { error: { code: 'share_unavailable', message: 'This share link is not available.' } }, 404);
          return;
        }
        const official = this.projects.get(officialId)!;
        let copy = [...this.projects.values()].find(project => project.draftOfProjectId === officialId && project.draftOwnerAccountId === redeemer.id);
        const created = !copy;
        if (!copy) {
          copy = this.assignCustomer(redeemer.username, official);
          copy.document = { ...structuredClone(official.document), id: `lwproj-copy-${copy.id}` };
          copy.revisions[0].document = structuredClone(copy.document);
          delete (copy.document as { cardBinding?: unknown }).cardBinding;
        }
        const { draftOfProjectId, draftOwnerAccountId, officialTitle, createdBy, lastEditor, ...visible } = metadata(copy);
        await json(route, { project: visible }, created ? 201 : 200);
        return;
      }

      const publicAccount = (account: NonNullable<ReturnType<typeof this.accounts.get>>) => ({
        id: account.id,
        username: account.username,
        displayName: account.displayName,
        role: account.role,
        status: account.status,
        mustChangePassword: account.mustChangePassword,
        createdAt: account.createdAt,
        updatedAt: account.updatedAt,
      });

      if (segments[0] === 'accounts') {
        if (segments[1] === 'bootstrap' && method === 'POST' && this.role === 'owner' && !this.username) {
          const body = request.postDataJSON();
          const created = {
            id: `account-${body.username}`,
            username: body.username,
            displayName: body.displayName,
            role: 'owner' as const,
            status: 'active' as const,
            mustChangePassword: true,
            password: body.temporaryPassword,
            createdAt: '2026-08-01T00:00:00.000Z',
            updatedAt: '2026-08-01T00:00:00.000Z',
          };
          this.accounts.set(created.username, created);
          await json(route, { account: publicAccount(created) }, 201);
          return;
        }
        const actor = this.username ? this.accounts.get(this.username) : null;
        if (!actor) {
          await json(route, { error: { code: 'unauthenticated', message: 'Authentication is required.' } }, 401);
          return;
        }
        if (actor.role !== 'owner') {
          await json(route, { error: { code: 'forbidden', message: 'Only a native owner may manage accounts.' } }, 403);
          return;
        }
        if (segments.length === 1 && method === 'GET') {
          await json(route, { accounts: [...this.accounts.values()].map(publicAccount) });
          return;
        }
        if (segments.length === 1 && method === 'POST') {
          const body = request.postDataJSON();
          const created = {
            id: `account-${body.username}`,
            username: body.username,
            displayName: body.displayName,
            role: body.role as 'worker' | 'customer',
            status: 'active' as const,
            mustChangePassword: true,
            password: body.temporaryPassword,
            createdAt: '2026-08-01T00:00:00.000Z',
            updatedAt: '2026-08-01T00:00:00.000Z',
          };
          this.accounts.set(created.username, created);
          await json(route, { account: publicAccount(created) }, 201);
          return;
        }
        const target = [...this.accounts.values()].find(account => account.id === segments[1]);
        if (!target) {
          await json(route, { error: { code: 'account_not_found', message: 'Account not found.' } }, 404);
          return;
        }
        if (segments[2] === 'artwork-access') {
          if (actor.role !== 'owner') {
            await json(route, { error: { code: 'forbidden', message: 'Only an owner may change who sees artworks.' } }, 403);
            return;
          }
          const grants = this.artworkGrants.filter(grant => grant.accountId === target.id);
          if (segments.length === 3 && method === 'GET') {
            await json(route, { grants: grants.map(({ id, placeId, artworkId }) => ({ id, placeId, artworkId, createdAt: '2026-12-10T00:00:00.000Z' })) });
            return;
          }
          if (segments.length === 3 && method === 'POST') {
            const body = request.postDataJSON();
            const existing = grants.find(grant => grant.placeId === (body.placeId ?? null) && grant.artworkId === (body.artworkId ?? null));
            const grant = existing || this.grantArtworks(target.username, body.placeId ? { placeId: body.placeId } : { artworkId: body.artworkId });
            await json(route, { grant: { id: grant.id, placeId: grant.placeId, artworkId: grant.artworkId, createdAt: '2026-12-10T00:00:00.000Z' } }, existing ? 200 : 201);
            return;
          }
          if (segments.length === 4 && method === 'DELETE') {
            this.artworkGrants = this.artworkGrants.filter(grant => grant.id !== segments[3]);
            await json(route, { deleted: true });
            return;
          }
        }
        if (segments[2] === 'assignments' && segments.length === 3 && method === 'GET') {
          const projectIds = this.assignments.get(target.id) || new Set();
          await json(route, { assignments: [...projectIds].map(projectId => {
            const official = this.projects.get(projectId)!;
            const draft = [...this.projects.values()].find(project => project.draftOfProjectId === projectId && project.draftOwnerAccountId === target.id)!;
            return { customerId: target.id, projectId, draftProjectId: draft.id, assignedAt: '2026-08-01T00:00:00.000Z', project: metadata(draft), official };
          }) });
          return;
        }
        if (segments[2] === 'assignments' && segments.length === 3 && method === 'POST') {
          const official = this.projects.get(request.postDataJSON().projectId);
          if (!official || target.role !== 'customer' || target.status !== 'active') {
            await json(route, { error: { code: 'invalid_assignment', message: 'Assignments require an active customer and official project.' } }, 400);
            return;
          }
          let draft = [...this.projects.values()].find(project => project.draftOfProjectId === official.id && project.draftOwnerAccountId === target.id);
          if (!draft) draft = this.assignCustomer(target.username, official);
          const assignment = { customerId: target.id, projectId: official.id, draftProjectId: draft.id, assignedAt: '2026-08-01T00:00:00.000Z', project: metadata(draft) };
          await json(route, { assignment }, 201);
          return;
        }
        if (segments[2] === 'assignments' && segments.length === 4 && method === 'DELETE') {
          this.assignments.get(target.id)?.delete(segments[3]);
          await json(route, { unassigned: true });
          return;
        }
        if (segments.length === 3 && method === 'POST') {
          const body = request.postDataJSON();
          if (segments[2] === 'reset') {
            if (target.id === actor.id) {
              await json(route, { error: { code: 'use_change_password', message: 'Use Change Password for your own account.' } }, 409);
              return;
            }
            target.password = body.temporaryPassword;
            target.mustChangePassword = true;
            if (this.username === target.username) {
              this.username = null;
              this.role = null;
            }
          } else if (segments[2] === 'status') {
            if (target.username === actor.username && body.status === 'disabled') {
              await json(route, { error: { code: 'last_owner_required', message: 'At least one active owner is required.' } }, 409);
              return;
            }
            target.status = body.status;
          } else if (segments[2] === 'role') {
            if (target.username === actor.username && body.role !== 'owner') {
              await json(route, { error: { code: 'last_owner_required', message: 'At least one active owner is required.' } }, 409);
              return;
            }
            target.role = body.role;
          }
          await json(route, { account: publicAccount(target) });
          return;
        }
      }

      if (segments[0] === 'session' && method === 'GET' && this.sessionProbeFailures > 0) {
        this.sessionProbeFailures -= 1;
        await route.abort('failed');
        return;
      }

      if (!this.role) {
        await json(route, { error: { code: 'unauthenticated', message: 'Authentication is required.', requestId: 'fixture-401' } }, 401);
        return;
      }
      if (segments[0] === 'session' && method === 'GET') {
        const account = this.username ? this.accounts.get(this.username) : null;
        await json(route, { session: account ? {
          username: account.username,
          displayName: account.displayName,
          role: account.role,
          mustChangePassword: account.mustChangePassword,
        } : { email: this.email, role: this.role } });
        return;
      }
      if (segments[0] === 'assets' && segments.length === 2) {
        if (this.role === 'customer') {
          await json(route, { error: { code: 'forbidden', message: 'Customers cannot access workspace assets.' } }, 403);
          return;
        }
        const kind = segments[1];
        if (method === 'GET') {
          const failure = this.assetReadFailures.shift();
          if (failure) {
            await json(route, { error: { code: `fixture_asset_read_${failure}`, message: `Fixture asset read failure ${failure}.`, requestId: `fixture-asset-read-${failure}` } }, failure);
            return;
          }
          const asset = this.assets.get(kind);
          if (this.heldAssetReadsRemaining > 0) {
            this.heldAssetReadsRemaining -= 1;
            if (this.heldAssetReadsRemaining === 0) this.signalDelayedAssetReadsStarted?.();
            await this.delayedAssetReadGate;
          }
          if (!asset) {
            await json(route, { error: { code: 'not_found', message: 'Workspace asset not found.', requestId: 'fixture-asset-404' } }, 404);
            return;
          }
          await json(route, { asset: this.assetResponse(asset) });
          return;
        }
        if (method === 'PUT') {
          this.assetWriteCount += 1;
          const requestId = request.headers()['x-lightweaver-request'] || '';
          this.assetWriteRequestIds.push(requestId);
          const accepted = this.acceptedAssetRequests.get(requestId);
          if (accepted) {
            await json(route, { error: { code: 'idempotency_conflict', message: 'The asset request was already accepted.', requestId: 'fixture-asset-idempotency' } }, 409);
            return;
          }
          const failure = this.assetWriteFailures.shift();
          if (failure) {
            await json(route, { error: { code: `fixture_${failure}`, message: `Fixture asset failure ${failure}.`, requestId: `fixture-asset-${failure}` } }, failure);
            return;
          }
          const body = request.postDataJSON();
          if (this.delayedAssetWriteGate) {
            this.signalDelayedAssetWriteStarted?.();
            await this.delayedAssetWriteGate;
            this.delayedAssetWriteGate = null;
          }
          const asset = this.assets.get(kind);
          if (body.baseRevision !== (asset?.revision || 0)) {
            await json(route, { error: { code: 'revision_conflict', message: 'The workspace asset changed online.', requestId: 'fixture-asset-409' } }, 409);
            return;
          }
          const updated = this.seedAsset(kind, body.value);
          updated.revisions[updated.revisions.length - 1].editor = this.email;
          this.acceptedAssetRequests.set(requestId, { kind, value: structuredClone(body.value) });
          if (this.delayedAssetSuccessGate) {
            this.signalDelayedAssetSuccessStarted?.();
            await this.delayedAssetSuccessGate;
            this.delayedAssetSuccessGate = null;
          }
          if (this.loseNextAssetWriteResponse) {
            this.loseNextAssetWriteResponse = false;
            await route.abort('failed');
            return;
          }
          await json(route, { asset: this.assetResponse(updated) });
          return;
        }
      }
      if (segments[0] === 'projects' && segments.length === 1 && method === 'GET') {
        const failure = this.projectListFailures.shift();
        if (failure) {
          await json(route, { error: { code: `fixture_project_list_${failure}`, message: `Fixture project list failure ${failure}.` } }, failure);
          return;
        }
        const archived = url.searchParams.get('state') === 'archived';
        const actor = this.username ? this.accounts.get(this.username) : null;
        const visible = [...this.projects.values()].filter(item => {
          if (item.archived !== archived) return false;
          if (actor?.role === 'customer') return item.draftOwnerAccountId === actor.id && this.assignments.get(actor.id)?.has(item.draftOfProjectId || '');
          return !item.draftOfProjectId;
        });
        await json(route, { projects: visible.map(item => {
          const value = metadata(item);
          if (actor?.role === 'customer') {
            delete value.createdBy;
            delete value.lastEditor;
          }
          return value;
        }) });
        return;
      }
      if (segments[0] === 'projects' && segments.length === 1 && method === 'POST') {
        if (this.role === 'customer') {
          await json(route, { error: { code: 'forbidden', message: 'Customers cannot create shared projects.' } }, 403);
          return;
        }
        const body = request.postDataJSON();
        if (this.delayNextCreate) {
          this.delayNextCreate = false;
          this.signalDelayedCreateStarted?.();
          await this.delayedCreateGate;
        }
        const project = this.seed(body.title, { revisions: [body.project] });
        await json(route, { project: metadata(project) }, 201);
        return;
      }
      if (segments[0] === 'projects' && segments.length === 2) {
        const project = this.projects.get(segments[1]);
        if (!project) {
          await json(route, { error: { code: 'not_found', message: 'Project not found.', requestId: 'fixture-404' } }, 404);
          return;
        }
        if (method === 'GET') {
          const actor = this.username ? this.accounts.get(this.username) : null;
          if (actor?.role === 'customer' && (project.draftOwnerAccountId !== actor.id || !this.assignments.get(actor.id)?.has(project.draftOfProjectId || ''))) {
            await json(route, { error: { code: 'not_found', message: 'Project not found.' } }, 404);
            return;
          }
          const failure = this.projectReadFailures.shift();
          if (failure) {
            await json(route, { error: { code: `fixture_${failure}`, message: `Fixture read failure ${failure}.`, requestId: `fixture-read-${failure}` } }, failure);
            return;
          }
          if (this.delayedReadId === project.id) {
            this.delayedReadId = '';
            this.signalDelayedReadStarted?.();
            await this.delayedReadGate;
          }
          await json(route, { project: { ...metadata(project), document: structuredClone(project.document) } });
          return;
        }
        if (method === 'DELETE') {
          if (this.role !== 'owner') {
            await json(route, { error: { code: 'forbidden', message: 'Only the owner may delete projects.', requestId: 'fixture-403' } }, 403);
            return;
          }
          this.projects.delete(project.id);
          await json(route, { deleted: true });
          return;
        }
        if (method === 'PUT') {
          const actor = this.username ? this.accounts.get(this.username) : null;
          if (actor?.role === 'customer' && (project.draftOwnerAccountId !== actor.id || !this.assignments.get(actor.id)?.has(project.draftOfProjectId || ''))) {
            await json(route, { error: { code: 'forbidden', message: 'Customers may update only their assigned draft.' } }, 403);
            return;
          }
          this.updateCount += 1;
          const updateRequestId = request.headers()['x-lightweaver-request'] || '';
          this.updateRequestIds.push(updateRequestId);
          const body = request.postDataJSON();
          if (this.acceptedUpdateRequestIds.has(updateRequestId)) {
            await json(route, { error: { code: 'idempotency_conflict', message: 'The idempotency key was already accepted.', requestId: 'fixture-idempotency' } }, 409);
            return;
          }
          const failure = this.updateFailures.shift();
          if (failure) {
            await json(route, { error: { code: `fixture_${failure}`, message: `Fixture failure ${failure}.`, requestId: `fixture-${failure}` } }, failure);
            return;
          }
          if (this.forceNextConflict) {
            this.forceNextConflict = false;
            project.revision += 1;
            project.title = 'Latest online version';
            project.document = portable('Latest online version', project.document.id);
            project.updatedAt = '2026-08-01T08:00:00.000Z';
            project.revisions.push({
              revision: project.revision,
              archived: project.archived,
              createdAt: project.updatedAt,
              editor: 'other-worker@example.test',
              document: structuredClone(project.document),
            });
            await json(route, { error: { code: 'revision_conflict', message: 'The project changed online.', requestId: 'fixture-409' } }, 409);
            return;
          }
          if (body.baseRevision !== project.revision) {
            await json(route, { error: { code: 'revision_conflict', message: 'The project changed online.', requestId: 'fixture-stale' } }, 409);
            return;
          }
          if (this.delayNextUpdate) {
            this.delayNextUpdate = false;
            this.signalDelayedUpdateStarted?.();
            await this.delayedUpdateGate;
            if (body.baseRevision !== project.revision) {
              await json(route, { error: { code: 'revision_conflict', message: 'The project changed online.', requestId: 'fixture-delayed-stale' } }, 409);
              return;
            }
          }
          project.revision += 1;
          project.title = body.title ?? project.title;
          project.document = structuredClone(body.project);
          project.updatedAt = `2026-08-01T${String(project.revision).padStart(2, '0')}:00:00.000Z`;
          project.lastEditor = this.email;
          project.revisions.push({
            revision: project.revision,
            archived: project.archived,
            createdAt: project.updatedAt,
            editor: this.email,
            document: structuredClone(project.document),
          });
          this.acceptedUpdateRequestIds.add(updateRequestId);
          if (this.loseNextUpdateResponse) {
            this.loseNextUpdateResponse = false;
            await route.abort('failed');
            return;
          }
          await json(route, { project: metadata(project) });
          return;
        }
      }

      const project = this.projects.get(segments[1]);
      if (segments[0] === 'projects' && project && segments[2] === 'drafts' && method === 'GET') {
        if (this.role !== 'owner') {
          await json(route, { error: { code: 'forbidden', message: 'Only owners may review customer drafts.' } }, 403);
          return;
        }
        await json(route, { drafts: [...this.projects.values()].filter(item => item.draftOfProjectId === project.id).map(metadata) });
        return;
      }
      if (segments[0] === 'projects' && project?.draftOfProjectId && segments[2] === 'promote' && method === 'POST') {
        if (this.role !== 'owner') {
          await json(route, { error: { code: 'forbidden', message: 'Only owners may promote customer drafts.' } }, 403);
          return;
        }
        const body = request.postDataJSON();
        this.promotionBodies.push(body);
        const official = this.projects.get(project.draftOfProjectId)!;
        if (body.officialBaseRevision !== official.revision || body.draftBaseRevision !== project.revision) {
          await json(route, { error: { code: 'revision_conflict', message: 'The library record changed since it was opened.' } }, 409);
          return;
        }
        official.revision += 1;
        official.document = structuredClone(project.document);
        official.updatedAt = `2026-08-01T${String(official.revision).padStart(2, '0')}:55:00.000Z`;
        official.revisions.push({ revision: official.revision, archived: false, createdAt: official.updatedAt, editor: this.email, document: structuredClone(official.document) });
        await json(route, { project: metadata(official) });
        return;
      }
      if (segments[0] === 'projects' && project && segments[2] === 'duplicate' && method === 'POST') {
        if (this.role === 'customer') {
          await json(route, { error: { code: 'forbidden', message: 'Customers cannot duplicate projects.' } }, 403);
          return;
        }
        const body = request.postDataJSON();
        const title = body.title || `${project.title} Copy`;
        const duplicate = this.seed(title, { revisions: [{ ...structuredClone(project.document), id: `lwproj-copy-${this.nextId}`, name: title }] });
        await json(route, { project: metadata(duplicate) }, 201);
        return;
      }
      if (segments[0] === 'projects' && project && ['archive', 'unarchive'].includes(segments[2]) && method === 'POST') {
        if (this.role === 'customer') {
          await json(route, { error: { code: 'forbidden', message: 'Customers cannot archive projects.' } }, 403);
          return;
        }
        project.archived = segments[2] === 'archive';
        project.revision += 1;
        project.updatedAt = `2026-08-01T${String(project.revision).padStart(2, '0')}:30:00.000Z`;
        project.revisions.push({
          revision: project.revision,
          archived: project.archived,
          createdAt: project.updatedAt,
          editor: this.email,
          document: structuredClone(project.document),
        });
        await json(route, { project: metadata(project) });
        return;
      }
      if (segments[0] === 'projects' && project && segments[2] === 'revisions' && segments.length === 3 && method === 'GET') {
        await json(route, { revisions: project.revisions.slice().reverse().map(item => ({
          revision: item.revision,
          archived: item.archived,
          createdAt: item.createdAt,
          ...(this.role === 'customer' ? {} : { editor: item.editor }),
        })) });
        return;
      }
      if (segments[0] === 'projects' && project && segments[2] === 'revisions' && segments[4] === 'restore' && method === 'POST') {
        if (currentAccount?.role === 'customer'
          && (project.draftOwnerAccountId !== currentAccount.id
            || !this.assignments.get(currentAccount.id)?.has(project.draftOfProjectId || ''))) {
          await json(route, { error: { code: 'not_found', message: 'Project not found.' } }, 404);
          return;
        }
        const source = project.revisions.find(item => item.revision === Number(segments[3]));
        project.revision += 1;
        project.document = structuredClone(source!.document);
        if (source!.document.name) project.title = source!.document.name;
        project.updatedAt = `2026-08-01T${String(project.revision).padStart(2, '0')}:45:00.000Z`;
        project.revisions.push({
          revision: project.revision,
          archived: project.archived,
          createdAt: project.updatedAt,
          editor: this.email,
          document: structuredClone(project.document),
        });
        await json(route, { project: metadata(project) });
        return;
      }
      if (segments[0] === 'cards' && segments.length === 1 && method === 'GET') {
        await json(route, { cards: structuredClone(this.accountCards) });
        return;
      }
      if (segments[0] === 'places' && segments[2] === 'link') {
        // The library's own rule: a customer must see every piece they name and every piece already listed.
        const account = this.username ? this.accounts.get(this.username) : null;
        const maker = !account || account.role === 'owner' || account.role === 'worker';
        const seen = new Set(this.visibleArtworks(account).filter(artwork => artwork.placeId === segments[1]).map(artwork => artwork.id));
        const stored = this.placeLinks.get(segments[1])?.filter(id => this.artworks.get(id)?.placeId === segments[1]);
        const allowed = (ids: string[]) => maker || ids.every(id => seen.has(id));
        const sent = method === 'PUT' ? request.postDataJSON() : null;
        const wanted: string[] = sent?.linked ?? Object.keys(sent?.playing?.own ?? {});
        if (!this.places.has(segments[1]) || (!maker && !seen.size) || (method === 'PUT' && !allowed([...wanted, ...(stored || [])]))) {
          await json(route, { error: { code: 'not_found', message: 'The requested library record was not found.' } }, 404);
          return;
        }
        if (sent?.linked) { this.placeLinks.set(segments[1], wanted); this.linkSaves.push(wanted); } else if (sent) this.placePlaying.set(segments[1], sent.playing);
        const now = sent?.linked ?? stored;
        const playing = this.placePlaying.get(segments[1]);
        await json(route, { linked: now ? now.filter(id => seen.has(id)) : null, canChange: allowed(now || []), ...(playing ? { playing: structuredClone(playing) } : {}) });
        return;
      }
      if (segments[0] === 'places' && segments[2] === 'scenes') {
        // Scenes of a place: anyone who can see the place reads them (a customer sees only
        // the pieces they can see); owner and worker write; a customer is refused.
        const account = this.username ? this.accounts.get(this.username) : null;
        const makerRole = !account || account.role === 'owner' || account.role === 'worker';
        const visible = this.visibleArtworks(account);
        const place = this.places.get(segments[1]);
        if (!place || (!makerRole && !visible.some(artwork => artwork.placeId === place.id))) {
          await json(route, { error: { code: 'not_found', message: 'Not found.' } }, 404);
          return;
        }
        const inPlace = [...this.scenes.values()].filter(scene => scene.placeId === place.id);
        if (method === 'GET') {
          // Match listPlaceScenes in both stores. Makers see the saved plan,
          // including former members. Viewers see just their current pieces.
          const seen = new Set(visible.filter(artwork => artwork.placeId === place.id).map(artwork => artwork.id));
          const scenes = inPlace
            .map(scene => makerRole ? structuredClone(scene) : ({ ...structuredClone(scene), payload: { ...structuredClone(scene.payload), pieces: scene.payload.pieces.filter(piece => seen.has(piece.artworkId)) } }))
            .filter(scene => makerRole || scene.payload.pieces.length)
            .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
          await json(route, { scenes });
          return;
        }
        if (!makerRole) {
          await json(route, { error: { code: 'forbidden', message: 'Only an owner may change places and artworks.' } }, 403);
          return;
        }
        const body = method === 'DELETE' ? {} : request.postDataJSON();
        const clash = (name: string, except = '') => inPlace.some(scene => scene.id !== except && scene.name.toLowerCase() === String(name).trim().toLowerCase());
        if (segments.length === 3 && method === 'POST') {
          if (clash(body.name)) {
            await json(route, { error: { code: 'scene_name_in_use', message: 'This place already has a mood with that name.' } }, 409);
            return;
          }
          await json(route, { scene: this.seedScene(place.id, String(body.name).trim(), body.payload) }, 201);
          return;
        }
        const scene = this.scenes.get(segments[3]);
        if (!scene || scene.placeId !== place.id) {
          await json(route, { error: { code: 'not_found', message: 'Not found.' } }, 404);
          return;
        }
        if (method === 'PUT') {
          if (body.name !== undefined) {
            if (clash(body.name, scene.id)) {
              await json(route, { error: { code: 'scene_name_in_use', message: 'This place already has a mood with that name.' } }, 409);
              return;
            }
            scene.name = String(body.name).trim();
          }
          if (body.payload !== undefined) scene.payload = structuredClone(body.payload);
          await json(route, { scene: structuredClone(scene) });
          return;
        }
        if (method === 'DELETE') {
          this.scenes.delete(scene.id);
          await json(route, { deleted: true });
          return;
        }
      }
      if (segments[0] === 'registry' && segments[1] === 'plates' && method === 'GET') {
        const q = (new URL(route.request().url()).searchParams.get('q') || '').toLowerCase();
        this.plateSearches.push(q);
        const plates = this.registryPlates
          .filter(plate => !q || plate.code.toLowerCase().includes(q) || plate.title.toLowerCase().includes(q))
          .slice(0, 50);
        await json(route, { plates });
        return;
      }
      if (segments[0] === 'piece-checks' || (segments[0] === 'artworks' && segments[2] === 'checks')) {
        const role = (this.username ? this.accounts.get(this.username)?.role : null) ?? this.role;
        if (role !== 'owner' && role !== 'worker') {
          await json(route, { error: { code: 'forbidden', message: 'This library operation is not allowed.' } }, 403);
        } else if (segments[0] === 'artworks') {
          const body = request.postDataJSON();
          const result = { done: body.done === true, detail: body.detail ?? {}, updatedAt: '2026-12-22T14:10:00.000Z' };
          (this.checkResults[segments[1]] ||= {})[segments[3]] = result;
          await json(route, { result });
        } else if (method === 'POST') {
          const check = { id: `own-00000000-0000-4000-8000-${String(this.nextId++).padStart(12, '0')}`, label: String(request.postDataJSON().label) };
          this.ownChecks.push(check);
          await json(route, { check }, 201);
        } else if (method === 'DELETE') {
          this.ownChecks = this.ownChecks.filter(check => check.id !== segments[1]);
          await json(route, { deleted: true });
        } else {
          await json(route, {
            own: this.ownChecks, results: this.checkResults,
            claimed: [...this.artworks.values()].filter(artwork => artwork.registryCode && this.claimedPlates.includes(artwork.registryCode)).map(artwork => artwork.id),
          });
        }
        return;
      }
      if (segments[0] === 'reports') {
        const target = this.darkReports.find(report => report.id === segments[1]);
        if (target && segments[2] === 'seen') target.seenAt ||= '2026-12-22T11:00:00.000Z';
        if (target && segments[2] === 'back-on') target.resolvedAt = '2026-12-22T12:00:00.000Z';
        await json(route, target ? { report: target } : { reports: this.darkReports.filter(report => !report.resolvedAt) });
        return;
      }
      if (segments[0] === 'artworks' || segments[0] === 'places') {
        const account = this.username ? this.accounts.get(this.username) : null;
        const owner = (account?.role ?? this.role) === 'owner';
        const refuse = () => json(route, { error: { code: 'forbidden', message: method === 'POST' && segments.length === 1 ? 'Only an owner or a worker may add places and artworks.' : 'Only an owner may change places and artworks.' } }, 403);
        if (segments[0] === 'artworks' && segments.length === 1 && method === 'GET') {
          const listFailure = this.artworkListFailures.shift();
          if (listFailure) {
            await json(route, { error: { code: `fixture_artwork_list_${listFailure}`, message: `Fixture artwork list failure ${listFailure}.` } }, listFailure);
            return;
          }
          const visible = this.visibleArtworks(account);
          const shownPlaces = [...this.places.values()].filter(place => (
            owner || !account || account.role === 'worker' || visible.some(artwork => artwork.placeId === place.id)
          ));
          const placeName = (id: string) => this.places.get(id)?.name.toLowerCase() ?? '';
          await json(route, {
            places: shownPlaces.sort((a, b) => a.name.localeCompare(b.name)),
            artworks: visible
              .sort((a, b) => placeName(a.placeId).localeCompare(placeName(b.placeId)) || a.position - b.position || a.name.localeCompare(b.name))
              .map(artwork => this.artworkAnswer(artwork)),
          });
          return;
        }
        // Send, read and report: any account that may see the artwork.
        if (segments[0] === 'artworks' && (segments.length === 3 || segments[2] === 'daily-check')) {
          const target = this.artworks.get(segments[1]);
          const maker = !account || account.role === 'owner' || account.role === 'worker' || owner;
          if (!target || !this.visibleArtworks(account).includes(target)) {
            await json(route, { error: { code: 'not_found', message: 'Not found.' } }, 404);
            return;
          }
          const project = this.projects.get(target.projectId);
          if (segments[2] === 'publish' && method === 'POST') {
            if (!maker) {
              await json(route, { error: { code: 'forbidden', message: 'Only an owner or worker may send a version.' } }, 403);
              return;
            }
            const revision = Number(request.postDataJSON().revision);
            if (!project?.revisions.some(item => item.revision === revision)) {
              await json(route, { error: { code: 'revision_unavailable', message: 'That version does not exist.' } }, 409);
              return;
            }
            target.publishedRevision = revision;
            await json(route, { artwork: this.artworkAnswer(target) });
            return;
          }
          if (segments[2] === 'published' && method === 'GET') {
            if (target.publishedRevision === null) {
              await json(route, { error: { code: 'nothing_published', message: 'Nothing has been sent to this artwork yet.' } }, 409);
              return;
            }
            const stored = project?.revisions.find(item => item.revision === target.publishedRevision);
            await json(route, { artwork: this.artworkAnswer(target), project: structuredClone(stored!.document) });
            return;
          }
          if (segments[2] === 'owner-set') {
            const held = this.ownerSets.get(target.id) ?? { set: normalizeOwnerSet(null), version: 0, updatedAt: null };
            if (method === 'PUT') {
              const body = request.postDataJSON();
              if (body.baseVersion !== held.version) {
                await json(route, { error: { code: 'set_changed', message: 'These looks were changed on another device.' } }, 409);
                return;
              }
              this.ownerSets.set(target.id, { set: normalizeOwnerSet(body.set), version: held.version + 1, updatedAt: '2026-12-23T12:00:00.000Z' });
            }
            await json(route, structuredClone(this.ownerSets.get(target.id) ?? held));
            return;
          }
          if (segments[2] === 'help') {
            const open = () => this.darkReports.find(report => report.artworkId === target.id && !report.resolvedAt) ?? null;
            if (method === 'POST') this.addDarkReport({ artworkId: target.id, name: target.name, placeName: this.places.get(target.placeId)?.name ?? null, replyEmail: this.email, ...request.postDataJSON() });
            if (method === 'DELETE') { for (const report of this.darkReports) if (report.artworkId === target.id) report.resolvedAt = '2026-12-22T12:00:00.000Z'; }
            await json(route, { report: open(), ...(method === 'GET' ? { hasEmail: true } : {}) }, method === 'POST' ? 201 : 200);
            return;
          }
          if (segments[2] === 'daily-check') {
            if (segments[3] === 'build') {
              this.dailyBuilds.push(request.postDataJSON());
              Object.assign(this.dailyChecks.get(target.id)!, { needsBuild: false, looks: 'ready', waiting: { kind: 'project', staged: false, switchAt: null, pieces: 1, revision: target.publishedRevision, ownLooks: false } });
              await json(route, { saved: true });
              return;
            }
            if (method === 'GET') { await json(route, this.dailyEvidence.get(target.id) ?? { on: false }); return; }
            if (!maker) { await json(route, { error: { code: 'forbidden', message: 'This library operation is not allowed.' } }, 403); return; }
            let token: string | undefined;
            if (segments[3] === 'software') {
              const { build } = request.postDataJSON();
              Object.assign(this.dailyChecks.get(target.id)!, { software: build, softwareStatus: build ? 'ready' : 'none', waiting: build ? { kind: 'software', staged: false, switchAt: null, pieces: 1, build } : null });
            }
            else if (method === 'DELETE') this.dailyChecks.delete(target.id);
            else {
              token = this.nextLinkToken();
              this.dailyChecks.set(target.id, { on: true, turnedOnAt: '2026-12-26T10:00:00.000Z', askedAt: null, nextAt: null, waiting: null, inTheWay: [], looks: target.publishedRevision ? 'unprepared' : 'none', software: null, softwareStatus: 'none', last: null, trouble: null, needsBuild: false });
            }
            await json(route, { artwork: this.artworkAnswer(target), ...(token ? { token } : {}) }, token ? 201 : 200);
            return;
          }
          if (segments[2] === 'link') {
            if (!maker) {
              await json(route, { error: { code: 'forbidden', message: 'This library operation is not allowed.' } }, 403);
              return;
            }
            if (method === 'POST') {
              const token = this.nextLinkToken();
              this.links.set(target.id, { token, createdAt: '2026-12-15T10:00:00.000Z' });
              await json(route, { link: { createdAt: '2026-12-15T10:00:00.000Z' }, token }, 201);
              return;
            }
            if (method === 'DELETE') this.links.delete(target.id);
            await json(route, { link: this.links.has(target.id) ? { createdAt: this.links.get(target.id)!.createdAt } : null });
            return;
          }
          if (segments[2] === 'report' && method === 'POST') {
            const body = request.postDataJSON();
            if (body.installedRevision !== undefined) target.installedRevision = body.installedRevision;
            if (body.hostname) target.cardHostname = body.hostname;
            if (body.address) target.cardAddress = body.address;
            target.seenAt = '2026-12-11T00:00:00.000Z';
            this.reports.push({ artworkId: target.id, ...body });
            await json(route, { artwork: this.artworkAnswer(target) });
            return;
          }
        }
        const mayAdd = owner || (account?.role ?? this.role) === 'worker';
        if (!owner && !(mayAdd && method === 'POST' && segments.length === 1)) {
          await refuse();
          return;
        }
        const body = method === 'GET' || method === 'DELETE' ? {} : request.postDataJSON();
        if (segments[0] === 'places') {
          if (segments.length === 1 && method === 'POST') {
            const place = this.seedPlace(String(body.name));
            await json(route, { place }, 201);
            return;
          }
          const place = this.places.get(segments[1]);
          if (!place) {
            await json(route, { error: { code: 'not_found', message: 'Not found.' } }, 404);
            return;
          }
          if (method === 'PUT') {
            place.name = String(body.name);
            await json(route, { place });
            return;
          }
          if (method === 'DELETE') {
            if ([...this.artworks.values()].some(artwork => artwork.placeId === place.id)) {
              await json(route, { error: { code: 'place_not_empty', message: 'This place still holds artworks. Move or remove them first.' } }, 409);
              return;
            }
            this.places.delete(place.id);
            await json(route, { deleted: true });
            return;
          }
        }
        const cardTaken = (cardId: string | null, except = '') => cardId
          && [...this.artworks.values()].some(artwork => artwork.cardId === cardId && artwork.id !== except);
        if (segments.length === 1 && method === 'POST') {
          if (cardTaken(body.cardId ?? null)) {
            await json(route, { error: { code: 'card_in_use', message: 'That card already belongs to another artwork.' } }, 409);
            return;
          }
          const artwork = this.seedArtwork({
            name: String(body.name), placeId: body.placeId, projectId: body.projectId,
            cardId: body.cardId ?? null, position: body.position ?? 0,
            registryCode: body.registryCode ?? null,
            plugNote: body.plugNote ?? null,
            cardHostname: body.cardId ? body.cardHostname ?? null : null,
            cardAddress: body.cardId ? body.cardAddress ?? null : null,
          });
          await json(route, { artwork: this.artworkAnswer(artwork) }, 201);
          return;
        }
        const artwork = this.artworks.get(segments[1]);
        if (!artwork) {
          await json(route, { error: { code: 'not_found', message: 'Not found.' } }, 404);
          return;
        }
        if (segments.length === 2 && method === 'PUT') {
          if (body.cardId !== undefined && cardTaken(body.cardId, artwork.id)) {
            await json(route, { error: { code: 'card_in_use', message: 'That card already belongs to another artwork.' } }, 409);
            return;
          }
          if (body.cardId !== undefined && body.cardId !== artwork.cardId) {
            artwork.cardHostname = null;
            artwork.cardAddress = null;
            artwork.installedRevision = null;
          }
          Object.assign(artwork, body);
          await json(route, { artwork: this.artworkAnswer(artwork) });
          return;
        }
        if (segments.length === 2 && method === 'DELETE') {
          this.artworks.delete(artwork.id);
          this.artworkGrants = this.artworkGrants.filter(grant => grant.artworkId !== artwork.id);
          await json(route, { deleted: true });
          return;
        }
      }
      if (segments[0] === 'deleted' && segments.length === 1 && method === 'GET') {
        await json(route, { projects: [] });
        return;
      }
      if (segments[0] === 'backup' && method === 'GET') {
        if (this.role === 'customer') {
          await json(route, { error: { code: 'forbidden', message: 'Customers cannot export the shared library.' } }, 403);
          return;
        }
        // The full backup, in the steps src/lib/fullBackup.js reads.
        const versions = [...this.projects.values()].flatMap(item => item.revisions.map(revision => ({ item, revision, hash: `${item.id}-${revision.revision}` })));
        const table = new URL(request.url()).searchParams.get('table');
        if (segments[1] === 'plan') {
          await json(route, { format: 'lightweaver.library-backup', version: 2, exportedAt: '2026-08-01T09:00:00.000Z', scope: 'studio', tables: ['projects', 'project_revisions'] });
        } else if (segments[1] === 'bodies') {
          await json(route, { bodies: versions.map(({ revision, hash }) => ({ hash, body: revision.document })), missing: [], next: null });
        } else {
          await json(route, {
            rows: table === 'projects'
              ? [...this.projects.values()].map(item => ({ id: item.id, title: item.title, current_revision: item.revision }))
              : versions.map(({ item, revision, hash }) => ({ project_id: item.id, revision: revision.revision, content_hash: hash })),
            next: null,
          });
        }
        return;
      }
      if (segments[0] === 'restore' && method === 'POST') {
        if (this.role === 'customer') {
          await json(route, { error: { code: 'forbidden', message: 'Customers cannot import the shared library.' } }, 403);
          return;
        }
        const backup = request.postDataJSON();
        if (segments[1]) {
          await json(route, { error: { code: 'not_found', message: 'The full restore runs in recovery-drill.spec.ts, on the real routes.' } }, 404);
          return;
        }
        for (const item of backup.projects || []) {
          const source = item.revisions.find((revision: any) => revision.revision === item.currentRevision);
          this.seed(`${item.title} (restored)`, { archived: item.archived, revisions: [source.document] });
        }
        for (const item of backup.workspaceAssets || []) {
          const source = item.revisions.find((revision: any) => revision.revision === item.currentRevision);
          this.seedAsset(item.kind, source.value);
        }
        await json(route, { summary: { projectsCreated: backup.projects?.length || 0, assetsCreated: backup.workspaceAssets?.length || 0 } });
        return;
      }
      await json(route, { error: { code: 'not_found', message: 'Fixture route not found.', requestId: 'fixture-route' } }, 404);
    });
  }
}

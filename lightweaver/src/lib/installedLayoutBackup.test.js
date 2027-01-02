import test from 'node:test';
import assert from 'node:assert/strict';
import { pendingLayoutBackup, saveInstalledLayoutBackup } from './installedLayoutBackup.js';
import { projectAfterLayoutBackup, reduceCardLink } from './cardLink.js';
import { matchesPickerProject } from './cardPicker.js';
import { canControlCard, cardControlGeneration, observeCardController } from './cardController.js';
import { createTransportAuthority } from './cardTransport.js';
import { CARD_PROJECT_MAX_BYTES, readCardLayoutBackup } from './cardLayoutBackup.js';
import { cardCopyOrigin, cardPartialOrigin } from './projectCopyLabel.js';
import { createDefaultProject } from './projectModel.js';
import { normalizeCardProjectEvidence } from './cardIdentity.js';
import { waitForCardDeploymentVerification } from './cardDeployment.js';

function fixture() {
  const cardId = 'lw-tree';
  const project = { id: 'piece' };
  const config = { piece: project, projectRevision: 8, projectFingerprint: 'new' };
  const status = {
    capabilities: { ownerNoTouch: 1 }, cardId, bootId: 'after', projectHead: 'layout-a',
    commandReady: true, knownGoodProject: true, projectId: project.id, projectRevision: 8, projectFingerprint: 'new',
  };
  const link = { card: { id: cardId }, disconnectGeneration: 3, readiness: status };
  const authority = { cardId, bootId: status.bootId, request: async () => ({ ...status }) };
  const previous = { projectId: project.id, head: 'layout-a', owner: { name: 'Owner' }, project: { backup: { kind: 'layout-only' } } };
  const writes = [];
  const opts = {
    host: 'card.local', prepared: { config, cardId }, project,
    previousStatus: { ...status, bootId: 'before', projectRevision: 14, projectFingerprint: 'old' },
    linkState: () => ({ ...link }), getAuthority: () => authority, read: async () => previous,
    write: async args => { writes.push(args); return { ok: true }; }, wait: async () => {},
    reacquire: async () => null,
  };
  return { status, link, authority, previous, writes, opts };
}

test('only the verified post-restart project is backed up with its existing owner and exact head', async () => {
  const { opts, previous, writes, authority } = fixture();
  opts.getAuthority = () => ({ ...authority, bootId: 'before' });
  let reacquired = 0;
  opts.reacquire = async ({ expectedCardId }) => {
    assert.equal(expectedCardId, authority.cardId);
    reacquired++;
    return { ...authority, connected: true };
  };
  assert.deepEqual(await saveInstalledLayoutBackup(opts), { ok: true });
  assert.equal(reacquired, 1);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].project, opts.project);
  assert.deepEqual(writes[0].owner, previous.owner);
  assert.equal(writes[0].expectedHead, 'layout-a');
  assert.ok(writes[0].signal instanceof AbortSignal);
});

// After a Patterns save, firmware-info can already prove the exact config
// while /status still reports the first 1.5 s of boot with commands paused.
async function restartingPatterns(change = '') {
  const { opts, status, authority, link, writes, previous } = fixture();
  const head = 'e'.repeat(64);
  previous.head = opts.previousStatus.projectHead = head;
  Object.assign(status, {
    app: 'Lightweaver', ok: true, firmwareVersion: '1.9.1', buildId: 'practice', buildNumber: 3500,
    projectHead: head, projectFingerprint: 'a'.repeat(64), provisioningContractVersion: 1,
    runtimePhase: 'ready', playbackReady: false, commandReady: false, outputReady: true,
  });
  Object.assign(opts.previousStatus, { firmwareVersion: status.firmwareVersion, buildId: status.buildId });
  Object.assign(link, { host: opts.host, state: 'connected-direct', transport: 'direct',
    operationGeneration: 4, validatedBootId: status.bootId });
  opts.prepared.config.projectFingerprint = status.projectFingerprint;
  const evidence = normalizeCardProjectEvidence(status);
  const verified = await waitForCardDeploymentVerification(opts.prepared, {
    readEvidence: async () => evidence, restartFromBootId: opts.previousStatus.bootId, restartWaitMs: 45000,
  });
  assert.equal(verified.ok, true);
  opts.verifiedBootId = evidence.bootId;
  let elapsed = 0, reads = 0;
  const reports = [];
  const checks = [];
  opts.wait = async ms => {
    elapsed += ms;
    if (change === 'switch') link.card = { id: 'lw-other' };
    if (change === 'reselect') link.operationGeneration++;
    if (change === 'revoked') authority.revoked = true;
  };
  opts.read = async () => { reads++; return previous; };
  opts.publish = event => reports.push(event.copy.verifiedHead);
  if (change === 'poll during commit') {
    opts.write = async input => {
      writes.push(input);
      link.readiness = { ...input.card, projectHead: 'b'.repeat(64) };
      return { ok: true, verifiedHead: link.readiness.projectHead };
    };
  }
  authority.request = async path => {
    assert.equal(path, '/api/status');
    checks.push(elapsed);
    const ready = elapsed >= 1500 && change !== 'still starting';
    const reply = { ...status, commandReady: ready, playbackReady: ready };
    if (change === 'unverified boot') reply.bootId = authority.bootId = 'second restart';
    if (change === 'other card') reply.cardId = 'lw-other';
    if (change === 'other project') reply.projectId = 'another';
    if (change === 'candidate') reply.hasCandidate = true;
    if (change === 'wifi') reply.wifi = { transitionPending: true };
    if (change === 'second boot' && elapsed) reply.bootId = 'changed';
    if (change === 'other revision' && elapsed) reply.projectRevision++;
    if (change === 'changed head' && elapsed) reply.projectHead = 'f'.repeat(64);
    if (change === 'incomplete return' && ready) delete reply.outputReady;
    if (change === 'wrong firmware' && ready) reply.buildId = 'different';
    return reply;
  };
  const result = await saveInstalledLayoutBackup(opts);
  return { result, checks, reads, writes, reports };
}

test('a verified Patterns restart waits for commands on this boot before refreshing the offline layout once', async () => {
  const { result, checks, reads, writes } = await restartingPatterns();
  assert.ok(result.ok, result.reason);
  assert.deepEqual(checks, [0, 1200, 2400]);
  assert.equal(reads, 1);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].expectedHead, 'e'.repeat(64));
  const polled = await restartingPatterns('poll during commit');
  assert.deepEqual(polled.reports, ['b'.repeat(64)]);
});

test('the restart wait never crosses a changed card, selection, boot or installed copy', async () => {
  for (const change of ['unverified boot', 'other card', 'other project', 'candidate', 'wifi', 'switch', 'reselect',
    'revoked', 'second boot', 'other revision', 'changed head', 'still starting', 'incomplete return', 'wrong firmware']) {
    const { result, checks, reads, writes } = await restartingPatterns(change);
    assert.equal(result.ok, false, change);
    const count = ['second boot', 'other revision', 'changed head'].includes(change) ? 2
      : ['still starting', 'incomplete return', 'wrong firmware'].includes(change) ? 3 : 1;
    assert.equal(checks.length, count, change);
    assert.equal(reads + writes.length, 0, change);
  }
});

test('a new project on an empty no-touch card needs no additional choice', async () => {
  const { opts, status, writes } = fixture();
  status.projectHead = '';
  opts.previousStatus.projectHead = '';
  opts.read = async () => assert.fail('empty project store');
  opts.session = { status: 'authenticated', username: 'artist', displayName: 'Artist' };
  assert.equal((await saveInstalledLayoutBackup(opts)).ok, true);
  assert.deepEqual(writes[0].owner, { accountId: 'artist', name: 'Artist' });
  assert.equal(writes[0].expectedHead, null);
});

test('a partial playback save cannot overwrite the SVG in the previous layout at the same head', async () => {
  for (const origin of [cardPartialOrigin('lw-tree'), cardCopyOrigin({ cardId: 'lw-tree', partial: true })]) {
    const { opts, previous, writes } = fixture();
    previous.project.layout = { svgText: '<svg><path d="M0 0L5 8"/></svg>' };
    Object.assign(opts.project, { origin, layout: { svgText: '', layers: [] } });
    const initial = structuredClone({ incoming: opts.project, previous });
    assert.deepEqual(await saveInstalledLayoutBackup(opts), { ok: false, reason: 'svg-protected' });
    assert.deepEqual(writes, []);
    assert.deepEqual({ incoming: opts.project, previous }, initial);
  }
});

test('protection leaves explicit replacements, illustrated saves and older bare layouts independent', async () => {
  for (const scenario of ['replace', 'new drawing', 'no prior drawing', 'full project', 'head changed']) {
    const { opts, previous, writes } = fixture();
    previous.project.layout = { svgText: scenario === 'no prior drawing' ? null : '<svg id="original"/>' };
    const svgText = scenario === 'new drawing' ? '<svg id="new"/>' : '';
    Object.assign(opts.project, { origin: cardPartialOrigin('lw-tree'), layout: { svgText } });
    opts.replaceProject = scenario === 'replace' || scenario === 'full project';
    if (scenario === 'full project') delete previous.project.backup;
    if (scenario === 'head changed') previous.head = 'changed';
    const result = await saveInstalledLayoutBackup(opts);
    if (scenario === 'full project' || scenario === 'head changed') {
      assert.equal(result.reason, scenario === 'full project' ? 'full-project' : 'head-conflict');
      assert.equal(writes.length, 0);
    } else {
      assert.equal(result.ok, true, scenario);
      assert.equal(writes.length, 1);
      assert.equal(writes[0].project.layout.svgText, svgText);
    }
  }
});

test('the installed-layout writer reports an oversized SVG before starting a transfer', async () => {
  const { opts, previous, status, authority } = fixture();
  opts.project = { ...createDefaultProject(), id: opts.project.id };
  opts.project.layout.svgText = `<svg><desc>${'x'.repeat(CARD_PROJECT_MAX_BYTES)}</desc></svg>`;
  status.projectHead = previous.head = opts.previousStatus.projectHead = 'a'.repeat(64);
  delete opts.write;
  const paths = [];
  authority.request = async path => { paths.push(path); return status; };
  const result = await saveInstalledLayoutBackup(opts);
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'too-big');
  assert.deepEqual(paths, ['/api/status']);
});

test('a competing project, changed head, full project, disconnect or missing permission leaves the copy intact', async () => {
  for (const change of [
    ({ status }) => { status.cardId = 'other'; },
    ({ status }) => { status.projectFingerprint = 'different'; },
    ({ status }) => { status.projectRevision++; },
    ({ status }) => { status.wiringProbation = { active: true }; },
    ({ previous }) => { previous.projectId = 'other-project'; },
    ({ previous }) => { delete previous.project.backup; },
    ({ previous }) => { previous.head = 'changed'; },
    ({ opts }) => { opts.previousStatus.projectHead = 'changed'; },
    ({ opts }) => { opts.previousStatus.capabilities = {}; },
    ({ opts }) => { opts.read = async () => null; },
    ({ opts, previous, link }) => { opts.read = async () => { link.disconnectGeneration++; return previous; }; },
  ]) {
    const f = fixture();
    change(f);
    assert.equal((await saveInstalledLayoutBackup(f.opts)).ok, false, String(change));
    assert.equal(f.writes.length, 0);
  }
});

test('a dropped backup acknowledgement cannot replay the save', async () => {
  const { opts } = fixture();
  let count = 0;
  opts.write = async () => { count++; throw new Error('lost reply'); };
  assert.deepEqual(await saveInstalledLayoutBackup(opts), { ok: false, reason: 'failed' });
  assert.equal(count, 1);
});

test('a stalled final layout GET after a verified restart leaves time for one read of the same commit', async () => {
  const { opts, authority, previous, status } = fixture();
  delete opts.write;
  opts.project = { ...createDefaultProject(), id: status.projectId };
  previous.head = status.projectHead = opts.previousStatus.projectHead = 'a'.repeat(64);
  const posts = [], reads = [], chunks = [], confirmations = [];
  opts.publish = event => confirmations.push(event.copy.verifiedHead);
  let grantCount = 0;
  Object.assign(authority, {
    host: opts.host, transport: 'direct-lna', ownerSessionId: 'owner', operationGeneration: 3,
    ownerCapabilityRemainingMs: 55000,
    issueOwnerCapability({ expectedProjectHead }) {
      grantCount++;
      this.ownerCapability = 'grant';
      this.ownerCapabilityExpectedHead = expectedProjectHead;
    },
    advanceOwnerCapabilityHead(head) { this.ownerCapabilityExpectedHead = head; },
    async request(path, init) {
      if (path === '/api/status') return status;
      if (init.method === 'POST') {
        posts.push({ path, signal: init.signal });
        if (path.endsWith('/chunk')) chunks.push(Buffer.from(init.body.data, 'base64'));
        if (path.endsWith('/commit')) return { ok: true, head: init.body.contentHash, capabilityHeadAdvanced: true };
        return { ok: true };
      }
      reads.push({ path, ...init });
      if (reads.length === 1) return new Promise((_, reject) => {
        const limit = setTimeout(() => reject(new Error('Missing abort')), 48000);
        init.signal.addEventListener('abort', () => {
          clearTimeout(limit);
          reject(init.signal.reason);
        }, { once: true });
      });
      return JSON.parse(Buffer.concat(chunks).toString());
    },
  });
  const result = await saveInstalledLayoutBackup(opts);
  assert.equal(result.ok, true, result.reason);
  assert.equal(grantCount, 1);
  assert.deepEqual(posts.map(p => p.path.split('/').pop()), ['preflight', 'begin', ...chunks.map(() => 'chunk'), 'commit']);
  assert.deepEqual(reads.map(r => r.path), ['/api/projects/read?id=piece', '/api/projects/read?id=piece']);
  assert.equal(reads[0].signal.aborted, true);
  assert.equal(reads[1].signal, posts[0].signal);
  assert.equal(reads[1].signal.aborted, false);
  assert.deepEqual(reads[0].headers, reads[1].headers);
  assert.equal(reads[1].headers['X-Lightweaver-Expected-Head'], result.verifiedHead);
  assert.deepEqual(confirmations, [result.verifiedHead]);
});

function connectedCopy() {
  const { link, opts, authority, status } = fixture();
  Object.assign(link, {
    state: 'connected-direct', host: opts.host, operationGeneration: 7, validatedBootId: status.bootId,
  });
  const verifiedHead = 'b'.repeat(64);
  opts.write = async () => ({ ok: true, verifiedHead });
  opts.publish = event => Object.assign(link, reduceCardLink(link, event));
  return { link, opts, authority, verifiedHead, prompt: { ...status } };
}

test('verified layout readback advances the live head and the earlier prompt, never a fresh foreign head', async () => {
  const { link, opts, verifiedHead, prompt } = connectedCopy();
  await saveInstalledLayoutBackup(opts);
  assert.equal(link.readiness.projectHead, verifiedHead);
  const expected = projectAfterLayoutBackup(link, prompt);
  assert.equal(projectAfterLayoutBackup({ ...link, operationGeneration: 8 }, prompt), prompt);
  assert.equal(expected.projectHead, verifiedHead);
  assert.equal(prompt.projectHead, 'layout-a');
  assert.equal(matchesPickerProject(link.readiness, expected), true);
  assert.equal(matchesPickerProject({ ...link.readiness, projectHead: 'c'.repeat(64) }, expected), false);
  assert.equal(matchesPickerProject(prompt, expected), false);
  for (const key of ['cardId', 'bootId', 'projectId', 'projectRevision', 'projectFingerprint', 'projectHead']) {
    const different = { ...prompt, [key]: 'different' };
    assert.equal(projectAfterLayoutBackup(link, different), different, key);
  }
});

function patternSave() {
  const { opts, link, authority, verifiedHead } = connectedCopy();
  Object.assign(link.readiness, {
    ok: true, app: 'Lightweaver', provisioningContractVersion: 1, firmwareVersion: '1.8', buildId: 'signed',
    runtimePhase: 'ready', playbackReady: true, outputReady: true, currentPatternId: 'plasma', uptimeMs: 5000,
  });
  const after = { ...link.readiness };
  opts.previousStatus = { ...after, projectFingerprint: 'old', currentPatternId: 'aurora' };
  Object.assign(link, {
    transport: 'direct', expectedCard: link.card, readiness: opts.previousStatus,
  });
  opts.sameBootSave = { link: { ...link }, evidence: { ...after }, current: () => true };
  opts.linkState = () => link;
  let checks = 0;
  authority.request = async path => {
    assert.equal(path, '/api/status');
    checks++;
    return after;
  };
  return { opts, link, authority, after, verifiedHead, checks: () => checks };
}

test('Patterns refreshes an unchanged boot from the backup status before the next poll, then verifies the new head', async () => {
  const { opts, link, checks, verifiedHead } = patternSave();
  let whenWriting;
  opts.write = async () => {
    whenWriting = link.readiness;
    return { ok: true, verifiedHead };
  };
  assert.deepEqual(await saveInstalledLayoutBackup(opts), { ok: true, verifiedHead });
  assert.equal(whenWriting.projectFingerprint, 'new');
  assert.equal(whenWriting.currentPatternId, 'plasma');
  assert.equal(whenWriting.projectHead, 'layout-a');
  assert.equal(link.layoutBackup?.verifiedHead, verifiedHead);
  assert.equal(checks(), 1);
});

async function controlledPatternSave(cardId, firstLayout = false) {
  const { opts, link, after, verifiedHead } = patternSave();
  if (firstLayout) {
    const fingerprint = 'b'.repeat(64);
    link.readiness.projectHead = link.readiness.projectFingerprint = 'f'.repeat(32);
    Object.assign(opts.prepared.config, { projectFingerprint: fingerprint, projectRevision: 0 });
    Object.assign(after, { projectFingerprint: fingerprint, projectHead: fingerprint, projectRevision: 0 });
    Object.assign(opts.sameBootSave.evidence, after);
  }
  const free = { active: false, busy: false, generation: 0, expiresInMs: 0 };
  const own = { ...free, active: true, generation: 1, expiresInMs: 15000 };
  opts.prepared.cardId = link.card.id = cardId;
  for (const status of [link.readiness, after, opts.sameBootSave.evidence]) {
    status.cardId = cardId;
    status.capabilities = { ...status.capabilities, controllerLease: 1 };
    status.controller = status === after ? own : free;
  }
  Object.assign(link, { host: 'localhost', bridgeLifecycle: null });
  opts.host = link.host;
  opts.sameBootSave.link = link;
  let live = link;
  opts.linkState = () => live;
  opts.publish = event => { live = reduceCardLink(live, event); };
  const paths = [];
  const authority = createTransportAuthority({
    host: link.host, status: link.readiness, card: link.card, transport: 'direct-lna',
    link: { getState: opts.linkState },
    fetchImpl: async url => {
      const path = new URL(url).pathname;
      paths.push(path);
      return { ok: true, json: async () => path === '/api/status' ? after
        : { ok: true, cardId, bootId: after.bootId, controller: own, capability: 'allowed' } };
    },
  });
  opts.getAuthority = () => authority;
  observeCardController(link);
  await authority.request('/api/config', { method: 'POST', body: opts.prepared.config });
  await authority.issueOwnerCapability({ commissioningProof: 'confirmed' });
  const generation = cardControlGeneration(cardId);
  assert.ok(canControlCard(link));
  const reads = [];
  // CardPickup opens the previous layout before React's next layout effect.
  opts.read = ({ emptyResult }) => readCardLayoutBackup({
    authority, emptyResult, repositoryFactory: () => ({
      list: async () => { reads.push(authority.ownerCapability); return []; },
    }),
  });
  let writes = 0;
  opts.write = async () => { writes++; return { ok: true, verifiedHead }; };
  return { opts, link, after, paths, reads, generation, writes: () => writes };
}

test('a same-boot Patterns save keeps the accepted configuration grant for the immediate layout read', async () => {
  const cardId = 'lw-aabbccdde001';
  const f = await controlledPatternSave(cardId);
  const result = await saveInstalledLayoutBackup(f.opts);
  assert.equal(result.ok, true, result.reason);
  assert.equal(cardControlGeneration(cardId), f.generation);
  assert.deepEqual(f.reads, ['allowed']);
  assert.equal(f.writes(), 1);
  assert.deepEqual(f.paths, ['/api/controller', '/api/config', '/api/owner/capability', '/api/status']);
});

test('the same controller follows the confirmed fingerprint to the first layout without a second claim', async () => {
  const cardId = 'lw-aabbccdde005';
  const f = await controlledPatternSave(cardId, true);
  const result = await saveInstalledLayoutBackup(f.opts);
  assert.equal(result.ok, true, result.reason);
  assert.equal(f.opts.linkState().readiness.projectHead, result.verifiedHead);
  assert.equal(cardControlGeneration(cardId), f.generation);
  assert.equal(f.writes(), 1);
  assert.deepEqual(f.paths, ['/api/controller', '/api/config', '/api/owner/capability', '/api/status']);
});

test('a changed controller at the same-boot refresh cannot inherit the layout save', async () => {
  for (const [id, mode] of [
    ['lw-aabbccdde002', 'returned'], ['lw-aabbccdde003', 'superseded'], ['lw-aabbccdde004', 'during-read'],
  ]) {
    const f = await controlledPatternSave(id);
    const rival = { ...f.after.controller, generation: 2 };
    if (mode === 'returned') f.after.controller = rival;
    else if (mode === 'during-read') {
      const read = f.opts.read;
      f.opts.read = async args => {
        const result = await read(args);
        const live = f.opts.linkState();
        observeCardController({ ...live, readiness: { ...live.readiness, controller: rival } });
        return result;
      };
    } else {
      const publish = f.opts.publish;
      f.opts.publish = event => {
        publish(event);
        observeCardController({ ...f.link, readiness: { ...f.link.readiness, controller: rival } });
      };
    }
    assert.equal((await saveInstalledLayoutBackup(f.opts)).ok, false, mode);
    assert.deepEqual(f.reads, mode === 'during-read' ? ['allowed'] : [], mode);
    assert.equal(f.writes(), 0, mode);
    assert.deepEqual(f.paths, ['/api/controller', '/api/config', '/api/owner/capability', '/api/status'], mode);
  }
});

test('the private read cannot promote a different card, project, boot, blocked or newer status', async () => {
  for (const change of [
    ({ opts }) => { opts.sameBootSave.current = () => false; },
    ({ opts }) => { delete opts.sameBootSave.evidence.bootId; },
    ({ opts }) => { opts.sameBootSave.evidence.projectFingerprint = 'foreign'; },
    ({ link }) => { link.operationGeneration++; },
    ({ link }) => { link.disconnectGeneration++; },
    ({ link }) => { link.expectedCard = { ...link.expectedCard, pickerSelectionId: 'different' }; },
    ({ link }) => { link.host = 'different.invalid'; },
    ({ link }) => { link.validatedBootId = 'different'; },
    ({ link }) => { link.readiness = { ...link.readiness, projectFingerprint: 'foreign' }; },
    ({ link }) => { link.readiness = { ...link.readiness, projectRevision: 9 }; },
    ({ link }) => { link.readiness = { ...link.readiness, safeMode: true }; },
    ({ after }) => { after.wifi = { transitionPending: true }; },
    ({ after }) => { after.safeMode = true; },
    ({ after }) => { after.uptimeMs--; },
    ({ after }) => { after.buildId = 'changed'; },
    ({ after }) => { after.cardId = 'other'; },
    ({ after, authority }) => { authority.bootId = after.bootId = 'restarted'; },
    ({ after }) => { after.projectHead = 'foreign'; },
    ({ opts, link, authority, after }) => {
      let live = link;
      opts.linkState = () => live;
      authority.request = async () => {
        live = { ...link, readiness: { ...link.readiness, currentPatternId: 'ocean' } };
        return after;
      };
    },
  ]) {
    const f = patternSave();
    change(f);
    const events = [];
    f.opts.publish = event => events.push(event.type);
    await saveInstalledLayoutBackup(f.opts);
    assert.equal(events.some(type => type.endsWith('ping-ok')), false, String(change));
  }
});

test('a late or unverified layout copy cannot move a different selection or installation', async () => {
  for (const change of [
    (link, auth, reply) => { delete reply.verifiedHead; },
    (link, auth, reply) => { reply.ok = false; },
    (link, auth) => { auth.revoked = true; },
    link => { link.card.id = 'different'; }, link => { link.host = 'other.local'; },
    link => { link.operationGeneration++; }, link => { link.disconnectGeneration++; },
    link => { link.validatedBootId = 'reboot'; },
    ...['bootId', 'cardId', 'projectId', 'projectRevision', 'projectFingerprint', 'projectHead']
      .map(key => link => { link.readiness = { ...link.readiness, [key]: 'changed' }; }),
  ]) {
    const { link, opts, authority, verifiedHead } = connectedCopy();
    opts.write = async () => {
      const reply = { ok: true, verifiedHead };
      change(link, authority, reply);
      return reply;
    };
    await saveInstalledLayoutBackup(opts);
    assert.notEqual(link.readiness.projectHead, verifiedHead, String(change));
  }
});

test('only the pending write for this card can delay a switch until its readback finishes', async () => {
  const { link, opts, verifiedHead } = connectedCopy();
  let started, finish;
  const writing = new Promise(resolve => { started = resolve; });
  opts.write = () => new Promise(resolve => { finish = resolve; started(); });
  const saved = saveInstalledLayoutBackup(opts);
  await writing;
  const waiting = pendingLayoutBackup(link);
  assert.ok(waiting);
  assert.equal(pendingLayoutBackup({ ...link, card: { id: 'other' } }), null);
  assert.equal(pendingLayoutBackup({ ...link, operationGeneration: 8 }), null);
  assert.equal(link.readiness.projectHead, 'layout-a');
  finish({ ok: true, verifiedHead });
  await waiting;
  assert.equal(link.readiness.projectHead, verifiedHead);
  assert.equal(pendingLayoutBackup(link), null);
  await saved;
});

test('a first copy requires the exact verified boot and an independently empty card store', async () => {
  for (const mode of ['occupied', 'unreadable', 'restart', 'foreign-head', 'different-selection',
    'different-build', 'wifi-pending', 'empty', 'no-head']) {
    const { opts, status, link, writes } = fixture();
    if (mode === 'no-head') status.projectHead = '';
    opts.firstInstall = { ...status };
    if (mode === 'restart') opts.firstInstall.bootId = 'another';
    if (mode === 'different-build') opts.firstInstall.buildId = 'another';
    if (mode === 'wifi-pending') status.wifi = { transitionPending: true };
    if (mode === 'foreign-head') opts.firstInstall.projectHead = 'another';
    if (mode === 'unreadable') opts.read = async () => null;
    let reads = 0;
    if (!['occupied', 'unreadable'].includes(mode)) opts.read = async ({ emptyResult }) => {
      reads++;
      if (mode === 'different-selection') link.card.id = 'other';
      return emptyResult;
    };
    const result = await saveInstalledLayoutBackup(opts);
    const allowed = ['empty', 'no-head'].includes(mode);
    assert.equal(writes.length, allowed ? 1 : 0, mode);
    assert.equal(result.ok, allowed, mode);
    if (allowed) assert.equal(reads, 1, mode);
  }
});

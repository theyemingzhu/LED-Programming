import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveCardSessionView } from './cardSessionView.js';
const link = {state:'connected-direct',card:{id:'lw-one'},expectedCard:{id:'lw-one'},readiness:{cardId:'lw-one',bootId:'boot1',runtimePhase:'ready',knownGoodProject:true,commandReady:true,outputReady:true,playbackReady:true,projectId:'art',projectRevision:1,projectFingerprint:'aaa'}};
test('installed authority is independent from a differing draft',()=>{const v=deriveCardSessionView({link,project:{id:'art',revision:2,fingerprint:'bbb'}}); assert.equal(v.summaryCode,'INSTALLED_READY'); assert.equal(v.draft.relationship,'differs'); assert.deepEqual(v.draft.changedDomains,[]); assert.equal(v.capabilities.installedControl,true); assert.equal(v.capabilities.draftEdit,false); assert.equal(v.playback.state,'unknown');});
test('stale, wrong card, old boot, provisional and safe mode never grant installed controls',()=>{for(const l of [{...link,state:'reconnecting'},{...link,expectedCard:{id:'lw-other'}},{...link,validatedBootId:'old'},{...link,readiness:{...link.readiness,provisionalSetup:true}},{...link,readiness:{...link.readiness,safeMode:true}}]) assert.equal(deriveCardSessionView({link:l}).capabilities.installedControl,false);});
test('missing fingerprints are unknown and readiness is not playing',()=>{const v=deriveCardSessionView({link:{...link,readiness:{...link.readiness,projectFingerprint:''}},project:{id:'art'}}); assert.equal(v.draft.relationship,'unknown'); assert.equal(v.playback.state,'unknown');});
test('explicit playlist evidence reports playing',()=>assert.equal(deriveCardSessionView({link:{...link,readiness:{...link.readiness,playlist:{playing:true,patternId:'sun'}}}}).playback.state,'playing'));
test('missing boot and stale status never grant authority or playback claims',()=>{assert.equal(deriveCardSessionView({link:{...link,readiness:{...link.readiness,bootId:''}}}).capabilities.installedControl,false); assert.equal(deriveCardSessionView({link,status:{cardId:'lw-other',bootId:'old',playlist:{playing:true}}}).playback.state,'unknown');});
test('an adapter name, a new local title and a stale card never stand in for the installed name', () => {
  const project = { id: 'art', name: 'New studio title', revision: 1, fingerprint: 'aaa' };
  const namedCard = { ...link, card: { ...link.card, name: 'Workshop controller' } };
  assert.equal(deriveCardSessionView({ link: namedCard, project }).installation.name, 'Installed project');
  const namedProject = { ...namedCard, readiness: { ...link.readiness, projectName: 'Old card title' } };
  const renamed = deriveCardSessionView({ link: namedProject, project });
  assert.equal(renamed.installation.name, 'Old card title');
  assert.equal(renamed.differenceCopy, 'The project names differ.');
  assert.equal(deriveCardSessionView({ link: { ...namedProject, state: 'reconnecting' }, project }).differenceCopy, '');
});

test('a change to the open project takes precedence over the last installed fingerprint', () => {
  const observed = { ...link, readiness: { ...link.readiness, requestedPixels: 5 } };
  const snapshot = { id: 'art', revision: 1, fingerprint: 'aaa', totalPixels: 5 };
  for (const project of [
    { ...snapshot, totalPixels: 6 },
    { ...snapshot, syncedFingerprint: 'aaa', liveFingerprint: 'bbb' },
  ]) {
    const view = deriveCardSessionView({ link: observed, project });
    assert.equal(view.capabilities.installedControl, true);
    assert.equal(view.draft.relationship, 'differs');
    assert.equal(view.capabilities.draftEdit, false);
  }
});
test('installed facts carry exact observation outputs and never take stale status outputs',()=>{
  const observed = {...link,readiness:{...link.readiness,outputs:[{pin:18,pixels:41}],projectName:'Installed art'}};
  const view = deriveCardSessionView({link:observed,project:{id:'draft',totalPixels:55},status:{cardId:'lw-other',bootId:'old',outputs:[{pin:18,pixels:99}]}});
  assert.equal(view.installation.name,'Installed art');
  assert.equal(view.installation.outputs[0].pixels,41);
  assert.deepEqual(deriveCardSessionView({link,status:{cardId:'lw-other',bootId:'old',outputs:[{pixels:99}]}}).installation.outputs,[]);
});
test('an untouched starter draft is not "a draft that differs"', () => {
  // A phone that remembers the card but never opened a design holds only the
  // starter. Telling a client "Your draft differs" about work they never made
  // is a false alarm on a healthy card.
  const v = deriveCardSessionView({ link, project: { id: 'starter', fingerprint: 'bbb', layout: { starterPending: true } } });
  assert.equal(v.draft.relationship, 'none');
  assert.equal(v.differenceCopy, '');
});
test('a renamed or edited starter is owner work, not an untouched starter', async () => {
  const { createProjectLifecycle, markEdited } = await import('./projectLifecycle.js');
  const project = { id: 'starter', fingerprint: 'bbb', layout: { starterPending: true } };
  const fresh = deriveCardSessionView({ link, project, projectLifecycle: createProjectLifecycle() });
  assert.equal(fresh.draft.relationship, 'none');
  const edited = deriveCardSessionView({ link, project, projectLifecycle: markEdited(createProjectLifecycle()) });
  assert.equal(edited.draft.relationship, 'differs');
  assert.notEqual(edited.differenceCopy, '');
});

// L1 (bench card, 2026-11-23): Card Home said "Your draft matches the
// installed project" about a draft opened with one of the card's six looks.
test('never says the draft matches while the card\'s look list could not be read whole', async () => {
  const { noteCardLooksUnreadable, noteCardLooksReadWhole, resetCardLookReadState } = await import('./cardLookReadState.js');
  const project = { id: 'art', revision: 1, fingerprint: 'aaa' };
  const before = deriveCardSessionView({ link, project });
  assert.equal(before.draft.relationship, 'matches', 'fixture: the draft matches by fingerprint');
  noteCardLooksUnreadable('lw-one');
  const after = deriveCardSessionView({ link, project });
  assert.notEqual(after.draft.relationship, 'matches');
  assert.doesNotMatch(after.differenceCopy, /Studio and the card match/);
  noteCardLooksReadWhole('lw-one');
  assert.equal(deriveCardSessionView({ link, project }).draft.relationship, 'matches', 'a whole read restores it');
  resetCardLookReadState();
});

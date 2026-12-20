import test from 'node:test';
import assert from 'node:assert/strict';
import { readPatternEditSession, writePatternEditSession, writePatternLabEditHandoff, consumePatternLabEditHandoff, readProjectStackDraft, writeProjectStackDraft, clearProjectStackDraft, migrateLegacyPatternDraft, stagePatternEditHandoff } from './patternEditSession.js';
function storage() {
  const values = new Map();
  return {
    get length() { return values.size; },
    key: index => [...values.keys()][index] ?? null,
    setItem: (key, value) => values.set(key, value),
    getItem: key => values.get(key) ?? null,
    removeItem: key => values.delete(key),
  };
}
test('working copies survive reopening, stay project scoped and handoff is consumed once', () => {
  const store = storage();
  const value = { draftLooks: { all: { patternId: 'aurora', customSaturation: 0 } }, name: 'Mine' };
  assert.equal(writePatternEditSession('a', 'patterns', value, store).ok, true);
  assert.deepEqual(readPatternEditSession('a', 'patterns', store), value);
  assert.equal(readPatternEditSession('b', 'patterns', store), null);
  writePatternLabEditHandoff('a', value, store);
  assert.deepEqual(consumePatternLabEditHandoff('a', store), value);
  assert.equal(consumePatternLabEditHandoff('a', store), null);
});
test('quota and unavailable storage never report a saved working copy', () => {
  assert.equal(writePatternEditSession('a', 'patterns', {}, null).ok, false);
  assert.equal(writePatternEditSession('a', 'patterns', {}, { setItem() { throw new Error('Quota'); } }).ok, false);
  assert.equal(readPatternEditSession('a', 'patterns', { getItem() { throw new Error('Denied'); } }), null);
});

test('stack drafts survive switching, isolate projects and names, and failed writes retain the prior draft', () => {
 const store=storage(); const first={draftLooks:{s1:{patternId:'fire'}},label:'First'};
 assert.equal(writeProjectStackDraft('p','a',first,store).ok,true);
 writeProjectStackDraft('p','b',{label:'Second'},store);
 writeProjectStackDraft('p','',{label:'New'},store);
 first.draftLooks.s1.patternId='ocean';
 assert.equal(readProjectStackDraft('p','a',store).draftLooks.s1.patternId,'fire');
 assert.equal(readProjectStackDraft('q','a',store),null);
 assert.equal(readProjectStackDraft('p','',store).label,'New');
 const failed={...store,setItem(){throw new Error('Quota');}};
 assert.equal(writeProjectStackDraft('p','a',{label:'Lost'},failed).ok,false);
 assert.equal(readProjectStackDraft('p','a',store).label,'First');
 clearProjectStackDraft('p','a',store);
 assert.equal(readProjectStackDraft('p','a',store),null);
 assert.equal(readProjectStackDraft('p','b',store).label,'Second');
});

test('legacy patterns draft migrates once to the active stack and never another stack', () => {
 const store=storage(); const legacy={draftLooks:{s1:{patternId:'ocean'}},name:'Unsaved legacy'};
 writePatternEditSession('p','patterns',legacy,store);
 const result=migrateLegacyPatternDraft('p','active',store);
 assert.equal(result.ok,true); assert.equal(result.migrated,true);
 assert.deepEqual(readProjectStackDraft('p','active',store),legacy);
 assert.equal(readPatternEditSession('p','patterns',store),null);
 assert.equal(migrateLegacyPatternDraft('p','other',store).migrated,false);
 assert.equal(readProjectStackDraft('p','other',store),null);
 assert.equal(readProjectStackDraft('other-project','active',store),null);
});
test('legacy migration preserves a newer stack draft and never copies stale data after cleanup failure',()=>{
 const store=storage(); writePatternEditSession('p','patterns',{name:'Old'},store);
 writeProjectStackDraft('p','active',{name:'New'},store);
 const noDelete={...store,removeItem(){throw new Error('Read-only cleanup');}};
 assert.equal(migrateLegacyPatternDraft('p','active',noDelete).value.name,'New');
 assert.equal(migrateLegacyPatternDraft('p','another',noDelete).migrated,false);
 assert.equal(readProjectStackDraft('p','another',store),null);
});
test('failed legacy migration retains recoverable data and retries only its claimed stack',()=>{
 const store=storage(); const legacy={name:'Keep me'}; writePatternEditSession('p','patterns',legacy,store);
 const quota={...store,setItem(k,v){if(k.includes(':stack:'))throw new Error('Quota');store.setItem(k,v);}};
 const failed=migrateLegacyPatternDraft('p','active',quota);
 assert.equal(failed.ok,false);assert.deepEqual(failed.value,legacy);
 assert.deepEqual(readPatternEditSession('p','patterns',store),legacy);
 assert.equal(readProjectStackDraft('p','active',store),null);
 assert.equal(migrateLegacyPatternDraft('p','different',store).migrated,false);
 assert.equal(migrateLegacyPatternDraft('p','active',store).migrated,true);
 assert.deepEqual(readProjectStackDraft('p','active',store),legacy);
});

test('card handoff verifies the tab copy without replacing another browser working copy', () => {
  const shared = storage();
  const tab = storage();
  const original = Object.fromEntries(['localStorage', 'sessionStorage'].map(name => [
    name, Object.getOwnPropertyDescriptor(globalThis, name),
  ]));
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: shared });
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: tab });
  try {
    writeProjectStackDraft('handoff-piece', 'look-a', { name: 'This tab' });
    writeProjectStackDraft('handoff-piece', 'look-a', { name: 'Peer draft' }, shared);
    writeProjectStackDraft('other-piece', 'look-b', { name: 'Other project' }, shared);

    const write = tab.setItem;
    tab.setItem = () => {};
    assert.equal(stagePatternEditHandoff('handoff-piece'), false);
    assert.equal(readProjectStackDraft('handoff-piece', 'look-a').name, 'Peer draft');

    tab.setItem = write;
    assert.equal(stagePatternEditHandoff('handoff-piece'), true);
    assert.equal(readProjectStackDraft('handoff-piece', 'look-a').name, 'This tab');
    assert.equal(readProjectStackDraft('handoff-piece', 'look-a', shared).name, 'Peer draft');
    assert.equal(readProjectStackDraft('other-piece', 'look-b', tab), null);

    writeProjectStackDraft('handoff-piece', 'look-a', { name: 'Continued draft' });
    assert.equal(stagePatternEditHandoff('handoff-piece'), true);
    assert.equal(readProjectStackDraft('handoff-piece', 'look-a').name, 'Continued draft');

    tab.setItem = () => {};
    assert.equal(writeProjectStackDraft('handoff-piece', 'look-a', { name: 'Unsaved latest draft' }).ok, false);
    assert.equal(stagePatternEditHandoff('handoff-piece'), false);
    assert.equal(readProjectStackDraft('handoff-piece', 'look-a').name, 'Continued draft');
    tab.setItem = write;
    assert.equal(stagePatternEditHandoff('handoff-piece'), true);
    assert.equal(readProjectStackDraft('handoff-piece', 'look-a').name, 'Unsaved latest draft');

    clearProjectStackDraft('handoff-piece', 'look-a');
    assert.equal(readProjectStackDraft('handoff-piece', 'look-a'), null);
    assert.equal(readProjectStackDraft('handoff-piece', 'look-a', shared).name, 'Peer draft');
  } finally {
    for (const [name, descriptor] of Object.entries(original)) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});

test('card handoff carries a draft this tab read before a peer replaced the shared copy', () => {
  const shared = storage();
  const tab = storage();
  const original = Object.fromEntries(['localStorage', 'sessionStorage'].map(name => [
    name, Object.getOwnPropertyDescriptor(globalThis, name),
  ]));
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: shared });
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: tab });
  try {
    writeProjectStackDraft('handoff-read', 'look', { name: 'Viewed draft' }, shared);
    assert.equal(readProjectStackDraft('handoff-read', 'look').name, 'Viewed draft');
    writeProjectStackDraft('handoff-read', 'look', { name: 'Peer draft' }, shared);
    assert.equal(stagePatternEditHandoff('handoff-read'), true);
    assert.equal(readProjectStackDraft('handoff-read', 'look').name, 'Viewed draft');
    assert.equal(readProjectStackDraft('handoff-read', 'look', shared).name, 'Peer draft');
  } finally {
    for (const [name, descriptor] of Object.entries(original)) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});

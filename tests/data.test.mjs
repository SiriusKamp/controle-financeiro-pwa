import test from 'node:test';
import assert from 'node:assert/strict';

test('demo edits cannot leak to a separate visitor and returned data is detached', async () => {
  const { createDemoStore } = await import('../dist/data.js');
  const a = createDemoStore();
  const b = createDemoStore();
  const original = await b.load();
  const state = await a.load();
  state.transactions.length = 0;
  assert.equal((await a.load()).transactions.length, original.transactions.length);
  await a.saveTransaction({source_id: original.sources[0].id,amount: -35.5,description:'Teste',tag:'Lazer',occurred_on:null});
  assert.equal((await a.load()).transactions.length, original.transactions.length + 1);
  assert.equal((await b.load()).transactions.length, original.transactions.length);
});

test('reimport maps named sources and deduplicates rows atomically', async () => {
  const { createDemoStore } = await import('../dist/data.js');
  const store = createDemoStore();
  const before = await store.load();
  const parsed = { sources:[{id:'temporary',name:before.sources[0].name}],transactions:[{source_id:'temporary',amount:100,occurred_on:null,description:'Import',tag:'',import_key:'test:1'}],investments:[] };
  await store.importData(parsed);
  await store.importData(parsed);
  const after = await store.load();
  assert.equal(after.sources.length,before.sources.length);
  assert.equal(after.transactions.length,before.transactions.length+1);
  assert.equal(after.transactions.at(-1).source_id,before.sources[0].id);
  const invalid = structuredClone(parsed);
  invalid.transactions=[{...parsed.transactions[0],source_id:'missing',import_key:'bad'}];
  await assert.rejects(store.importData(invalid));
  assert.equal((await store.load()).transactions.length, after.transactions.length);
});

test('used sources and foreign identifiers cannot be changed or removed', async () => {
  const { createDemoStore } = await import('../dist/data.js');
  const store = createDemoStore();
  const state = await store.load();
  await assert.rejects(store.deleteSource(state.transactions[0].source_id));
  await assert.rejects(store.saveTransaction({amount:10,source_id:'other-user',occurred_on:null}));
  await assert.rejects(store.saveTransaction({id:'missing',amount:10,source_id:state.sources[0].id}));
  await assert.rejects(store.saveTransaction({amount:0,source_id:state.sources[0].id}));
});

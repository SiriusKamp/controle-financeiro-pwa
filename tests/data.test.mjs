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

test('options are editable and renaming updates only the matching kind of existing record',async()=>{
  const {createDemoStore}=await import('../dist/data.js');
  const store=createDemoStore();
  const before=await store.load();
  assert.ok(before.options?.some(o=>o.kind==='transaction_tag'&&o.name==='Gastos Mensais'));
  const tag=before.options.find(o=>o.kind==='transaction_tag'&&o.name==='Alimentação');
  await store.saveOption({...tag,name:'Mercado'});
  const state=await store.load();
  assert.equal(state.transactions.find(t=>t.id==='d4').tag,'Mercado');
  assert.equal(state.options.some(o=>o.name==='Alimentação'),false);
  const origin=state.options.find(o=>o.kind==='origin_tag'&&o.name==='Reserva');
  await store.saveOption({...origin,name:'Salário'});
  assert.equal((await store.load()).investments[0].origin_tag,'Salário');
  const institution=state.options.find(o=>o.kind==='institution');
  await store.saveOption({...institution,name:'Meu Banco'});
  assert.equal((await store.load()).investments[0].institution,'Meu Banco');
  const monthlyTag=(await store.load()).options.find(o=>o.kind==='transaction_tag'&&o.name==='Gastos Mensais');
  await store.saveOption({...monthlyTag,name:'Mensalidades'});
  await store.saveTransaction({source_id:before.sources[0].id,description:'Nova',amount:-1,tag:'Mensalidades',occurred_on:null});
  assert.equal((await store.load()).options.some(o=>o.name==='Gastos Mensais'),false);
});

test('options reject duplicate, blank and invalid names and cannot remove an option in use',async()=>{
  const {createDemoStore}=await import('../dist/data.js');
  const store=createDemoStore();
  const tag=await store.saveOption({kind:'transaction_tag',name:'Educação'});
  await assert.rejects(store.saveOption({kind:'transaction_tag',name:'Educação'}));
  await assert.rejects(store.saveOption({kind:'transaction_tag',name:'  '}));
  await assert.rejects(store.saveOption({kind:'other-user',name:'Inválido'}));
  const longInstitution=await store.saveOption({kind:'institution',name:'B'.repeat(120)});
  assert.equal(longInstitution.name.length,120);
  await assert.rejects(store.saveOption({kind:'institution',name:'B'.repeat(121)}));
  await assert.rejects(store.saveOption({kind:'transaction_tag',name:'B'.repeat(81)}));
  await store.deleteOption(tag.id);
  const state=await store.load();
  await assert.rejects(store.deleteOption(state.options.find(o=>o.kind==='transaction_tag'&&o.name==='Moradia').id));
});

test('a monthly click creates one salary expense with the click date and concurrent clicks are idempotent',async()=>{
  const {createDemoStore}=await import('../dist/data.js');
  let now=new Date('2026-12-03T15:00:00Z');
  const store=createDemoStore({now:()=>now});
  const before=await store.load();
  const template=await store.saveMonthlyExpense({description:'Pós Graduação',source_id:before.sources.find(s=>s.name==='Salário').id,tag:'Gastos Mensais',amount:370,active:true});
  const [a,b]=await Promise.all([store.payMonthlyExpense(template.id),store.payMonthlyExpense(template.id)]);
  assert.equal(a.transaction_id,b.transaction_id);
  assert.deepEqual([a.already_paid,b.already_paid],[false,true]);
  let state=await store.load();
  const payment=state.transactions.find(t=>t.id===a.transaction_id);
  assert.equal(payment.amount,-370);
  assert.equal(payment.occurred_on,'2026-12-03');
  assert.equal(payment.competence_month,'2026-12-01');
  assert.equal(payment.tag,'Gastos Mensais');
  assert.equal(payment.source_id,template.source_id);
  assert.equal(state.transactions.length,before.transactions.length+1);
  await store.saveMonthlyExpense({...template,amount:400});
  assert.equal((await store.load()).transactions.find(t=>t.id===a.transaction_id).amount,-370);
  now=new Date('2027-01-01T03:01:00Z');
  const jan=await store.payMonthlyExpense(template.id);
  state=await store.load();
  assert.equal(jan.already_paid,false);
  assert.equal(state.transactions.find(t=>t.id===jan.transaction_id).amount,-400);
  assert.equal(state.transactions.find(t=>t.id===jan.transaction_id).occurred_on,'2027-01-01');
  assert.equal(state.transactions.find(t=>t.id===jan.transaction_id).competence_month,'2027-01-01');
});

test('pause preserves paid history, source ownership and deletion constraints stay enforced',async()=>{
  const {createDemoStore}=await import('../dist/data.js');
  const store=createDemoStore({now:()=>new Date('2026-12-03T15:00:00Z')});
  const before=await store.load();
  await assert.rejects(store.saveMonthlyExpense({description:'X',source_id:'other-user',amount:370,tag:'',active:true}));
  await assert.rejects(store.saveMonthlyExpense({description:'X',source_id:before.sources[0].id,amount:0,tag:'',active:true}));
  const source=await store.saveSource({name:'Só mensal',color:'#0d9488',is_reserved:false});
  const expense=await store.saveMonthlyExpense({description:'Curso',source_id:source.id,tag:'Gastos Mensais',amount:370,active:true});
  await assert.rejects(store.deleteSource(source.id));
  const paid=await store.payMonthlyExpense(expense.id);
  await assert.rejects(store.saveTransaction({...((await store.load()).transactions.find(t=>t.id===paid.transaction_id)),amount:370}));
  await store.deleteMonthlyExpense(expense.id);
  await assert.rejects(store.payMonthlyExpense(expense.id));
  assert.ok((await store.load()).transactions.some(t=>t.id===paid.transaction_id));
  await store.saveMonthlyExpense({...expense,active:true});
  await store.deleteTransaction(paid.transaction_id);
  assert.equal((await store.payMonthlyExpense(expense.id)).already_paid,false);
});

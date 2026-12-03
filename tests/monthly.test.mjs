import test from 'node:test';
import assert from 'node:assert/strict';
const monthly = await import('../dist/monthly.js').catch(e=>{if(e.code==='ERR_MODULE_NOT_FOUND') return {}; throw e;});

test('the financial date uses Sao Paulo across the UTC month and year boundary',()=>{
  assert.equal(monthly.financeToday?.(new Date('2027-01-01T01:59:00Z')),'2026-12-31');
  assert.equal(monthly.financeToday?.(new Date('2027-01-01T03:00:00Z')),'2027-01-01');
});

test('monthly payment status uses competence and becomes pending in the next month',()=>{
  const expenses=[{id:'postgrad',description:'Pós Graduação',amount:370,active:true}];
  const transactions=[{id:'tx1',monthly_expense_id:'postgrad',competence_month:'2026-12-01',occurred_on:'2026-12-03',amount:-370}];
  const dec=monthly.monthlyStatus?.(expenses,transactions,'2026-12-03');
  assert.deepEqual(dec?.[0],{...expenses[0],paid:true,paid_on:'2026-12-03',transaction_id:'tx1'});
  const jan=monthly.monthlyStatus?.(expenses,transactions,'2027-01-03');
  assert.deepEqual(jan?.[0],{...expenses[0],paid:false,paid_on:null,transaction_id:null});
});

test('unrelated and positive transactions do not mark a monthly expense as paid',()=>{
  const expense={id:'postgrad',amount:370,active:true};
  const txs=[{id:'x',monthly_expense_id:'other',competence_month:'2026-12-01',amount:-370}, {id:'y',monthly_expense_id:'postgrad',competence_month:'2026-12-01',amount:370}];
  assert.equal(monthly.monthlyStatus?.([expense],txs,'2026-12-03')?.[0].paid,false);
});

test('a removed payment becomes pending without changing the monthly template',()=>{
  const expense={id:'postgrad',amount:370,active:false};
  const status=monthly.monthlyStatus?.([expense],[],'2026-12-03');
  assert.equal(status?.[0].paid,false);
  assert.equal(status?.[0].active,false);
});

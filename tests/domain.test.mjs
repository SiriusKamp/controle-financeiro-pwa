import test from 'node:test';
import assert from 'node:assert/strict';

const domain = await import('../dist/domain.js').catch(error => {
  if (error.code === 'ERR_MODULE_NOT_FOUND') return {};
  throw error;
});

test('totals keep positive savings in income and use positive expense presentation', () => {
  assert.deepEqual(domain.totals?.([
    { amount: 120 }, { amount: -35 }, { amount: 40 },
    { amount: -0.1 }, { amount: -0.2 },
  ]), { income: 160, expense: 35.3, balance: 124.7 });
});

test('source balances retain independent monetary columns and empty sources', () => {
  assert.deepEqual(domain.sourceSummary?.([
    { id: 'salary', name: 'Salário' },
    { id: 'reserve', name: 'Dinheiro Guardar', is_reserved: true },
    { id: 'other', name: 'Outros' },
  ], [
    { source_id: 'salary', amount: 300 },
    { source_id: 'salary', amount: -25.15 },
    { source_id: 'reserve', amount: 80 },
  ]), [
    { id: 'salary', name: 'Salário', income: 300, expense: 25.15, balance: 274.85 },
    { id: 'reserve', name: 'Dinheiro Guardar', is_reserved: true, income: 80, expense: 0, balance: 80 },
    { id: 'other', name: 'Outros', income: 0, expense: 0, balance: 0 },
  ]);
});

test('monthly series handles year boundaries and excludes records with no known date', () => {
  const series = domain.monthlySeries?.([
    { occurred_on: '2025-12-31', amount: 10 },
    { occurred_on: '2026-01-01', amount: -3.5 },
    { occurred_on: null, amount: 99 },
    { occurred_on: '2026-02-01', amount: 50 },
  ], 3, '2026-01-15');
  assert.deepEqual(series?.map(({ month, income, expense }) => ({ month, income, expense })), [
    { month: '2025-11', income: 0, expense: 0 },
    { month: '2025-12', income: 10, expense: 0 },
    { month: '2026-01', income: 0, expense: 3.5 },
  ]);
});

const investment = { principal_amount: 1000, quantity: 1, purchased_on: '2025-01-01', redeemed_on: null };

test('CDI uses human percentages and requires an explicitly supplied CDI', () => {
  const inv = { ...investment, investment_type: 'cdi', rate_value: 130 };
  assert.deepEqual(domain.estimateInvestment?.(inv, 10, '2026-01-01'), {
    gain: 130, monthlyDividend: 0, finalValue: 1130, annualRate: 13,
  });
  assert.deepEqual(domain.estimateInvestment?.(inv, null, '2026-01-01'), {
    gain: null, monthlyDividend: 0, finalValue: null, annualRate: null,
  });
});

test('monthly interest compounds rather than multiplying the monthly rate by twelve', () => {
  const result = domain.estimateInvestment?.({ ...investment, investment_type: 'monthly', rate_value: 1 }, null, '2026-01-01');
  assert.equal(result?.gain, 126.83);
  assert.equal(result?.finalValue, 1126.83);
  assert.ok(Math.abs((result?.annualRate ?? 0) - 12.68250301319698) < 1e-9);
});

test('projection starts at a future purchase and stops at a future redemption', () => {
  const result = domain.estimateInvestment?.({
    ...investment, purchased_on: '2026-04-01', redeemed_on: '2026-07-01',
    investment_type: 'annual', rate_value: 12,
  }, null, '2026-01-01');
  assert.equal(result?.gain, 28.66);
  assert.equal(result?.finalValue, 1028.66);
});

test('redeemed positions stop generating interest and dividends', () => {
  assert.deepEqual(domain.estimateInvestment?.({
    ...investment, redeemed_on: '2025-12-31', investment_type: 'dividend',
    quantity: 20, dividend_per_unit: 3, dividend_frequency: 'monthly',
  }, null, '2026-01-01'), { gain: 0, monthlyDividend: 0, finalValue: 1000, annualRate: null });
});

test('dividends normalize frequency and remain separate from annual interest rates', () => {
  assert.deepEqual(domain.estimateInvestment?.({
    ...investment, investment_type: 'dividend', quantity: 20,
    dividend_per_unit: 3, dividend_frequency: 'quarterly',
  }, null, '2026-01-01'), { gain: 240, monthlyDividend: 20, finalValue: 1240, annualRate: null });
});

test('generic Taxa percent has no invented period even with a future redemption', () => {
  const inv = { ...investment, investment_type: 'fixed', rate_value: 75 };
  assert.deepEqual(domain.estimateInvestment?.(inv, null, '2026-01-01'), {
    gain: null, monthlyDividend: 0, finalValue: null, annualRate: null,
  });
  assert.deepEqual(domain.estimateInvestment?.({ ...inv, redeemed_on: '2026-06-01' }, null, '2026-01-01'), {
    gain: null, monthlyDividend: 0, finalValue: null, annualRate: null,
  });
});

test('unconfigured rates preserve principal and zero is a valid configured rate', () => {
  assert.deepEqual(domain.estimateInvestment?.({ ...investment, investment_type: 'none', rate_value: null }, null, '2026-01-01'), {
    gain: 0, monthlyDividend: 0, finalValue: 1000, annualRate: null,
  });
  assert.deepEqual(domain.estimateInvestment?.({ ...investment, investment_type: 'annual', rate_value: 0 }, null, '2026-01-01'), {
    gain: 0, monthlyDividend: 0, finalValue: 1000, annualRate: 0,
  });
});

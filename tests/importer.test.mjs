import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const importer = await import('../dist/importer.js').catch(error => {
  if (error.code === 'ERR_MODULE_NOT_FOUND') return {};
  throw error;
});

const financialHeaders = ['Data', 'Descrição', 'Tag', 'Décimo', 'Salário', 'Dinheiro Guardar', 'Contas Fixas', 'Gastos Gerais', 'Total da Linha'];
const houseHeaders = ['Quantidade', 'Entrada', 'Data Entrada', 'Data Saída (Opcional)', 'Taxa', '% CDI', '% Ano', 'Local'];
const cell = (v, extra = {}) => ({ v, t: typeof v === 'number' ? 'n' : v instanceof Date ? 'd' : 's', ...extra });

function workbookFixture() {
  const finance = { '!ref': 'B2:M42' };
  const house = { '!ref': 'B2:L42' };
  financialHeaders.forEach((v, i) => { finance[`${String.fromCharCode(66 + i)}8`] = cell(v); });
  houseHeaders.forEach((v, i) => { house[`${String.fromCharCode(66 + i)}8`] = cell(v); });
  Object.assign(finance, {
    B9: cell(new Date('2026-11-20T00:00:00Z')), C9: cell('Entrada'), D9: cell('Trabalho'), E9: cell(100),
    D10: cell('Moradia'), F10: cell(-20.25),
    B11: cell(46353, { z: 'dd/mm/yyyy', f: 'DATE(2026,11,27)' }), C11: cell('Guardado'), G11: cell(40),
    B39: cell('2026-12-01'), C39: cell('Linha adicionada'), E39: cell(7), F39: cell(-2),
    B42: cell('Total Geral'), E42: cell(107, { f: 'SUM(E9:E41)' }),
    L9: cell('Resumo lateral'), M9: cell(9999),
  });
  Object.assign(house, {
    B9: cell(1), C9: cell(40), D9: cell(new Date('2026-11-27T00:00:00Z')),
    G9: cell(1.3, { z: '0.00%' }), I9: cell('Instituição'),
    B42: cell(1, { f: 'SUM(B9:B41)' }), C42: cell(40, { f: 'SUM(C9:C41)' }),
  });
  return { SheetNames: ['CasA', 'Controle Financeiro'], Sheets: { CasA: house, 'Controle Financeiro': finance } };
}

test('import preserves source columns, undated rows and dynamic rows while excluding totals', () => {
  const result = importer.parseWorkbook?.(workbookFixture());
  assert.equal(result?.sources.length, 5);
  assert.equal(result?.transactions.length, 5);
  assert.equal(result?.transactions.reduce((sum, tx) => sum + tx.amount, 0), 124.75);
  const missingDate = result?.transactions.find(tx => tx.tag === 'Moradia');
  assert.equal(missingDate?.occurred_on, null);
  assert.equal(missingDate?.description, '');
  assert.equal(result?.sources.find(s => s.id === missingDate?.source_id)?.name, 'Salário');
  assert.equal(result?.transactions.find(tx => tx.description === 'Guardado')?.occurred_on, '2026-11-27');
  assert.equal(result?.sources.filter(s => s.is_reserved).length, 1);
  assert.ok(result?.warnings.some(w => /data/i.test(w)));
});

test('Casa CDI imports ratio as human percent without linking or doubling the reserve', () => {
  const result = importer.parseWorkbook?.(workbookFixture());
  assert.equal(result?.investments.length, 1);
  assert.equal(result?.investments[0].investment_type, 'cdi');
  assert.equal(result?.investments[0].rate_value, 130);
  assert.equal(result?.investments[0].principal_amount, 40);
  assert.equal(result?.investments[0].origin_tag, '');
  assert.equal(result?.investments[0].redeemed_on, null);
  assert.equal(result?.transactions.filter(tx => tx.amount === 40).length, 1);
});

test('wrapped summary formulas are excluded instead of reported as incomplete contributions', () => {
  const wb = workbookFixture();
  wb.Sheets.CasA.C42.f = 'IFERROR(SUM(C9:C41), 0)';
  const result = importer.parseWorkbook?.(wb);
  assert.equal(result?.investments.length, 1);
  assert.equal(result?.warnings.some(warning => /CasA.*42/.test(warning)), false);
});

test('imports have repeatable keys for duplicate prevention and never manufacture a missing date', () => {
  const wb = workbookFixture();
  delete wb.Sheets.CasA.D9;
  const first = importer.parseWorkbook?.(wb);
  const second = importer.parseWorkbook?.(wb);
  assert.ok(first?.transactions[0].import_key);
  assert.deepEqual(first?.transactions.map(tx => tx.import_key), second?.transactions.map(tx => tx.import_key));
  assert.equal(first?.investments.length, 0);
  assert.ok(first?.warnings.some(w => /CasA.*9.*data/i.test(w)));
});

test('a generic Taxa percent without a period remains unclassified and warns', () => {
  const wb = workbookFixture();
  delete wb.Sheets.CasA.G9;
  wb.Sheets.CasA.F9 = cell(0.12, { z: '0.00%' });
  const result = importer.parseWorkbook?.(wb);
  assert.equal(result?.investments[0].investment_type, 'fixed');
  assert.equal(result?.investments[0].rate_value, 12);
  assert.ok(result?.warnings.some(w => /Taxa.*periodicidade/i.test(w)));
});

test('multiple rate cells are rejected instead of silently losing a rate', () => {
  const wb = workbookFixture();
  wb.Sheets.CasA.H9 = cell(0.12, { z: '0.00%' });
  assert.throws(() => importer.parseWorkbook?.(wb), /CasA.*9.*taxa|CasA.*9.*F.*G.*H/i);
});

test('the importer rejects a workbook with the wrong monetary headers', () => {
  const wb = workbookFixture();
  wb.Sheets['Controle Financeiro'].E8 = cell('Outro layout');
  assert.throws(() => importer.parseWorkbook?.(wb), /cabeçalhos|layout/i);
});

test('zero-valued cells are skipped so blank placeholder formulas cannot abort a valid import', () => {
  const wb = workbookFixture();
  wb.Sheets['Controle Financeiro'].G39 = cell(0, { f: 'IF(1=0,1,0)' });
  const result = importer.parseWorkbook(wb);
  assert.equal(result.transactions.length, 5);
  assert.equal(result.transactions.some(tx => tx.amount === 0), false);
  assert.ok(result.warnings.some(w => /39.*zero/i.test(w)));
});

const vendorPath = new URL('../dist/vendor/xlsx.full.min.js', import.meta.url);
test('local XLSX reader roundtrips actual zipped workbook bytes with dates and formatted percentages', {
  skip: !fs.existsSync(vendorPath) ? 'Local XLSX reader is still being supplied by root.' : false,
}, () => {
  const context = vm.createContext({ console, Uint8Array, ArrayBuffer, Date, TextEncoder, TextDecoder, setTimeout });
  vm.runInContext(fs.readFileSync(vendorPath, 'utf8'), context);
  const XLSX = context.XLSX;
  const fixture = workbookFixture();
  const bytes = XLSX.write(fixture, { type: 'array', bookType: 'xlsx' });
  const parsed = XLSX.read(bytes, { type: 'array', cellDates: true, cellNF: true });
  const result = importer.parseWorkbook?.(parsed);
  assert.equal(result?.transactions.length, 5);
  assert.equal(result?.investments[0].rate_value, 130);
  assert.equal(result?.transactions.find(tx => tx.description === 'Guardado')?.occurred_on, '2026-11-27');
});

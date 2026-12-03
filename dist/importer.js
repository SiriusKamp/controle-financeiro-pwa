const FINANCE_HEADERS = ['Data', 'Descrição', 'Tag', 'Décimo', 'Salário', 'Dinheiro Guardar', 'Contas Fixas', 'Gastos Gerais', 'Total da Linha'];
const HOUSE_HEADERS = ['Quantidade', 'Entrada', 'Data Entrada', 'Data Saída (Opcional)', 'Taxa', '% CDI', '% Ano', 'Local'];
const SOURCE_COLUMNS = [
  { column: 'E', id: 'import-source-decimo', name: 'Décimo', color: '#8c77ac', is_reserved: false },
  { column: 'F', id: 'import-source-salario', name: 'Salário', color: '#628879', is_reserved: false },
  { column: 'G', id: 'import-source-dinheiro-guardar', name: 'Dinheiro Guardar', color: '#487e87', is_reserved: true },
  { column: 'H', id: 'import-source-contas-fixas', name: 'Contas Fixas', color: '#b28b62', is_reserved: false },
  { column: 'I', id: 'import-source-gastos-gerais', name: 'Gastos Gerais', color: '#9e6f79', is_reserved: false },
];

const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
const present = cell => cell && cell.v !== undefined && cell.v !== null && cell.v !== '';
const text = cell => present(cell) ? String(cell.v) : '';
const numeric = cell => present(cell) && typeof cell.v === 'number' && Number.isFinite(cell.v) ? cell.v : null;

function sheetByName(workbook, expected) {
  const name = Object.keys(workbook.Sheets || {}).find(candidate => normalize(candidate) === normalize(expected));
  if (!name) throw new Error(`Aba "${expected}" não encontrada. Importe a planilha original com as duas abas.`);
  return workbook.Sheets[name];
}

function validateHeaders(sheet, expected, name) {
  expected.forEach((header, index) => {
    const address = `${String.fromCharCode(66 + index)}8`;
    if (normalize(text(sheet[address])) !== normalize(header)) {
      throw new Error(`O layout da aba ${name} é diferente: cabeçalhos esperados na linha 8 (${address}: ${header}).`);
    }
  });
}

function dataRows(sheet) {
  return [...new Set(Object.keys(sheet).flatMap(address => {
    const match = /^[B-I](\d+)$/.exec(address);
    return match && Number(match[1]) >= 9 ? [Number(match[1])] : [];
  }))].sort((a, b) => a - b);
}

function validIso(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
}

function dateFromCell(cell, date1904 = false) {
  if (!present(cell)) return null;
  const value = cell.v;
  if (Object.prototype.toString.call(value) === '[object Date]') {
    return Number.isFinite(value.getTime()) ? validIso(value.toISOString().slice(0, 10)) : null;
  }
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < 2_958_466) {
    // Excel's normal epoch includes its historical 1900 leap-day convention.
    const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
    return validIso(new Date(epoch + Math.floor(value) * 86_400_000).toISOString().slice(0, 10));
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const brazilian = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);
  return validIso(brazilian ? `${brazilian[3]}-${brazilian[2]}-${brazilian[1]}` : trimmed);
}

function percentFromCell(cell) {
  const value = numeric(cell);
  if (value === null) return null;
  return Number((value * (String(cell.z || '').includes('%') ? 100 : 1)).toPrecision(14));
}

function isTotalRow(sheet, row, house = false) {
  if (/^total(?:\s|$)/i.test(text(sheet[`B${row}`]).trim())) return true;
  return house && /\b(?:SUM|SUBTOTAL|AGGREGATE)\s*\(\s*\$?C\$?\d+\s*:/i.test(sheet[`C${row}`]?.f || '');
}

// Stable content keys survive row reordering. An occurrence suffix preserves identical real entries.
function recordKey(prefix, record, occurrences) {
  let hash = 0xcbf29ce484222325n;
  for (const char of JSON.stringify(record)) {
    hash ^= BigInt(char.codePointAt(0));
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  const base = `${prefix}-${hash.toString(16).padStart(16, '0')}`;
  const occurrence = (occurrences.get(base) || 0) + 1;
  occurrences.set(base, occurrence);
  return `${base}-${occurrence}`;
}

export function parseWorkbook(workbook) {
  const finance = sheetByName(workbook || {}, 'Controle Financeiro');
  const house = sheetByName(workbook || {}, 'CasA');
  validateHeaders(finance, FINANCE_HEADERS, 'Controle Financeiro');
  validateHeaders(house, HOUSE_HEADERS, 'CasA');
  const warnings = [];
  const transactions = [];
  const investments = [];
  const occurrences = new Map();
  const date1904 = Boolean(workbook.Workbook?.WBProps?.date1904);

  for (const row of dataRows(finance)) {
    if (isTotalRow(finance, row)) continue;
    const hasMoney = SOURCE_COLUMNS.some(source => present(finance[`${source.column}${row}`]));
    if (!hasMoney) continue;
    const occurred_on = dateFromCell(finance[`B${row}`], date1904);
    const description = text(finance[`C${row}`]);
    const tag = text(finance[`D${row}`]);
    if (!occurred_on) warnings.push(`Controle Financeiro, linha ${row}: data ausente ou inválida; o lançamento foi mantido sem data.`);
    if (!description.trim()) warnings.push(`Controle Financeiro, linha ${row}: descrição ausente; o campo foi mantido vazio.`);
    for (const source of SOURCE_COLUMNS) {
      const sourceCell = finance[`${source.column}${row}`];
      if (!present(sourceCell)) continue;
      const amount = numeric(sourceCell);
      if (amount === null) throw new Error(`Controle Financeiro, linha ${row}: valor monetário não numérico na coluna ${source.column}.`);
      if (Math.round(amount * 100) === 0) {
        warnings.push(`Controle Financeiro, linha ${row}: valor zero na coluna ${source.column} não representa movimentação e foi ignorado.`);
        continue;
      }
      const record = { source_id: source.id, description, tag, amount, occurred_on };
      const key = recordKey('xlsx-financeiro', record, occurrences);
      transactions.push({ id: key, ...record, import_key: key });
    }
  }

  for (const row of dataRows(house)) {
    if (isTotalRow(house, row, true)) continue;
    if (!present(house[`C${row}`])) continue;
    const principal = numeric(house[`C${row}`]);
    if (principal === null || principal < 0) throw new Error(`CasA, linha ${row}: Entrada deve conter um número positivo ou zero.`);
    const purchased_on = dateFromCell(house[`D${row}`], date1904);
    if (!purchased_on) {
      warnings.push(`CasA, linha ${row}: data de entrada ausente ou inválida. Corrija a data para importar este aporte.`);
      continue;
    }
    const redeemed_on = dateFromCell(house[`E${row}`], date1904);
    if (present(house[`E${row}`]) && !redeemed_on) throw new Error(`CasA, linha ${row}: data de saída inválida.`);
    if (redeemed_on && redeemed_on < purchased_on) throw new Error(`CasA, linha ${row}: data de saída anterior à entrada.`);
    const quantity = numeric(house[`B${row}`]);
    if (quantity === null || quantity <= 0) throw new Error(`CasA, linha ${row}: Quantidade deve conter um número maior que zero.`);
    const rates = ['F', 'G', 'H'].filter(column => present(house[`${column}${row}`]));
    if (rates.length > 1) throw new Error(`CasA, linha ${row}: há mais de uma taxa entre F (Taxa), G (% CDI) e H (% Ano). Escolha uma taxa antes de importar para não perder dados.`);
    const column = rates[0];
    const rate_value = column ? percentFromCell(house[`${column}${row}`]) : null;
    if (column && rate_value === null) throw new Error(`CasA, linha ${row}: taxa não numérica na coluna ${column}.`);
    const investment_type = { F: 'fixed', G: 'cdi', H: 'annual' }[column] || 'none';
    if (column === 'F') warnings.push(`CasA, linha ${row}: Taxa percentual sem periodicidade informada; escolha mensal ou anual para calcular projeções.`);
    const record = {
      name: 'CasA', investment_type, quantity, principal_amount: principal, purchased_on,
      redeemed_on, rate_value, institution: text(house[`I${row}`]), origin_tag: '',
      dividend_per_unit: null, dividend_frequency: 'monthly',
    };
    const key = recordKey('xlsx-casa', record, occurrences);
    investments.push({ id: key, ...record, import_key: key });
  }

  return { sources: SOURCE_COLUMNS.map(({ column, ...source }) => ({ ...source })), transactions, investments, warnings };
}

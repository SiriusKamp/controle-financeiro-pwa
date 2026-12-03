// Monetary summaries use integer cents. Savings keep the signs supplied by the workbook.
const cents = value => typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 100) : 0;
const money = value => Math.round((value + Number.EPSILON) * 100) / 100;
const configuredNumber = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
const DAY = 86_400_000;

function dateValue(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? parsed : null;
}

function addMonths(date, months) {
  const day = date.getUTCDate();
  const result = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

export function totals(transactions = []) {
  let income = 0;
  let expense = 0;
  for (const transaction of transactions) {
    const amount = cents(transaction.amount);
    if (amount >= 0) income += amount;
    else expense -= amount;
  }
  return { income: income / 100, expense: expense / 100, balance: (income - expense) / 100 };
}

export function sourceSummary(sources = [], transactions = []) {
  return sources.map(source => ({ ...source, ...totals(transactions.filter(transaction => transaction.source_id === source.id)) }));
}

export function monthlySeries(transactions = [], months = 6, today = new Date().toISOString().slice(0, 10)) {
  const current = dateValue(today);
  if (!current) throw new Error('Data de referência inválida.');
  const count = Math.max(0, Math.floor(Number(months) || 0));
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() - count + index + 1, 1));
    const month = date.toISOString().slice(0, 7);
    const summary = totals(transactions.filter(transaction => dateValue(transaction.occurred_on) && transaction.occurred_on.slice(0, 7) === month));
    return {
      month,
      label: new Intl.DateTimeFormat('pt-BR', { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(date).replace('.', ''),
      income: summary.income,
      expense: summary.expense,
    };
  });
}

// Gross forward estimate, with no taxes, fees, inflation or reinvested dividends.
// Partial periods use actual calendar days / 365; the entered rate is never guessed.
export function estimateInvestment(investment, cdiAnnualPercent, asOf, horizonMonths = 12) {
  const unknown = { gain: null, monthlyDividend: 0, finalValue: null, annualRate: null };
  const principal = Number(investment.principal_amount);
  const today = dateValue(asOf);
  const purchase = dateValue(investment.purchased_on);
  const redemption = investment.redeemed_on ? dateValue(investment.redeemed_on) : null;
  if (!configuredNumber(investment.principal_amount) || principal < 0 || !today || !purchase || (investment.redeemed_on && !redemption)) return unknown;
  const unchanged = { gain: 0, monthlyDividend: 0, finalValue: money(principal), annualRate: null };
  if (redemption && redemption <= today) return unchanged;

  const horizon = Math.max(0, Math.floor(Number(horizonMonths) || 0));
  const horizonEnd = addMonths(today, horizon);
  const start = purchase > today ? purchase : today;
  const end = redemption && redemption < horizonEnd ? redemption : horizonEnd;
  const days = Math.max(0, (end - start) / DAY);
  const years = days / 365;
  const type = investment.investment_type;
  if (type === 'none' || days === 0) return unchanged;

  if (type === 'dividend') {
    const frequencyMonths = { monthly: 1, quarterly: 3, semiannual: 6, annual: 12 }[investment.dividend_frequency];
    if (!frequencyMonths || !configuredNumber(investment.dividend_per_unit) || !configuredNumber(investment.quantity)) return unknown;
    const perUnit = Number(investment.dividend_per_unit);
    const quantity = Number(investment.quantity);
    if (perUnit < 0 || quantity < 0) return unknown;
    const monthlyAmount = quantity * perUnit / frequencyMonths;
    const gain = money(monthlyAmount * years * 12);
    return { gain, monthlyDividend: money(monthlyAmount), finalValue: money(principal + gain), annualRate: null };
  }

  // The original "Taxa" column is percentage-formatted but has no stated period.
  // Keep it as fixed/unclassified until the person chooses annual or monthly.
  if (type === 'fixed' || !configuredNumber(investment.rate_value)) return unknown;
  const rate = Number(investment.rate_value);
  let annualRate;
  if (type === 'cdi') {
    if (!configuredNumber(cdiAnnualPercent)) return unknown;
    annualRate = Number(cdiAnnualPercent) * rate / 100;
  } else if (type === 'annual') {
    annualRate = rate;
  } else if (type === 'monthly') {
    if (rate <= -100) return unknown;
    annualRate = ((1 + rate / 100) ** 12 - 1) * 100;
  } else return unknown;
  if (!Number.isFinite(annualRate) || annualRate <= -100) return unknown;
  const gain = money(principal * ((1 + annualRate / 100) ** years - 1));
  if (!Number.isFinite(gain)) return unknown;
  return { gain, monthlyDividend: 0, finalValue: money(principal + gain), annualRate };
}

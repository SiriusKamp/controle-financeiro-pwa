// O lembrete e a baixa usam a mesma data financeira, independentemente do fuso do aparelho.
export function financeToday(now = new Date()) {
  const values = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(now).filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function monthlyStatus(expenses = [], transactions = [], today = financeToday()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error('Data financeira inválida.');
  const competence = `${today.slice(0, 7)}-01`;
  return expenses.map(expense => {
    const payment = transactions.find(transaction => transaction.monthly_expense_id === expense.id
      && transaction.competence_month === competence && Number(transaction.amount) < 0);
    return { ...expense, paid: Boolean(payment), paid_on: payment?.occurred_on || null, transaction_id: payment?.id || null };
  });
}

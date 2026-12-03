import { configured, cloudStore, createDemoStore, getSession, onAuthChange, signIn, signUp, requestPasswordReset, updatePassword, signOut } from './data.js';
import { totals, sourceSummary, monthlySeries, estimateInvestment } from './domain.js';
import { parseWorkbook } from './importer.js';
import { financeToday as localToday, monthlyStatus } from './monthly.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const escape = (value = '') => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const brl = value => new Intl.NumberFormat('pt-BR', { style:'currency', currency:'BRL' }).format(Number(value) || 0);
const number = value => new Intl.NumberFormat('pt-BR', { maximumFractionDigits:4 }).format(Number(value) || 0);
const percent = value => new Intl.NumberFormat('pt-BR', { maximumFractionDigits:1 }).format(Number(value) || 0);
const dateLabel = value => value ? String(value).slice(0,10).split('-').reverse().join('/') : '';
const color = value => /^#[a-f\d]{6}$/i.test(value || '') ? value : '#719c87';
const numeric = (form, name) => { const raw = form.get(name); return raw === '' || raw == null ? null : Number(raw); };
const icons = {
  plus:'<path d="M12 5v14M5 12h14"/>', upload:'<path d="M12 16V3m-5 5 5-5 5 5M4 15v6h16v-6"/>',
  arrow:'<path d="M5 12h14m-5-5 5 5-5 5"/>', income:'<path d="M5 8h14M8 5 5 8l3 3m8 2 3 3-3 3M5 16h14"/>',
  up:'<path d="m7 14 5-5 5 5M12 9v11M5 4h14"/>', down:'<path d="m7 10 5 5 5-5M12 15V4M5 20h14"/>',
  wallet:'<path d="M20 8H5a2 2 0 0 1 0-4h13v4M4 4v16h16V8M20 12h-5v4h5"/>',
  house:'<path d="m3 11 9-8 9 8M5 10v11h14V10M9 21v-8h6v8"/>',
  edit:'<path d="m15 4 5 5M4 20l4-1L21 6a2 2 0 0 0-5-3L3 16l-1 5 5-1M13 6l5 5"/>',
  trash:'<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
  refresh:'<path d="M20 9a8 8 0 0 0-14-4L3 8m0-5v5h5m-4 7a8 8 0 0 0 14 4l3-3m0 5v-5h-5"/>'
};
const icon = name => `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">${icons[name] || icons.wallet}</svg>`;
const emptyData = () => ({ sources:[], transactions:[], investments:[], options:[], monthly_expenses:[], settings:{ cdi_annual_percent:null, house_goal:null } });
const state = { view:'summary', mode:null, store:null, data:emptyData(), session:null, authMode:'signin', filters:{ month:'', source:'', tag:'', search:'' }, houseFilters:{ institution:'',tag:'' }, monthlyFilter:'active', pendingMonthly:new Set(), pendingImport:null, loaded:false };
const typeNames = { cdi:'% do CDI', annual:'% ao ano', monthly:'% ao mês', fixed:'Taxa (%) · período não informado', dividend:'Dividendos', none:'Sem taxa informada' };
let toastTimer, installPrompt, deleteAction, optionContext, renderedMonthlyDate, loadVersion = 0, accountEpoch = 0;
const optionKinds = {
  transaction_tag:{ label:'TAG', title:'TAGs de lançamentos', manage:'Gerenciar TAGs', maxLength:80 },
  institution:{ label:'Instituição', title:'Instituições da Casa', manage:'Gerenciar instituições', maxLength:120 },
  origin_tag:{ label:'TAG de origem', title:'TAGs de origem da Casa', manage:'Gerenciar TAGs de origem', maxLength:80 }
};

function notify(message, error = false) {
  clearTimeout(toastTimer); const toast = $('#toast'); toast.textContent = message; toast.classList.toggle('error', error); toast.hidden = false;
  toastTimer = setTimeout(() => { toast.hidden = true; }, error ? 8000 : 4500);
}
function friendlyError(error) {
  const message = String(error?.message || error || '');
  if (/invalid login credentials/i.test(message)) return 'E-mail ou senha incorretos. Confira os dados e tente novamente.';
  if (/email not confirmed/i.test(message)) return 'Confirme seu e-mail antes de entrar. Verifique também a caixa de spam.';
  if (/already registered|already been registered/i.test(message)) return 'Este e-mail já tem uma conta. Entre ou recupere sua senha.';
  if (/rate limit|too many requests|over_email_send_rate_limit|security purposes/i.test(message)) return 'Aguarde alguns minutos antes de tentar novamente.';
  if (/password.*(short|least)|weak password/i.test(message)) return 'Escolha uma senha com pelo menos 8 caracteres.';
  if (/fetch|network|offline|failed to load/i.test(message)) return 'Não foi possível conectar. Confira sua internet e tente novamente.';
  if (/foreign key|violates.*constraint|source.*used/i.test(message)) return 'Esta origem está em uso. Altere ou exclua seus lançamentos antes de removê-la.';
  if (/row.level|permission|unauthorized|jwt|session.*expired/i.test(message)) return 'Sua sessão precisa ser renovada. Entre novamente para continuar.';
  if (/not configured|not.*configur|supabase.*configur/i.test(message)) return 'O acesso à conta ainda aguarda a conexão com o serviço. Você pode explorar a demonstração.';
  if (/duplicate key|unique constraint/i.test(message)) return 'Já existe um registro com esses dados. Confira antes de salvar.';
  if (/[áéíóúãõç]|Não|não|origem|valor|senha|conexão|inválid|Erro/.test(message)) return message;
  return 'Não foi possível concluir. Tente novamente em instantes.';
}
function openDialog(title, content, eyebrow = 'ORGANIZAR PARA AVANÇAR') {
  const dialog = $('#form-dialog'); $('#dialog-title').textContent = title; $('#dialog-eyebrow').textContent = eyebrow; $('#dialog-content').innerHTML = content;
  delete dialog.dataset.busy; if (!dialog.open) dialog.showModal();
}
function closeDialog(dialog = $('#form-dialog')) { if (!dialog.dataset.busy) dialog.close(); }
function clearPrivateDialogs() {
  $$('dialog').forEach(dialog => { delete dialog.dataset.busy; if (dialog.open) dialog.close(); $$('button',dialog).forEach(button => { button.disabled = false; }); });
  $('#dialog-content').innerHTML = ''; $('#option-content').innerHTML = ''; $('#confirm-message').textContent = ''; deleteAction = null; optionContext = null; state.pendingImport = null; state.pendingMonthly.clear();
}
function formActions(label = 'Salvar') { return `<p class="form-error" data-form-error role="alert" hidden></p><div class="dialog-actions"><button class="button secondary" type="button" data-close>Cancelar</button><button class="button primary" type="submit">${label}</button></div>`; }
function busy(form, value) {
  const dialog = form.closest('dialog'); if (dialog) { if (value) dialog.dataset.busy = 'true'; else delete dialog.dataset.busy; }
  $$('button,input,select', form).forEach(el => { el.disabled = value; });
  if (dialog) $$('[data-close]', dialog).forEach(el => { el.disabled = value; });
  form.setAttribute('aria-busy', String(value));
}
async function persist(form, operation, success, after) {
  const epoch = accountEpoch;
  const error = $('[data-form-error]', form); if (error) error.hidden = true; busy(form, true);
  try { await operation(); if (epoch !== accountEpoch) return; await refreshAfterWrite(); if (epoch !== accountEpoch) return; busy(form, false); closeDialog(); notify(success); if (after) after(); }
  catch (e) { if (epoch !== accountEpoch) return; busy(form, false); if (error) { error.textContent = friendlyError(e); error.hidden = false; } else notify(friendlyError(e), true); }
}
async function refreshAfterWrite() {
  const epoch = accountEpoch;
  try { await reloadData(); }
  catch (error) { if (epoch !== accountEpoch) return; $('#load-error').innerHTML = `A alteração foi salva, mas não conseguimos atualizar a tela. <button type="button" class="text-button" data-action="retry">Atualizar dados</button>`; $('#load-error').hidden = false; }
}
function options(rows, selected, empty = '') { return `${empty}<option value="" hidden></option>`.replace('<option value="" hidden></option>','') + rows.map(row => `<option value="${escape(row.id)}" ${row.id === selected ? 'selected' : ''}>${escape(row.name)}</option>`).join(''); }
function optionNames(kind) {
  const current = kind === 'transaction_tag' ? [...state.data.transactions.map(t => t.tag), ...state.data.monthly_expenses.map(t => t.tag)] : state.data.investments.map(i => i[kind]);
  return [...new Set([...state.data.options.filter(o => o.kind === kind).map(o => o.name), ...current].filter(Boolean))].sort((a,b) => a.localeCompare(b,'pt-BR'));
}
function namedOptions(kind, selected = '') {
  const names = optionNames(kind); if (selected && !names.includes(selected)) names.push(selected);
  return `<option value="" ${!selected ? 'selected' : ''}>${kind === 'institution' ? 'Sem instituição' : 'Sem TAG'}</option>${names.map(name => `<option value="${escape(name)}" ${name === selected ? 'selected' : ''}>${escape(name)}</option>`).join('')}`;
}
function managedField(kind, name, value = '') {
  const config = optionKinds[kind];
  return `<div class="managed-field"><label>${config.label}<select name="${name}" data-option-kind="${kind}">${namedOptions(kind,value || '')}</select></label><button class="text-button manage-list-button" type="button" data-action="manage-options" data-kind="${kind}">${config.manage}</button></div>`;
}
function findOption(kind, value = '') { return state.data.options.find(option => option.kind === kind && option.name.trim() === String(value ?? '').trim()); }
function updateDraftOptions(kind, previousName = '', nextName = '', selectNew = false) {
  $$('[data-option-kind]', $('#form-dialog')).filter(select => select.dataset.optionKind === kind).forEach(select => {
    const value = previousName && select.value.trim() === previousName.trim() ? nextName : selectNew && optionContext?.select === select ? nextName : select.value;
    select.innerHTML = namedOptions(kind,value); select.value = value;
  });
  if (previousName && kind === 'transaction_tag' && state.filters.tag.trim() === previousName.trim()) state.filters.tag = nextName;
  if (previousName && kind === 'institution' && state.houseFilters.institution.trim() === previousName.trim()) state.houseFilters.institution = nextName;
  if (previousName && kind === 'origin_tag' && state.houseFilters.tag.trim() === previousName.trim()) state.houseFilters.tag = nextName;
}
function optionManager(kind, editId = '') {
  const config = optionKinds[kind]; if (!config) return;
  const row = state.data.options.find(o => o.id === editId && o.kind === kind);
  $('#option-title').textContent = config.title;
  $('#option-content').innerHTML = `<p class="dialog-intro">Crie uma opção ou selecione uma para editar. Renomear atualiza os registros que já usam esse nome.</p><form id="option-form" data-id="${escape(row?.id || '')}" data-kind="${kind}"><label>Opção para editar<select id="option-choice" data-kind="${kind}"><option value="">Nova opção</option>${options(state.data.options.filter(o => o.kind === kind).sort((a,b) => a.name.localeCompare(b.name,'pt-BR')),row?.id)}</select></label><label>${config.label}<input name="name" maxlength="${config.maxLength}" value="${escape(row?.name)}" required placeholder="Nome da opção"></label>${row ? `<button class="text-button delete-option-button" type="button" data-action="delete-option" data-id="${escape(row.id)}">Excluir opção</button>` : ''}${formActions(row ? 'Salvar nome' : 'Criar opção')}</form>`;
  const dialog = $('#option-dialog'); delete dialog.dataset.busy; if (!dialog.open) dialog.showModal();
}
function filteredTransactions() {
  const f = state.filters;
  return state.data.transactions.filter(t => (!f.month || !t.occurred_on || t.occurred_on.startsWith(f.month)) && (!f.source || t.source_id === f.source) && (!f.tag || (t.tag || '') === f.tag) && (!f.search || `${t.description} ${t.tag || ''} ${state.data.sources.find(s => s.id === t.source_id)?.name || ''}`.toLocaleLowerCase('pt-BR').includes(f.search.toLocaleLowerCase('pt-BR'))));
}
function periodTransactions() { return state.data.transactions.filter(t => !state.filters.month || !t.occurred_on || t.occurred_on.startsWith(state.filters.month)); }
function monthsAvailable() {
  const months = [...new Set(state.data.transactions.filter(t => t.occurred_on).map(t => t.occurred_on.slice(0,7)))].sort().reverse();
  if (state.filters.month && !months.includes(state.filters.month)) months.unshift(state.filters.month);
  return months;
}
function monthName(month, long = true) { return new Intl.DateTimeFormat('pt-BR', { month:long ? 'long' : 'short', year:long ? 'numeric' : undefined }).format(new Date(`${month}-15T12:00:00`)); }
function monthOptions() { return `<option value="">Todo o período</option>${monthsAvailable().map(m => `<option value="${m}" ${state.filters.month === m ? 'selected' : ''}>${escape(monthName(m))}</option>`).join('')}`; }
function emptyState(title, description, action = '', button = '') { return `<div class="empty-state"><span class="empty-symbol">${icon('wallet')}</span><h3>${title}</h3><p>${description}</p>${action ? `<button class="button primary" type="button" data-action="${action}">${icon('plus')}${button}</button>` : ''}</div>`; }
function statsCards(txs, compact = false) {
  const t = totals(txs); return `<div class="stat-grid ${compact ? 'finance-stats' : ''}"><article class="stat-card"><div class="stat-top"><span>Entradas</span><span class="stat-icon">${icon('down')}</span></div><div class="stat-value">${brl(t.income)}</div>${compact ? '' : '<div class="stat-foot">Tudo o que entrou no período</div>'}</article><article class="stat-card"><div class="stat-top"><span>Saídas</span><span class="stat-icon red">${icon('up')}</span></div><div class="stat-value">${brl(t.expense)}</div>${compact ? '' : '<div class="stat-foot">Seus gastos no período</div>'}</article><article class="stat-card balance"><div class="stat-top"><span>Saldo disponível</span><span class="stat-icon">${icon('wallet')}</span></div><div class="stat-value">${brl(t.balance)}</div>${compact ? '' : '<div class="stat-foot">Entradas menos saídas · sem os aportes da Casa</div>'}</article></div>`;
}
function transactionTable(txs, { limit, summary = false } = {}) {
  const sorted = [...txs].sort((a,b) => (b.occurred_on || '').localeCompare(a.occurred_on || '')); const shown = limit ? sorted.slice(0,limit) : sorted;
  if (!shown.length) return emptyState('Cada lançamento conta.', state.data.transactions.length ? 'Nenhum lançamento corresponde aos filtros. Experimente ajustar a busca.' : 'Adicione seu primeiro lançamento ou importe sua planilha para começar.', 'new-transaction', 'Adicionar lançamento');
  return `<div class="table-scroll"><table class="${summary ? 'summary-table' : ''}"><caption class="hidden-label">${summary ? 'Últimos lançamentos' : 'Lançamentos do período selecionado'}</caption><thead><tr><th scope="col">Descrição</th><th scope="col" class="source-column">Origem</th><th scope="col">TAG</th><th scope="col" class="date-column">Data</th><th scope="col">Valor</th>${summary ? '' : '<th scope="col"><span class="hidden-label">Ações</span></th>'}</tr></thead><tbody>${shown.map(t => { const source = state.data.sources.find(s => s.id === t.source_id); return `<tr><td><div class="description-cell"><span class="transaction-icon ${t.amount < 0 ? 'expense' : ''}" aria-hidden="true">${t.amount < 0 ? '↗' : '↙'}</span><span>${escape(t.description || 'Sem descrição')}</span></div></td><td class="source-cell source-column"><span class="source-dot" style="background:${color(source?.color)}"></span>${escape(source?.name || 'Origem não encontrada')}</td><td>${t.tag ? `<span class="tag-pill">${escape(t.tag)}</span>` : '<span class="muted">—</span>'}</td><td class="date-cell date-column">${t.occurred_on ? dateLabel(t.occurred_on) : '<span class="review-label">Sem data · revisar</span>'}</td><td class="amount ${t.amount < 0 ? 'negative' : ''}">${t.amount > 0 ? '+' : ''}${brl(t.amount)}</td>${summary ? '' : `<td><div class="row-actions"><button class="icon-button" data-action="edit-transaction" data-id="${escape(t.id)}" aria-label="Editar ${escape(t.description)}" title="Editar">${icon('edit')}</button><button class="icon-button" data-action="delete-transaction" data-id="${escape(t.id)}" aria-label="Excluir ${escape(t.description)}" title="Excluir">${icon('trash')}</button></div></td>`}</tr>`; }).join('')}</tbody></table></div>`;
}
function monthlyChart() {
  const series = monthlySeries(state.data.transactions, 6, localToday()); const max = Math.max(1, ...series.flatMap(m => [m.income,m.expense]));
  const abbreviated = n => n >= 1000 ? `${number(n/1000)} mil` : number(n);
  return `<div class="panel"><div class="panel-header"><div><h2>Seu fluxo, mês a mês</h2><p>Entradas e saídas nos últimos 6 meses</p></div><div class="chart-legend"><span><i class="legend-dot"></i>Entradas</span><span><i class="legend-dot out"></i>Saídas</span></div></div><div class="bar-chart" role="img" aria-label="${escape(series.map(m => `${m.label}: entradas ${brl(m.income)}, saídas ${brl(m.expense)}`).join('; '))}"><div class="chart-axis"><span>${abbreviated(max)}</span><span>${abbreviated(max*.75)}</span><span>${abbreviated(max*.5)}</span><span>${abbreviated(max*.25)}</span><span>0</span></div><div class="chart-columns">${series.map(m => `<div class="month-column"><div class="bar" style="height:${Math.max(0,m.income/max*100)}%" title="Entradas: ${brl(m.income)}"></div><div class="bar expense" style="height:${Math.max(0,m.expense/max*100)}%" title="Saídas: ${brl(m.expense)}"></div><span class="month-label">${escape(m.label)}</span></div>`).join('')}</div></div></div>`;
}
function tagChart(txs) {
  const groups = new Map(); txs.filter(t => t.amount < 0).forEach(t => groups.set(t.tag || 'Sem TAG', (groups.get(t.tag || 'Sem TAG') || 0) - t.amount));
  let rows = [...groups].sort((a,b) => b[1]-a[1]); if (rows.length > 5) rows = [...rows.slice(0,4), ['Outras TAGs', rows.slice(4).reduce((s,r) => s+r[1],0)]];
  const sum = rows.reduce((s,r) => s+r[1],0); const colors = ['#2e6552','#719e80','#a4bfa3','#c8d9c0','#e0e9d7']; let acc = 0;
  const gradient = rows.map(([,value], i) => { const start = acc; acc += value/sum*100; return `${colors[i]} ${start}% ${acc}%`; }).join(',');
  return `<div class="panel"><div class="panel-header"><div><h2>Para onde foi seu dinheiro?</h2><p>Despesas por TAG no período</p></div></div>${sum ? `<div class="tag-chart"><div class="donut" style="background:conic-gradient(${gradient})" role="img" aria-label="Total de despesas: ${brl(sum)}"><div class="donut-center"><small>TOTAL DE SAÍDAS</small><strong>${brl(sum)}</strong></div></div><div class="tag-list">${rows.map(([tag,value],i) => `<div class="tag-item"><i class="source-dot" style="background:${colors[i]}"></i><span title="${escape(tag)}">${escape(tag)}</span><strong>${percent(value/sum*100)}%</strong></div>`).join('')}</div></div>` : '<div class="chart-empty">Suas despesas por TAG aparecem aqui.<br>Você ainda não tem saídas neste período.</div>'}</div>`;
}
function activeInvestments() { const today = localToday(); return state.data.investments.filter(i => (!i.redeemed_on || i.redeemed_on > today) && (!i.purchased_on || i.purchased_on <= today)); }
function houseNumbers() {
  const investments = activeInvestments(); const cdi = state.data.settings.cdi_annual_percent; const estimates = investments.map(i => ({ ...estimateInvestment(i,cdi,localToday(),12), type:i.investment_type }));
  const principal = investments.reduce((s,i) => s+Number(i.principal_amount || 0),0); const dividend = estimates.reduce((s,e) => s+Number(e.monthlyDividend || 0),0);
  const projected = estimates.filter(e => e.type !== 'dividend' && e.type !== 'none' && e.gain != null).reduce((s,e) => s+Number(e.gain || 0),0); const missing = estimates.filter(e => e.type !== 'dividend' && (e.type === 'none' || e.gain == null)).length;
  return { principal, dividend, projected, missing, rateCount:estimates.filter(e => e.type !== 'dividend').length, count:investments.length };
}
function renderSummary() {
  const txs = periodTransactions(); const noDate = txs.filter(t => !t.occurred_on).length; const house = houseNumbers();
  return `<div class="period-toolbar"><div><h2>Uma visão do seu momento</h2><p>Seus números reunidos, sem complicação.</p></div><label class="period-label">Período<select id="filter-month" class="period-select">${monthOptions()}</select></label></div>${statsCards(txs)}<div class="section-heading"><h2>Cada origem, seu saldo</h2><button type="button" class="text-button" data-action="manage-sources">Gerenciar origens </button></div><div class="source-grid">${sourceSummary(state.data.sources,txs).map(s => `<article class="source-card"><div class="source-name"><i class="source-dot" style="background:${color(s.color)}"></i>${escape(s.name)}</div><div class="source-value">${brl(s.balance)}</div><div class="source-note">${s.is_reserved ? 'Reserva incluída no saldo' : 'Entradas menos saídas'}</div></article>`).join('') || '<div class="notice">Cadastre suas origens para acompanhar o saldo de cada uma.</div>'}</div><div class="chart-grid">${monthlyChart()}${tagChart(txs)}</div><article class="house-preview"><div class="house-preview-main"><span class="house-symbol">${icon('house')}</span><div><h2>Um lugar para chamar de seu.</h2><p>Acompanhe os investimentos para sua casa.</p><p class="preview-estimate">Projeção bruta · 12 meses: <strong>${house.rateCount && house.missing === house.rateCount ? 'a definir' : house.rateCount ? brl(house.projected) : 'sem renda fixa para projetar'}</strong>${house.missing && house.missing < house.rateCount ? ' · parcial' : ''}</p></div></div><div class="house-preview-value"><div><small>TOTAL APLICADO · CASA</small><strong>${brl(house.principal)}</strong></div><button class="button secondary" type="button" data-view="house">Ver meu plano</button></div></article><section class="table-panel"><div class="table-heading"><div><h2>Seus últimos movimentos</h2><p>Os detalhes que fazem parte do seu dia.</p></div><button class="text-button" type="button" data-view="finance">Ver todos </button></div>${transactionTable(txs,{ limit:5,summary:true })}${noDate ? `<div class="table-note">${noDate} lançamento${noDate > 1 ? 's' : ''} sem data incluído${noDate > 1 ? 's' : ''} no saldo. Revise as datas no Controle financeiro; esses valores não entram no gráfico mensal.</div>` : ''}</section>`;
}
function renderFinance() {
  const txs = filteredTransactions(); const tags = [...new Set(state.data.transactions.map(t => t.tag).filter(Boolean))].sort((a,b) => a.localeCompare(b,'pt-BR')); const noDate = txs.filter(t => !t.occurred_on).length;
  return `<div class="filter-panel"><label class="search-field">Buscar lançamento<input id="filter-search" type="search" placeholder="Descrição, TAG ou origem…" value="${escape(state.filters.search)}"></label><label>Período<select id="filter-month">${monthOptions()}</select></label><label>Origem<select id="filter-source"><option value="">Todas as origens</option>${options(state.data.sources,state.filters.source)}</select></label><label>TAG<select id="filter-tag"><option value="">Todas as TAGs</option>${tags.map(tag => `<option value="${escape(tag)}" ${tag === state.filters.tag ? 'selected' : ''}>${escape(tag)}</option>`).join('')}</select></label><button type="button" class="icon-button" data-action="clear-filters" aria-label="Limpar filtros" title="Limpar filtros">×</button></div>${statsCards(txs,true)}<div class="section-heading"><span class="filtered-count">${txs.length} lançamento${txs.length !== 1 ? 's' : ''} ${state.filters.search || state.filters.source || state.filters.tag || state.filters.month ? 'encontrado'+(txs.length !== 1 ? 's' : '') : 'no seu controle'}</span><button class="text-button" type="button" data-action="manage-sources">Gerenciar origens </button></div><section class="table-panel">${transactionTable(txs)}${noDate ? `<div class="table-note">${noDate} lançamento${noDate > 1 ? 's' : ''} sem data incluído${noDate > 1 ? 's' : ''} nos totais, em qualquer período. Edite para revisar.</div>` : ''}</section>`;
}
function renderHouse() {
  const house = houseNumbers(); const settings = state.data.settings; const goal = Number(settings.house_goal || 0); const progress = goal > 0 ? Math.min(house.principal/goal*100,100) : 0;
  const matches = inv => (!state.houseFilters.institution || (inv.institution || '__missing') === state.houseFilters.institution) && (!state.houseFilters.tag || (inv.origin_tag || '__missing') === state.houseFilters.tag);
  const investments = state.data.investments.filter(matches).sort((a,b) => (b.purchased_on || '').localeCompare(a.purchased_on || ''));
  const filteredPrincipal = activeInvestments().filter(matches).reduce((sum,inv) => sum + Number(inv.principal_amount || 0),0);
  const houseOptions = field => [...new Set(state.data.investments.map(inv => inv[field] || '__missing'))].sort((a,b) => a.localeCompare(b,'pt-BR')).map(value => `<option value="${escape(value)}" ${value === state.houseFilters[field === 'institution' ? 'institution' : 'tag'] ? 'selected' : ''}>${escape(value === '__missing' ? field === 'institution' ? 'Sem instituição' : 'Sem TAG' : value)}</option>`).join('');
  const houseFilters = `<div class="filter-panel house-filter-panel"><label>Instituição<select id="house-filter-institution"><option value="">Todas as instituições</option>${houseOptions('institution')}</select></label><label>TAG de origem<select id="house-filter-tag"><option value="">Todas as TAGs de origem</option>${houseOptions('origin_tag')}</select></label><div class="house-filter-total"><span>Aplicado ativo na seleção</span><strong>${brl(filteredPrincipal)}</strong></div></div>`;
  return `<div class="house-stats"><article class="stat-card balance"><div class="stat-top"><span>Total aplicado para a Casa</span><span class="stat-icon">${icon('house')}</span></div><div class="stat-value">${brl(house.principal)}</div><div class="stat-foot">${house.count} investimento${house.count !== 1 ? 's' : ''} ativo${house.count !== 1 ? 's' : ''} · separado do saldo financeiro</div></article><article class="stat-card"><div class="stat-top"><span>Rendimento bruto · 12 meses</span><span class="stat-icon">${icon('up')}</span></div><div class="stat-value">${house.rateCount && house.missing === house.rateCount ? 'A definir' : brl(house.projected)}</div><div class="stat-foot">${house.missing ? `${house.missing} sem projeção · reveja as taxas` : 'Estimativa para os próximos 12 meses'}</div></article><article class="stat-card"><div class="stat-top"><span>Dividendos · média mensal</span><span class="stat-icon">${icon('down')}</span></div><div class="stat-value">${brl(house.dividend)}</div><div class="stat-foot">Distribuições informadas · sem reinvestimento</div></article></div><div class="house-settings"><section class="panel"><div class="panel-header"><div><h2>Seu plano, no seu ritmo</h2><p>${goal > 0 ? 'Uma referência para acompanhar o caminho.' : 'Defina uma meta, se fizer sentido para você.'}</p></div><button class="text-button" data-action="house-settings" type="button">${goal > 0 ? 'Editar' : 'Definir meta'}</button></div>${goal > 0 ? `<div class="goal-meta"><strong>${brl(house.principal)}</strong><span>de ${brl(goal)}</span></div><div class="goal-track" role="progressbar" aria-label="Progresso da meta da Casa" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(progress)}"><div class="goal-fill" style="width:${progress}%"></div></div><div class="goal-meta"><span>${percent(progress)}% do caminho</span><span>${house.principal >= goal ? 'Meta alcançada!' : `Faltam ${brl(goal-house.principal)}`}</span></div>` : '<p class="hypothesis-note">Sua casa pode começar com um objetivo. O total aplicado ajuda você a acompanhar cada passo.</p>'}</section><section class="panel"><div class="panel-header"><div><h2>Hipótese para o CDI</h2><p>Uma premissa sua para simular investimentos.</p></div><button class="text-button" type="button" data-action="house-settings">Editar</button></div><h3 class="number">${settings.cdi_annual_percent != null ? `${number(settings.cdi_annual_percent)}% ao ano` : 'Ainda não informada'}</h3><p class="hypothesis-note">${settings.cdi_annual_percent != null ? 'Hipótese editável, mantida constante na simulação. Não representa uma cotação atual.' : 'Informe uma hipótese anual para estimar aplicações em % do CDI. Nenhuma taxa atual é presumida.'}</p></section></div>${houseFilters}<div class="section-heading house-holdings-heading"><h2>Seus investimentos</h2><span class="small muted">${investments.length} registro${investments.length !== 1 ? 's' : ''}</span></div>${investments.length ? investments.map(investmentCard).join('') : `<section class="table-panel">${state.data.investments.length ? emptyState('Nenhum investimento nesta seleção.','Ajuste a instituição ou a TAG de origem para ver outros investimentos.') : emptyState('O primeiro passo para a sua casa.','Cadastre um investimento para acompanhar seus aportes e estimativas.','new-investment','Adicionar investimento')}</section>`}<p class="house-disclaimer">Projeções brutas e ilustrativas, sem impostos, taxas, inflação ou garantia de retorno. Dividendos são distribuições informadas, sem valorização da cota ou reinvestimento. Os aportes da Casa não são somados ao saldo financeiro nem geram lançamentos automáticos.</p>`;
}
function investmentCard(inv) {
  const estimate = estimateInvestment(inv,state.data.settings.cdi_annual_percent,localToday(),12); const exited = inv.redeemed_on && inv.redeemed_on <= localToday(); const planned = inv.purchased_on > localToday();
  let rateText = typeNames[inv.investment_type] || typeNames.none;
  if (['cdi','annual','monthly','fixed'].includes(inv.investment_type) && inv.rate_value != null) rateText = `${number(inv.rate_value)}${inv.investment_type === 'cdi' ? '% do CDI' : inv.investment_type === 'annual' ? '% ao ano' : inv.investment_type === 'monthly' ? '% ao mês' : '% · período a revisar'}`;
  const estimateText = exited ? 'Resgatado · fora dos totais e projeções ativos' : planned ? 'Compra futura · fora do total aplicado e das projeções ativas' : inv.investment_type === 'dividend' ? `Distribuições informadas: <strong>${brl(estimate.monthlyDividend)} / mês, em média</strong>` : inv.investment_type === 'none' ? 'Informe um tipo e uma taxa para ver a projeção.' : estimate.gain != null ? `Rendimento estimado em 12 meses: <strong>${brl(estimate.gain)}</strong>` : inv.investment_type === 'cdi' && state.data.settings.cdi_annual_percent == null ? 'Informe uma hipótese para o CDI para ver a projeção.' : inv.investment_type === 'fixed' ? 'Período da taxa não informado. Revise para estimar.' : 'Informe um tipo e uma taxa para ver a projeção.';
  return `<article class="investment-card"><div class="investment-title"><div class="investment-name"><span class="house-symbol">${icon('house')}</span><div><h3>${escape(inv.name || 'Investimento')}</h3><p>${escape(inv.institution || 'Instituição não informada')}${exited ? ' · Resgatado' : ''}</p></div></div><div class="row-actions"><button class="icon-button" type="button" data-action="edit-investment" data-id="${escape(inv.id)}" aria-label="Editar ${escape(inv.name)}" title="Editar">${icon('edit')}</button><button class="icon-button" type="button" data-action="delete-investment" data-id="${escape(inv.id)}" aria-label="Excluir ${escape(inv.name)}" title="Excluir">${icon('trash')}</button></div></div><dl class="investment-details"><div><dt>Valor total aplicado</dt><dd>${brl(inv.principal_amount)}</dd></div><div><dt>Quantidade</dt><dd>${number(inv.quantity)}</dd></div><div><dt>Compra</dt><dd>${inv.purchased_on ? dateLabel(inv.purchased_on) : '<span class="review-label">Sem data · revisar</span>'}</dd></div><div><dt>Saída / resgate</dt><dd>${inv.redeemed_on ? dateLabel(inv.redeemed_on) : '—'}</dd></div><div><dt>Tipo de rendimento</dt><dd><span class="investment-type">${escape(rateText)}</span></dd></div><div><dt>TAG de origem</dt><dd>${inv.origin_tag ? `<span class="tag-pill">${escape(inv.origin_tag)}</span>` : '—'}</dd></div>${inv.investment_type === 'dividend' ? `<div><dt>Dividendo por unidade</dt><dd>${brl(inv.dividend_per_unit)} / ${escape({monthly:'mês',quarterly:'trimestre',semiannual:'semestre',annual:'ano'}[inv.dividend_frequency] || 'mês')}</dd></div>` : ''}</dl><div class="investment-estimate"><span>${estimateText}</span>${!exited && inv.investment_type !== 'dividend' ? '<span>Estimativa bruta</span>' : ''}</div></article>`;
}
function renderMonthly() {
  const today = localToday(); renderedMonthlyDate = today;
  const rows = monthlyStatus(state.data.monthly_expenses,state.data.transactions,today);
  const active = rows.filter(row => row.active !== false); const pending = active.filter(row => !row.paid); const paid = active.filter(row => row.paid);
  const shown = rows.filter(row => state.monthlyFilter === 'all' || (row.active !== false) === (state.monthlyFilter === 'active')).sort((a,b) => a.description.localeCompare(b.description,'pt-BR'));
  const total = list => list.reduce((sum,row) => sum + (row.paid ? Math.abs(Number(state.data.transactions.find(t => t.id === row.transaction_id)?.amount || 0)) : Number(row.amount || 0)),0);
  return `<div class="period-toolbar monthly-toolbar"><div><h2>${escape(monthName(today.slice(0,7)))}</h2><p>A baixa cria uma saída na data de hoje. No próximo mês, cada gasto ativo volta a ficar pendente.</p></div><label>Mostrar<select id="monthly-filter"><option value="active" ${state.monthlyFilter === 'active' ? 'selected' : ''}>Gastos ativos</option><option value="paused" ${state.monthlyFilter === 'paused' ? 'selected' : ''}>Gastos pausados</option><option value="all" ${state.monthlyFilter === 'all' ? 'selected' : ''}>Todos os gastos</option></select></label></div><div class="monthly-totals"><div><span class="monthly-status pending">Pendente</span><strong>${brl(total(pending))}</strong><span>${pending.length} gasto${pending.length !== 1 ? 's' : ''} ativo${pending.length !== 1 ? 's' : ''}</span></div><div><span class="monthly-status paid">Pago</span><strong>${brl(total(paid))}</strong><span>${paid.length} gasto${paid.length !== 1 ? 's' : ''} ativo${paid.length !== 1 ? 's' : ''}</span></div></div><div class="monthly-list">${shown.length ? shown.map(row => {
    const payment = row.paid ? state.data.transactions.find(t => t.id === row.transaction_id) : null;
    const source = state.data.sources.find(s => s.id === (payment?.source_id || row.source_id)); const paused = row.active === false; const processing = state.pendingMonthly.has(row.id);
    return `<article class="monthly-card ${paused ? 'paused' : ''}"><div class="monthly-description"><h3>${escape(row.description)}</h3><p><span class="source-dot" style="background:${color(source?.color)}"></span>${escape(source?.name || 'Origem não encontrada')}${row.tag ? ` <span class="tag-pill">${escape(row.tag)}</span>` : ''}</p><div class="monthly-state">${paused ? '<span class="monthly-status paused">Pausado</span>' : ''}<span class="monthly-status ${row.paid ? 'paid' : paused ? 'paused' : 'pending'}">${row.paid ? `Pago${row.paid_on ? ` em ${dateLabel(row.paid_on)}` : ''}` : paused ? 'Sem baixa neste mês' : 'Pendente'}</span></div></div><strong class="monthly-amount">${brl(payment ? Math.abs(payment.amount) : row.amount)}</strong><div class="monthly-actions">${!paused && !row.paid ? `<button type="button" class="button primary" data-action="pay-monthly" data-id="${escape(row.id)}" ${processing ? 'disabled aria-busy="true"' : ''}>${processing ? 'Salvando…' : 'Dar baixa'}</button>` : ''}<button type="button" class="button secondary" data-action="edit-monthly" data-id="${escape(row.id)}" ${processing ? 'disabled' : ''}>Editar</button><button type="button" class="text-button" data-action="toggle-monthly" data-id="${escape(row.id)}" ${processing ? 'disabled' : ''}>${paused ? 'Reativar' : 'Pausar'}</button></div></article>`;
  }).join('') : emptyState(state.data.monthly_expenses.length ? 'Nenhum gasto nesta seleção.' : 'Seus gastos, mês a mês.',state.data.monthly_expenses.length ? 'Use o filtro para ver gastos ativos ou pausados.' : 'Cadastre um gasto recorrente e dê baixa quando ele for pago.','new-monthly','Adicionar gasto mensal')}</div>`;
}
function monthlyForm(id) {
  const row = state.data.monthly_expenses.find(r => r.id === id);
  if (!state.data.sources.length) { sourceManager(); notify('Adicione uma origem antes do primeiro gasto mensal.'); return; }
  openDialog(row ? 'Editar gasto mensal' : 'Novo gasto mensal', `<form id="monthly-form" data-id="${escape(id || '')}"><label>Descrição<input name="description" maxlength="180" required value="${escape(row?.description)}" placeholder="Ex.: Pós Graduação"></label><div class="form-row"><label>Origem<select name="source_id" required>${options(state.data.sources,row?.source_id)}</select></label>${managedField('transaction_tag','tag',row?.tag ?? (optionNames('transaction_tag').includes('Gastos Mensais') ? 'Gastos Mensais' : ''))}</div><label>Valor mensal (R$)<input name="amount" type="number" min="0.01" step="0.01" required value="${row?.amount ?? ''}" placeholder="0,00" inputmode="decimal"></label><label class="check-label"><input type="checkbox" name="active" ${row?.active !== false ? 'checked' : ''}> Gasto ativo</label><p class="field-hint">O gasto só gera uma saída ao clicar em Dar baixa. Alterações no modelo valem para as próximas baixas e preservam os lançamentos anteriores. Pausar impede novas baixas.</p>${formActions(row ? 'Salvar alterações' : 'Adicionar gasto mensal')}</form>`,'MÊS A MÊS');
}
async function changeMonthly(id, pay) {
  const row = state.data.monthly_expenses.find(r => r.id === id);
  if (!row || state.pendingMonthly.has(id) || (pay && row.active === false)) return;
  if (pay && monthlyStatus([row],state.data.transactions,localToday())[0]?.paid) return;
  const epoch = accountEpoch; const store = state.store; state.pendingMonthly.add(id); render();
  try {
    const result = pay ? await store.payMonthlyExpense(id) : row.active === false ? await store.saveMonthlyExpense({...row,active:true}) : await store.deleteMonthlyExpense(id);
    if (epoch !== accountEpoch) return; await refreshAfterWrite(); if (epoch !== accountEpoch) return;
    notify(pay ? result?.already_paid ? 'Este gasto já estava pago neste mês.' : 'Baixa registrada no Controle financeiro.' : row.active === false ? 'Gasto reativado.' : 'Gasto pausado. O histórico foi preservado.');
  } catch (error) { if (epoch === accountEpoch) notify(friendlyError(error),true); }
  finally { if (epoch === accountEpoch) { state.pendingMonthly.delete(id); render(); } }
}
function render() {
  const titles = { summary:['SUAS FINANÇAS, COM CLAREZA','Seu dinheiro, em perspectiva.','Acompanhe o presente e abra espaço para o que vem depois.'], finance:['CADA MOVIMENTO IMPORTA','Tudo no seu controle.','Organize entradas e saídas, uma decisão de cada vez.'], monthly:['MÊS A MÊS','Gastos mensais.','Acompanhe o que falta pagar e registre cada baixa.'], house:['UM PLANO PARA O SEU FUTURO','Mais perto da sua casa.','Transforme seus aportes em um caminho que você consegue acompanhar.'] };
  const labels = { summary:'Resumo',finance:'Controle financeiro',monthly:'Gastos mensais',house:'Casa' }; const [eyebrow,title,description] = titles[state.view];
  $('#page-eyebrow').textContent = eyebrow; $('#page-title').textContent = title; $('#page-description').textContent = description; $('#breadcrumb-view').textContent = labels[state.view];
  $$('.nav-item').forEach(button => { const active = button.dataset.view === state.view; button.classList.toggle('active',active); if (active) button.setAttribute('aria-current','page'); else button.removeAttribute('aria-current'); });
  $('#page-actions').innerHTML = state.view === 'house' ? `<button class="button secondary" type="button" data-action="house-settings">Ajustar plano</button><button class="button primary" type="button" data-action="new-investment">${icon('plus')} Novo investimento</button>` : state.view === 'monthly' ? `<button class="button secondary" type="button" data-action="manage-sources">Gerenciar origens</button><button class="button primary" type="button" data-action="new-monthly">${icon('plus')} Novo gasto mensal</button>` : `<button class="button secondary" type="button" data-action="import">${icon('upload')} Importar planilha</button><button class="button primary" type="button" data-action="new-transaction">${icon('plus')} Novo lançamento</button>`;
  if (!state.loaded) return;
  const focused = document.activeElement; const activeId = focused?.id; const position = focused?.selectionStart;
  $('#view-content').innerHTML = state.view === 'summary' ? renderSummary() : state.view === 'finance' ? renderFinance() : state.view === 'monthly' ? renderMonthly() : renderHouse();
  if (activeId?.startsWith('filter-')) { const next = document.getElementById(activeId); if (next) { next.focus({ preventScroll:true }); if (typeof next.setSelectionRange === 'function' && position != null && next.type === 'search') next.setSelectionRange(position,position); } }
}
async function reloadData() {
  const version = ++loadVersion; const data = await state.store.load(); if (version !== loadVersion) return;
  state.data = { ...emptyData(), ...data, settings:{ ...emptyData().settings,...data.settings } }; state.loaded = true; $('#loading').hidden = true; $('#load-error').hidden = true; render();
}
async function showWorkspace(store, mode, session = null) {
  ++accountEpoch; clearPrivateDialogs(); state.houseFilters = {institution:'',tag:''}; state.monthlyFilter = 'active';
  state.store = store; state.mode = mode; state.session = session; state.data = emptyData(); state.loaded = false; state.filters = {month:'',source:'',tag:'',search:''};
  $('#auth-screen').hidden = true; $('#app-screen').hidden = false; $('#demo-banner').hidden = mode !== 'demo'; $('#loading').hidden = false; $('#view-content').innerHTML = ''; $('#load-error').hidden = true;
  const email = session?.user?.email || 'Demonstração'; $('#account-label').textContent = email; $('#account-avatar').textContent = email[0].toUpperCase(); $('#connection-status').textContent = mode === 'demo' ? 'Somente nesta sessão' : 'Dados sincronizados';
  render(); try { await reloadData(); } catch (e) { $('#loading').hidden = true; $('#load-error').innerHTML = `${escape(friendlyError(e))} <button type="button" class="text-button" data-action="retry">Tentar novamente</button>`; $('#load-error').hidden = false; }
}
function showAuth() {
  ++accountEpoch; ++loadVersion; clearPrivateDialogs(); state.mode = null; state.store = null; state.session = null; state.loaded = false; state.data = emptyData(); state.pendingImport = null; $('#auth-screen').hidden = false; $('#app-screen').hidden = true; setAuthMode('signin');
}
function setAuthMode(mode) {
  state.authMode = mode; const signup = mode === 'signup'; const reset = mode === 'reset';
  $('#auth-title').innerHTML = signup ? 'Um espaço só seu.' : reset ? 'Vamos recomeçar.' : 'Tudo em ordem,<br>do seu jeito.';
  $('#auth-subtitle').textContent = signup ? 'Crie sua conta para organizar os próximos passos.' : reset ? 'Enviaremos um link para você escolher uma nova senha.' : 'Entre para acompanhar suas finanças.';
  $('#auth-password-field').hidden = reset; $('#auth-password').required = !reset; $('#auth-password').autocomplete = signup ? 'new-password' : 'current-password'; $('#password-hint').hidden = !signup;
  $('#forgot-password').hidden = signup || reset; $('#auth-submit').innerHTML = `${signup ? 'Criar conta' : reset ? 'Enviar link de recuperação' : 'Entrar'} `;
  $('#auth-switch').innerHTML = signup || reset ? '<button id="signin-toggle" class="text-button" type="button">Voltar para entrar</button>' : 'Ainda não tem conta? <button id="signup-toggle" class="text-button" type="button">Criar conta</button>';
  $('#auth-error').hidden = true; $('#auth-success').hidden = true;
}
function transactionForm(id) {
  const tx = state.data.transactions.find(t => t.id === id); if (!state.data.sources.length) { sourceManager(); notify('Adicione uma origem antes do primeiro lançamento.'); return; }
  openDialog(tx ? 'Editar lançamento' : 'Um novo movimento', `<form id="transaction-form" data-id="${escape(id || '')}"><div class="form-row"><label>Movimento<select name="direction">${tx?.monthly_expense_id ? '' : `<option value="income" ${!tx || tx.amount >= 0 ? 'selected' : ''}>Entrada</option>`}<option value="expense" ${tx?.amount < 0 ? 'selected' : ''}>Saída</option></select></label><label>Valor (R$)<input name="amount" type="number" min="0.01" step="0.01" value="${tx ? Math.abs(tx.amount) : ''}" placeholder="0,00" required inputmode="decimal"></label></div><label>Descrição<input name="description" maxlength="180" value="${escape(tx?.description)}" placeholder="Ex.: Mercado da semana" ${tx ? '' : 'required'}></label><div class="form-row"><label>Origem<select name="source_id" required>${options(state.data.sources,tx?.source_id)}</select></label>${managedField('transaction_tag','tag',tx?.tag)}</div><label>Data <input name="occurred_on" type="date" value="${escape(tx ? tx.occurred_on || '' : localToday())}"></label><p class="field-hint">${tx?.monthly_expense_id ? 'Este lançamento é a baixa de um gasto mensal e permanece como saída. ' : ''}Sem data? O valor continua no saldo e fica marcado para revisão. A origem indica de onde o dinheiro veio; a TAG organiza o motivo.</p>${formActions(tx ? 'Salvar alterações' : 'Adicionar lançamento')}</form>`);
}
function sourceManager(editId) {
  const source = state.data.sources.find(s => s.id === editId);
  openDialog('Suas origens, organizadas.', `<p class="dialog-intro">Cada origem mantém seu próprio saldo. As TAGs classificam os lançamentos dentro delas.</p><div class="source-management-list">${state.data.sources.map(s => `<div class="source-management-row"><span><i class="source-dot" style="background:${color(s.color)}"></i>${escape(s.name)}${s.is_reserved ? '<span class="tag-pill">Reserva</span>' : ''}</span><div class="row-actions"><button class="icon-button" type="button" data-action="edit-source" data-id="${escape(s.id)}" aria-label="Editar origem ${escape(s.name)}">${icon('edit')}</button><button class="icon-button" type="button" data-action="delete-source" data-id="${escape(s.id)}" aria-label="Excluir origem ${escape(s.name)}">${icon('trash')}</button></div></div>`).join('') || '<p class="muted small">Nenhuma origem cadastrada.</p>'}</div><form id="source-form" data-id="${escape(editId || '')}"><h3 class="source-form-heading">${source ? 'Editar origem' : 'Adicionar uma origem'}</h3><div class="form-row"><label>Nome<input name="name" maxlength="80" value="${escape(source?.name)}" placeholder="Ex.: Salário" required></label><label>Cor<input name="color" type="color" value="${color(source?.color)}"></label></div><label class="check-label"><input type="checkbox" name="is_reserved" ${source?.is_reserved ? 'checked' : ''}> Esta origem é uma reserva</label><p class="field-hint">A reserva continua incluída nas entradas e no saldo disponível.</p>${formActions(source ? 'Salvar origem' : 'Adicionar origem')}</form>`);
}
function investmentForm(id) {
  const inv = state.data.investments.find(i => i.id === id);
  openDialog(inv ? 'Editar investimento' : 'Mais um passo para a Casa', `<form id="investment-form" data-id="${escape(id || '')}"><label>Nome do investimento<input name="name" maxlength="180" value="${escape(inv?.name)}" placeholder="Ex.: CDB para a casa" required></label><div class="form-row"><label>Quantidade<input name="quantity" type="number" min="0.000001" step="any" value="${inv?.quantity ?? 1}" inputmode="decimal" required></label><label>Valor total aplicado (R$)<input name="principal_amount" type="number" min="0" step="0.01" value="${inv?.principal_amount ?? ''}" placeholder="0,00" inputmode="decimal" required></label></div><p class="field-hint">Informe o valor total da aplicação, já considerando a quantidade.</p><div class="form-row"><label>Data da compra<input name="purchased_on" type="date" value="${escape(inv ? inv.purchased_on || '' : localToday())}"></label><label>Data de saída / resgate<input name="redeemed_on" type="date" value="${escape(inv?.redeemed_on || '')}"></label></div><div class="form-row"><label>Tipo de rendimento<select id="investment-type" name="investment_type">${Object.entries(typeNames).map(([value,label]) => `<option value="${value}" ${value === (inv?.investment_type || 'none') ? 'selected' : ''}>${escape(label)}</option>`).join('')}</select></label><label id="rate-field"><span id="rate-label">Taxa (%)</span><input name="rate_value" type="number" min="0" step="any" value="${inv?.rate_value ?? ''}" placeholder="Ex.: 100" inputmode="decimal"></label></div><p id="fixed-rate-note" class="notice" hidden>A planilha informa esta taxa em %, mas não informa o período. Escolha “% ao ano” ou “% ao mês” apenas quando tiver essa informação. Até lá, não há projeção.</p><div id="dividend-fields" class="form-row" hidden><label>Dividendo por unidade (R$)<input name="dividend_per_unit" type="number" min="0" step="any" value="${inv?.dividend_per_unit ?? ''}" placeholder="0,00" inputmode="decimal"></label><label>Frequência da distribuição<select name="dividend_frequency">${Object.entries({monthly:'Mensal',quarterly:'Trimestral',semiannual:'Semestral',annual:'Anual'}).map(([v,label]) => `<option value="${v}" ${v === inv?.dividend_frequency ? 'selected' : ''}>${label}</option>`).join('')}</select></label></div><div class="form-row">${managedField('institution','institution',inv?.institution)}${managedField('origin_tag','origin_tag',inv?.origin_tag)}</div><p class="field-hint">O aporte fica no plano da Casa. Ele não gera uma saída automática no Controle financeiro.</p>${formActions(inv ? 'Salvar alterações' : 'Adicionar investimento')}</form>`);
  updateRateFields();
}
function updateRateFields() {
  const type = $('#investment-type')?.value; if (!type) return;
  $('#rate-field').hidden = ['none','dividend'].includes(type); $('#dividend-fields').hidden = type !== 'dividend'; $('#fixed-rate-note').hidden = type !== 'fixed';
  $('#rate-label').textContent = type === 'cdi' ? 'Percentual do CDI (%)' : type === 'annual' ? 'Taxa anual (%)' : type === 'monthly' ? 'Taxa mensal (%)' : 'Taxa sem período (%)';
  $('#investment-form [name=purchased_on]').required = true;
}
function settingsForm() {
  const s = state.data.settings; openDialog('Seu plano, suas premissas.', `<form id="settings-form"><label>Meta para a Casa (R$) <input name="house_goal" type="number" step="0.01" min="0.01" value="${s.house_goal ?? ''}" placeholder="Opcional" inputmode="decimal"></label><p class="field-hint">Deixe em branco para acompanhar seus aportes sem uma meta.</p><label>Hipótese de CDI ao ano (%)<input name="cdi_annual_percent" type="number" min="0" step="any" value="${s.cdi_annual_percent ?? ''}" placeholder="Informe sua hipótese" inputmode="decimal"></label><p class="field-hint">Usada apenas na simulação de aplicações em % do CDI, mantida constante. Não é uma taxa atual consultada. Deixe em branco para não projetar esses investimentos.</p><div class="notice">Estimativas são brutas e não garantidas. Atualize suas hipóteses sempre que desejar.</div>${formActions('Salvar plano')}</form>`);
}
function importDialog() {
  state.pendingImport = null; openDialog('Sua planilha, aqui.', `<p class="dialog-intro">Selecione seu arquivo XLSX. Vamos conferir os registros antes de adicioná-los ao seu controle.</p><div class="file-upload"><label for="import-file">Escolher planilha do Excel<input id="import-file" type="file" accept=".xlsx,.xls"></label><p class="small muted" style="margin:10px 0 0">O arquivo é lido aqui no seu navegador.</p></div><div id="import-preview"></div><p id="import-error" class="form-error" role="alert" hidden></p><div class="dialog-actions"><button class="button secondary" type="button" data-close>Cancelar</button><button id="import-confirm" class="button primary" type="button" disabled>Importar registros</button></div>`,'TRAZER SEU HISTÓRICO');
}
async function readImport(file) {
  const preview = $('#import-preview'), error = $('#import-error'), confirm = $('#import-confirm'); if (!file) return;
  state.pendingImport = null; confirm.disabled = true; error.hidden = true; preview.innerHTML = '<div class="loading-state" style="min-height:100px"><span class="spinner"></span> Conferindo a planilha…</div>';
  try {
    if (!window.XLSX) throw new Error('O leitor de planilhas não foi carregado. Reabra o aplicativo e tente novamente.');
    const workbook = window.XLSX.read(await file.arrayBuffer(), { type:'array',cellDates:true,cellNF:true }); const parsed = await parseWorkbook(workbook); const t = totals(parsed.transactions); const warnings = parsed.warnings || [];
    const warningText = warning => typeof warning === 'string' ? warning : warning.message || warning.text || JSON.stringify(warning);
    const totalRows = parsed.transactions.length + parsed.investments.length; state.pendingImport = parsed;
    preview.innerHTML = `<div class="import-stats"><div>Origens<strong>${parsed.sources.length}</strong></div><div>Lançamentos<strong>${parsed.transactions.length}</strong></div><div>Investimentos<strong>${parsed.investments.length}</strong></div></div><div class="import-totals">Entradas: <strong>${brl(t.income)}</strong> · Saídas: <strong>${brl(t.expense)}</strong><br>Saldo financeiro: <strong>${brl(t.balance)}</strong><br>Valor aplicado na Casa: <strong>${brl(parsed.investments.reduce((sum,i) => sum+Number(i.principal_amount || 0),0))}</strong></div>${warnings.length ? `<h3 style="margin:15px 0 8px;font-size:12px">${warnings.length} ponto${warnings.length > 1 ? 's' : ''} para revisar</h3><ul class="warning-list">${warnings.slice(0,50).map(w => `<li>${escape(warningText(w))}</li>`).join('')}${warnings.length > 50 ? `<li>Mais ${warnings.length-50} avisos. Revise os registros depois de importar.</li>` : ''}</ul>` : '<p class="form-success" style="margin-top:15px">Planilha conferida. Pronta para importar.</p>'}<p class="small muted" style="margin-top:13px">Confira os totais antes de continuar. Importações repetidas não duplicam registros idênticos. Valores sem data continuam nos totais.</p>`;
    confirm.disabled = totalRows === 0; if (!totalRows) { error.textContent = 'Não encontramos lançamentos ou investimentos para importar.'; error.hidden = false; }
  } catch (e) { preview.innerHTML = ''; error.textContent = friendlyError(e); error.hidden = false; }
}
async function confirmImport() {
  if (!state.pendingImport) return; const epoch = accountEpoch; const dialog = $('#form-dialog'); dialog.dataset.busy = 'true'; $$('button,input',dialog).forEach(el => { el.disabled = true; }); $('#import-error').hidden = true;
  try { await state.store.importData(state.pendingImport); if (epoch !== accountEpoch) return; await refreshAfterWrite(); if (epoch !== accountEpoch) return; delete dialog.dataset.busy; dialog.close(); state.pendingImport = null; notify('Planilha importada. Seu controle está atualizado.'); }
  catch (e) { if (epoch !== accountEpoch) return; delete dialog.dataset.busy; $$('button,input',dialog).forEach(el => { el.disabled = false; }); $('#import-error').textContent = friendlyError(e); $('#import-error').hidden = false; }
}
function confirmDelete(kind, id) {
  const store = state.store; const epoch = accountEpoch;
  const tx = kind === 'transaction'; const source = kind === 'source'; const option = kind === 'option'; const row = (tx ? state.data.transactions : source ? state.data.sources : option ? state.data.options : state.data.investments).find(r => r.id === id); if (!row) return;
  $('#confirm-title').textContent = source ? 'Excluir esta origem?' : tx ? 'Excluir este lançamento?' : option ? 'Excluir esta opção?' : 'Excluir este investimento?';
  $('#confirm-message').textContent = `${row.description || row.name} será removido${source ? '. Uma origem em uso não pode ser excluída' : option ? '. Opções em uso podem ser renomeadas, mas não excluídas' : ' do seu controle'}.${tx && row.monthly_expense_id ? ' O gasto mensal ficará pendente novamente nesta competência.' : ''} Esta ação não pode ser desfeita.`;
  $('#confirm-error').hidden = true; delete $('#confirm-dialog').dataset.busy;
  deleteAction = async () => { if (tx) await store.deleteTransaction(id); else if (source) await store.deleteSource(id); else if (option) await store.deleteOption(id); else await store.deleteInvestment(id); if (epoch !== accountEpoch) return; await refreshAfterWrite(); if (epoch !== accountEpoch) return; if (source && $('#form-dialog').open) sourceManager(); if (option && $('#option-dialog').open) { updateDraftOptions(row.kind,row.name,''); optionManager(row.kind); } };
  $('#confirm-dialog').showModal();
}
function exportBackup() {
  if (!state.loaded) return notify('Aguarde seus dados carregarem.');
  const backup = { version:1, exported_at:new Date().toISOString(), demonstration:state.mode === 'demo', ...state.data }; const url = URL.createObjectURL(new Blob([JSON.stringify(backup,null,2)], {type:'application/json'}));
  const a = document.createElement('a'); a.href = url; a.download = `controle-financeiro${state.mode === 'demo' ? '-demonstracao' : ''}-${localToday()}.json`; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url),10000); notify('Backup preparado para download. Guarde-o em um local seguro.');
}
function recoveryDialog() {
  openDialog('Uma nova senha, um novo acesso.', `<form id="password-form"><p class="dialog-intro">Escolha sua nova senha para continuar usando sua conta.</p><label>Nova senha<input name="password" type="password" minlength="8" autocomplete="new-password" required placeholder="Pelo menos 8 caracteres"></label><label>Confirmar nova senha<input name="confirmation" type="password" minlength="8" autocomplete="new-password" required></label>${formActions('Salvar nova senha')}</form>`,'RECUPERAR ACESSO');
}
async function handleLogout() { try { if (state.mode === 'cloud') await signOut(); showAuth(); } catch (e) { notify(friendlyError(e),true); } }

document.addEventListener('click', async event => {
  const close = event.target.closest('[data-close]'); if (close) { closeDialog(close.closest('dialog')); return; }
  const nav = event.target.closest('[data-view]'); if (nav && state.mode) { state.view = nav.dataset.view; render(); window.scrollTo({top:0,behavior:'instant'}); $('#main-content').focus({preventScroll:true}); return; }
  const button = event.target.closest('[data-action]');
  if (button) {
    const id = button.dataset.id; switch (button.dataset.action) {
      case 'new-transaction': transactionForm(); break; case 'edit-transaction': transactionForm(id); break; case 'delete-transaction': confirmDelete('transaction',id); break;
      case 'manage-sources': sourceManager(); break; case 'edit-source': sourceManager(id); break; case 'delete-source': confirmDelete('source',id); break;
      case 'manage-options': {
        const kind = button.dataset.kind; const select = $('[data-option-kind]',button.closest('.managed-field'));
        optionContext = {kind,select}; optionManager(kind,findOption(kind,select?.value)?.id); break;
      }
      case 'delete-option': confirmDelete('option',id); break;
      case 'new-monthly': monthlyForm(); break; case 'edit-monthly': monthlyForm(id); break;
      case 'pay-monthly': await changeMonthly(id,true); break; case 'toggle-monthly': await changeMonthly(id,false); break;
      case 'new-investment': investmentForm(); break; case 'edit-investment': investmentForm(id); break; case 'delete-investment': confirmDelete('investment',id); break;
      case 'house-settings': settingsForm(); break; case 'import': importDialog(); break;
      case 'clear-filters': state.filters = {month:'',source:'',tag:'',search:''}; render(); break;
      case 'retry': $('#load-error').hidden = true; $('#loading').hidden = false; try { await reloadData(); } catch(e) { $('#loading').hidden = true; $('#load-error').hidden = false; notify(friendlyError(e),true); } break;
    }
    return;
  }
  if (event.target.closest('#signup-toggle')) setAuthMode('signup');
  if (event.target.closest('#signin-toggle')) setAuthMode('signin');
  if (event.target.closest('#forgot-password')) setAuthMode('reset');
  if (event.target.closest('#toggle-password')) { const input = $('#auth-password'); input.type = input.type === 'password' ? 'text' : 'password'; $('#toggle-password').textContent = input.type === 'password' ? 'Mostrar' : 'Ocultar'; $('#toggle-password').setAttribute('aria-label',input.type === 'password' ? 'Mostrar senha' : 'Ocultar senha'); }
  if (event.target.closest('#demo-button')) { state.view = 'summary'; await showWorkspace(createDemoStore(),'demo'); }
  if (event.target.closest('#demo-exit,#logout-button,#mobile-logout')) await handleLogout();
  if (event.target.closest('#account-menu')) openDialog('Seu espaço.', `<p class="dialog-intro">${escape(state.session?.user?.email || 'Modo demonstração · dados fictícios')}</p><div class="account-options"><button class="button secondary wide" id="mobile-install" type="button">Instalar aplicativo <span aria-hidden="true">↓</span></button><button class="button secondary wide" id="mobile-logout" type="button">${state.mode === 'demo' ? 'Sair da demonstração' : 'Sair da conta'} <span aria-hidden="true">↪</span></button></div>`,'SEMPRE À MÃO');
  if (event.target.closest('#backup-button')) exportBackup();
  if (event.target.closest('#import-confirm')) await confirmImport();
  if (event.target.closest('#install-button,#mobile-install')) {
    if (installPrompt) { await installPrompt.prompt(); installPrompt = null; }
    else openDialog('Sempre por perto.', '<p class="dialog-intro">Instale o Controle financeiro para abrir diretamente pela tela inicial.</p><ul class="dialog-list"><li>No Android ou no computador: abra o menu do navegador e escolha <strong>Instalar aplicativo</strong> ou <strong>Adicionar à tela inicial</strong>.</li><li>No iPhone ou iPad: no Safari, toque em <strong>Compartilhar</strong> e depois em <strong>Adicionar à Tela de Início</strong>.</li></ul><p class="notice">O aplicativo precisa de conexão para entrar na sua conta e salvar alterações.</p><div class="dialog-actions"><button class="button primary" type="button" data-close>Entendi</button></div>','SEU CONTROLE, À MÃO');
  }
  if (event.target.closest('#confirm-delete')) {
    if (!deleteAction) return; const epoch = accountEpoch; const dialog = $('#confirm-dialog'); dialog.dataset.busy = 'true'; $$('button',dialog).forEach(b => { b.disabled = true; });
    try { await deleteAction(); if (epoch !== accountEpoch) return; delete dialog.dataset.busy; dialog.close(); notify('Registro excluído.'); } catch(e) { if (epoch === accountEpoch) { $('#confirm-error').textContent = friendlyError(e); $('#confirm-error').hidden = false; } }
    finally { if (epoch === accountEpoch) { delete dialog.dataset.busy; $$('button',dialog).forEach(b => { b.disabled = false; }); } }
  }
});
document.addEventListener('change', event => {
  const target = event.target; const mapping = {'filter-month':'month','filter-source':'source','filter-tag':'tag'};
  if (mapping[target.id]) { state.filters[mapping[target.id]] = target.value; render(); }
  if (target.id === 'house-filter-institution' || target.id === 'house-filter-tag') { state.houseFilters[target.id === 'house-filter-institution' ? 'institution' : 'tag'] = target.value; render(); }
  if (target.id === 'investment-type') updateRateFields();
  if (target.id === 'monthly-filter') { state.monthlyFilter = target.value; render(); }
  if (target.id === 'option-choice') optionManager(target.dataset.kind,target.value);
  if (target.id === 'import-file') readImport(target.files[0]);
});
document.addEventListener('input', event => { if (event.target.id === 'filter-search') { state.filters.search = event.target.value; render(); } });
document.addEventListener('submit', async event => {
  const form = event.target; event.preventDefault(); if (form.getAttribute('aria-busy') === 'true') return; const fd = new FormData(form);
  if (form.id === 'auth-form') {
    $('#auth-error').hidden = true; $('#auth-success').hidden = true; busy(form,true);
    try {
      const email = String(fd.get('email')).trim(); const password = String(fd.get('password') || '');
      if (state.authMode === 'reset') { await requestPasswordReset(email); $('#auth-success').textContent = 'Se este e-mail estiver cadastrado, você receberá um link para redefinir sua senha.'; $('#auth-success').hidden = false; }
      else if (state.authMode === 'signup') { const result = await signUp(email,password); if (result?.session) await showWorkspace(cloudStore,'cloud',result.session); else { $('#auth-success').textContent = 'Conta criada. Confira seu e-mail para confirmar o cadastro e depois entre.'; $('#auth-success').hidden = false; } }
      else { await signIn(email,password); const session = await getSession(); if (session) await showWorkspace(cloudStore,'cloud',session); }
    } catch(e) { $('#auth-error').textContent = friendlyError(e); $('#auth-error').hidden = false; }
    finally { busy(form,false); $('#auth-password').value = ''; }
    return;
  }
  if (form.id === 'transaction-form') {
    const amount = numeric(fd,'amount'); if (!(amount > 0)) return;
    const existing = state.data.transactions.find(t => t.id === form.dataset.id);
    const row = { ...(form.dataset.id ? {id:form.dataset.id} : {}), ...(existing?.monthly_expense_id ? {monthly_expense_id:existing.monthly_expense_id,competence_month:existing.competence_month} : {}), description:String(fd.get('description')).trim(), source_id:fd.get('source_id'), tag:String(fd.get('tag') || '').trim(), amount:existing?.monthly_expense_id || fd.get('direction') === 'expense' ? -amount : amount, occurred_on:fd.get('occurred_on') || null };
    if (!row.description && !form.dataset.id) { const error = $('[data-form-error]',form); error.textContent = 'Informe uma descrição para o lançamento.'; error.hidden = false; return; }
    await persist(form,() => state.store.saveTransaction(row),'Lançamento salvo.');
  }
  if (form.id === 'option-form') {
    const kind = form.dataset.kind; const name = String(fd.get('name') || '').trim(); if (!name) return;
    const existing = state.data.options.find(o => o.id === form.dataset.id); const epoch = accountEpoch; const store = state.store;
    const error = $('[data-form-error]',form); error.hidden = true; busy(form,true);
    try {
      await store.saveOption({ ...(existing ? {id:existing.id} : {}),kind,name }); if (epoch !== accountEpoch) return;
      await refreshAfterWrite(); if (epoch !== accountEpoch) return;
      updateDraftOptions(kind,existing?.name,name,!existing); render(); busy(form,false); closeDialog($('#option-dialog')); notify('Opção salva.');
    } catch (e) { if (epoch === accountEpoch) { busy(form,false); error.textContent = friendlyError(e); error.hidden = false; } }
  }
  if (form.id === 'monthly-form') {
    const amount = numeric(fd,'amount'); const description = String(fd.get('description') || '').trim();
    if (!description || !(amount > 0)) { const error = $('[data-form-error]',form); error.textContent = 'Informe uma descrição e um valor maior que zero.'; error.hidden = false; return; }
    const row = { ...(form.dataset.id ? {id:form.dataset.id} : {}),description,source_id:fd.get('source_id'),tag:String(fd.get('tag') || '').trim(),amount,active:fd.has('active') };
    await persist(form,() => state.store.saveMonthlyExpense(row),'Gasto mensal salvo.');
  }
  if (form.id === 'source-form') {
    const row = { ...(form.dataset.id ? {id:form.dataset.id} : {}), name:String(fd.get('name')).trim(), color:fd.get('color'), is_reserved:fd.has('is_reserved') };
    if (!row.name) return; await persist(form,() => state.store.saveSource(row),'Origem salva.',() => sourceManager());
  }
  if (form.id === 'investment-form') {
    const type = fd.get('investment_type'); const row = { ...(form.dataset.id ? {id:form.dataset.id} : {}), name:String(fd.get('name')).trim(), quantity:numeric(fd,'quantity'), principal_amount:numeric(fd,'principal_amount'), purchased_on:fd.get('purchased_on') || null, redeemed_on:fd.get('redeemed_on') || null, investment_type:type, rate_value:['none','dividend'].includes(type) ? null : numeric(fd,'rate_value'), institution:String(fd.get('institution') || '').trim(), origin_tag:String(fd.get('origin_tag') || '').trim(), dividend_per_unit:type === 'dividend' ? numeric(fd,'dividend_per_unit') : null, dividend_frequency:type === 'dividend' ? fd.get('dividend_frequency') : 'monthly' };
    const validation = !row.name ? 'Informe um nome para o investimento.' : row.purchased_on && row.redeemed_on && row.redeemed_on < row.purchased_on ? 'A data de saída precisa ser igual ou posterior à compra.' : type === 'dividend' && row.dividend_per_unit == null ? 'Informe o dividendo por unidade para acompanhar as distribuições.' : '';
    if (validation) { const error = $('[data-form-error]',form); error.textContent = validation; error.hidden = false; return; }
    await persist(form,() => state.store.saveInvestment(row),'Investimento salvo.');
  }
  if (form.id === 'settings-form') await persist(form,() => state.store.saveSettings({ ...state.data.settings, cdi_annual_percent:numeric(fd,'cdi_annual_percent'), house_goal:numeric(fd,'house_goal') }),'Plano atualizado.');
  if (form.id === 'password-form') {
    const password = String(fd.get('password')); const error = $('[data-form-error]',form);
    if (password !== fd.get('confirmation')) { error.textContent = 'As senhas precisam ser iguais.'; error.hidden = false; return; }
    busy(form,true); try { await updatePassword(password); busy(form,false); closeDialog(); notify('Senha atualizada. Seu acesso está pronto.'); } catch(e) { busy(form,false); error.textContent = friendlyError(e); error.hidden = false; }
  }
});
$$('dialog').forEach(dialog => dialog.addEventListener('cancel', event => { if (dialog.dataset.busy) event.preventDefault(); }));
window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); installPrompt = event; });
function updateConnection() { $('#offline-banner').hidden = navigator.onLine; }
window.addEventListener('online',updateConnection); window.addEventListener('offline',updateConnection); updateConnection();
function refreshMonthlyDate() { if (state.mode && state.loaded && state.view === 'monthly' && renderedMonthlyDate !== localToday()) render(); }
setInterval(refreshMonthlyDate,60000);
document.addEventListener('visibilitychange',() => { if (!document.hidden) refreshMonthlyDate(); });
$('#connection-note').hidden = configured;
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
onAuthChange((session,event) => {
  setTimeout(async () => {
    if (event === 'PASSWORD_RECOVERY') { if (session && (state.mode !== 'cloud' || state.session?.user?.id !== session.user?.id)) await showWorkspace(cloudStore,'cloud',session); recoveryDialog(); return; }
    if (state.mode === 'demo') return;
    if (session && (state.mode !== 'cloud' || state.session?.user?.id !== session.user?.id)) await showWorkspace(cloudStore,'cloud',session);
    else if (!session && state.mode === 'cloud') showAuth();
  },0);
});
try { const session = await getSession(); if (session && !state.mode) await showWorkspace(cloudStore,'cloud',session); }
catch(e) { if (configured) { $('#auth-error').textContent = friendlyError(e); $('#auth-error').hidden = false; } }
if (window.__financeAuthLinkError && !state.mode) {
  setAuthMode('reset'); $('#auth-error').textContent = 'Este link de acesso expirou ou já foi usado. Informe seu e-mail para receber um novo link.'; $('#auth-error').hidden = false;
}

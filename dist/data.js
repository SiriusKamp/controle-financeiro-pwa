import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

export const configured = Boolean(SUPABASE_URL && SUPABASE_KEY);
const client = configured && globalThis.supabase?.createClient
  ? globalThis.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  }) : null;
const copy = value => structuredClone(value);
const defaults = [
  {name:'Décimo',color:'#0d9488',is_reserved:false},
  {name:'Salário',color:'#3b82f6',is_reserved:false},
  {name:'Dinheiro Guardar',color:'#8b5cf6',is_reserved:true},
  {name:'Contas Fixas',color:'#f59e0b',is_reserved:false},
  {name:'Gastos Gerais',color:'#ef4444',is_reserved:false}
];
const fields = {
  sources:['name','color','is_reserved'],
  transactions:['source_id','description','tag','amount','occurred_on','import_key'],
  investments:['name','investment_type','quantity','principal_amount','purchased_on','redeemed_on','rate_value','institution','origin_tag','dividend_per_unit','dividend_frequency','import_key']
};
function pick(row, kind) { return Object.fromEntries(fields[kind].filter(k=>row[k]!==undefined).map(k=>[k,row[k]])); }
function errorMessage(error) {
  const raw = error?.message || String(error);
  if (/Invalid login credentials/i.test(raw)) return 'E-mail ou senha incorretos.';
  if (/Email not confirmed/i.test(raw)) return 'Confirme seu e-mail antes de entrar.';
  if (/rate limit|too many/i.test(raw)) return 'Muitas tentativas. Aguarde um pouco e tente novamente.';
  if (/Failed to fetch|NetworkError|network|fetch failed/i.test(raw)) return 'Não foi possível conectar. Verifique sua conexão e tente novamente.';
  if (/row.level|permission denied/i.test(raw)) return 'Você não tem acesso a este registro.';
  if (/foreign key/i.test(raw)) return 'Esta origem está em uso ou não pertence à sua conta.';
  if (/duplicate key/i.test(raw)) return 'Já existe um registro com este nome.';
  if (/schema cache|does not exist/i.test(raw)) return 'A estrutura do banco ainda precisa ser configurada.';
  if (/Password should/i.test(raw)) return 'Use uma senha com pelo menos 8 caracteres.';
  return raw;
}
function check(result) { if (result.error) throw new Error(errorMessage(result.error)); return result.data; }
function requireClient() { if (!client) throw new Error('Conexão com o Supabase pendente. O modo demonstração está disponível.'); return client; }
export async function getSession() { return client ? check(await client.auth.getSession()).session : null; }
export function onAuthChange(callback) {
  if (!client) return ()=>{};
  const {data} = client.auth.onAuthStateChange((event,session)=> { setTimeout(()=>callback(session,event),0); });
  return ()=>data.subscription.unsubscribe();
}
export async function signIn(email,password) { return check(await requireClient().auth.signInWithPassword({email,password})); }
export async function signUp(email,password) {
  return check(await requireClient().auth.signUp({email,password,options:{emailRedirectTo:location.origin+location.pathname}}));
}
export async function requestPasswordReset(email) {
  return check(await requireClient().auth.resetPasswordForEmail(email,{redirectTo:location.origin+location.pathname}));
}
export async function updatePassword(password) { return check(await requireClient().auth.updateUser({password})); }
export async function signOut() { if (client) check(await client.auth.signOut()); }
async function userId() {
  const session = await getSession();
  if (!session?.user?.id) throw new Error('Entre novamente para continuar.');
  return session.user.id;
}
async function allRows(table) {
  const rows=[];
  for (let from=0;;from+=1000) {
    const batch=check(await requireClient().from(table).select('*').order('id').range(from,from+999));
    rows.push(...batch);
    if (batch.length<1000) return rows;
  }
}
async function cloudSave(kind,row) {
  const uid=await userId();
  const payload={...pick(row,kind),user_id:uid};
  const table='finance_'+kind;
  const request=row.id
    ? requireClient().from(table).update(payload).eq('id',row.id)
    : requireClient().from(table).insert(payload);
  const result=check(await request.select());
  if (result.length!==1) throw new Error('Registro não encontrado. Atualize a página e tente novamente.');
  return result[0];
}
async function cloudDelete(kind,id) {
  const rows=check(await requireClient().from('finance_'+kind).delete().eq('id',id).select('id'));
  if (rows.length!==1) throw new Error('Registro não encontrado ou sem permissão.');
}
export const cloudStore = {
  async load() {
    const uid=await userId();
    let sources=await allRows('finance_sources');
    if (!sources.length) {
      check(await requireClient().from('finance_sources').upsert(defaults.map(s=>({...s,user_id:uid})),{onConflict:'user_id,name',ignoreDuplicates:true}));
      sources=await allRows('finance_sources');
    }
    const [transactions,investments,settings]=await Promise.all([
      allRows('finance_transactions'),allRows('finance_investments'),
      requireClient().from('finance_settings').select('*').eq('user_id',uid).maybeSingle().then(check)
    ]);
    return {sources,transactions,investments,settings:settings||{cdi_annual_percent:null,house_goal:null}};
  },
  saveSource: row=>cloudSave('sources',row),
  deleteSource: id=>cloudDelete('sources',id),
  saveTransaction: row=>cloudSave('transactions',row),
  deleteTransaction: id=>cloudDelete('transactions',id),
  saveInvestment: row=>cloudSave('investments',row),
  deleteInvestment: id=>cloudDelete('investments',id),
  async saveSettings(settings) {
    const payload={user_id:await userId(),cdi_annual_percent:settings.cdi_annual_percent??null,house_goal:settings.house_goal??null};
    return check(await requireClient().from('finance_settings').upsert(payload).select().single());
  },
  async importData(parsed) {
    await userId();
    return check(await requireClient().rpc('finance_import_workbook',{payload:parsed}));
  }
};

function validate(kind,row,state) {
  if (kind==='sources') {
    if (!row.name?.trim() || row.name.length>80) throw new Error('Informe um nome de origem com até 80 caracteres.');
    if (!/^#[a-f\d]{6}$/i.test(row.color||'')) throw new Error('Escolha uma cor válida.');
    if (state.sources.some(s=>s.id!==row.id&&s.name===row.name.trim())) throw new Error('Esta origem já existe.');
    row.name=row.name.trim();
  }
  if (kind==='transactions') {
    if (!Number.isFinite(Number(row.amount))||Number(row.amount)===0) throw new Error('Informe um valor diferente de zero.');
    if (!state.sources.some(s=>s.id===row.source_id)) throw new Error('Escolha uma origem válida.');
    row.amount=Math.round(Number(row.amount)*100)/100;
    if (row.amount===0) throw new Error('O valor mínimo é R$ 0,01.');
    row.occurred_on=row.occurred_on||null;
  }
  if (kind==='investments') {
    if (!row.purchased_on) throw new Error('Informe a data de entrada.');
    if (row.redeemed_on&&row.redeemed_on<row.purchased_on) throw new Error('A saída deve ocorrer após a entrada.');
    if (!['cdi','annual','monthly','fixed','dividend','none'].includes(row.investment_type)) throw new Error('Escolha um tipo válido.');
    if (!(Number(row.principal_amount)>=0) || !(Number(row.quantity)>=0)) throw new Error('Valor e quantidade não podem ser negativos.');
    row.principal_amount=Number(row.principal_amount);
    row.quantity=Number(row.quantity);
  }
}
export function createDemoStore() {
  const today=new Date();
  const date=(monthOffset,day)=>{const d=new Date(today.getFullYear(),today.getMonth()+monthOffset,day);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
  let state={
    sources:defaults.map((s,i)=>({...s,id:`demo-source-${i}`})),
    transactions:[
      {id:'d1',source_id:'demo-source-1',description:'Salário · exemplo',tag:'Salário',amount:3200,occurred_on:date(0,1)},
      {id:'d2',source_id:'demo-source-0',description:'Décimo · exemplo',tag:'Décimo',amount:1800,occurred_on:date(0,1)},
      {id:'d3',source_id:'demo-source-2',description:'Reserva · exemplo',tag:'Poupança',amount:600,occurred_on:date(0,2)},
      {id:'d4',source_id:'demo-source-1',description:'Mercado · exemplo',tag:'Alimentação',amount:-280,occurred_on:date(0,2)},
      {id:'d5',source_id:'demo-source-0',description:'Compra · exemplo',tag:'Compras',amount:-450,occurred_on:date(0,2)},
      {id:'d6',source_id:'demo-source-1',description:'Aluguel · exemplo',tag:'Moradia',amount:-900,occurred_on:date(0,2)},
      {id:'d7',source_id:'demo-source-1',description:'Salário anterior · exemplo',tag:'Salário',amount:3200,occurred_on:date(-1,5)},
      {id:'d8',source_id:'demo-source-1',description:'Despesas anteriores · exemplo',tag:'Outros',amount:-2400,occurred_on:date(-1,10)}
    ],
    investments:[{id:'i1',name:'Reserva da casa · exemplo',investment_type:'cdi',quantity:1,principal_amount:600,purchased_on:date(-1,3),redeemed_on:null,rate_value:110,institution:'Banco · exemplo',origin_tag:'Reserva',dividend_per_unit:null,dividend_frequency:'monthly'}],
    settings:{cdi_annual_percent:null,house_goal:50000}
  };
  function saveTo(target,kind,row) {
    const clean={...pick(row,kind),...(row.id?{id:row.id}:{})};
    validate(kind,clean,target);
    if (row.id) {
      const at=target[kind].findIndex(r=>r.id===row.id);
      if (at<0) throw new Error('Registro não encontrado.');
      target[kind][at]={...target[kind][at],...clean};
      return copy(target[kind][at]);
    }
    const created={...clean,id:crypto.randomUUID()};
    target[kind].push(created);
    return copy(created);
  }
  async function remove(kind,id) {
    if (kind==='sources'&&state.transactions.some(t=>t.source_id===id)) throw new Error('Esta origem possui lançamentos. Altere a origem deles antes de excluir.');
    const at=state[kind].findIndex(r=>r.id===id);
    if (at<0) throw new Error('Registro não encontrado.');
    state[kind].splice(at,1);
  }
  return {
    load: async()=>copy(state),
    saveSource: async row=>saveTo(state,'sources',row),deleteSource:id=>remove('sources',id),
    saveTransaction:async row=>saveTo(state,'transactions',row),deleteTransaction:id=>remove('transactions',id),
    saveInvestment:async row=>saveTo(state,'investments',row),deleteInvestment:id=>remove('investments',id),
    async saveSettings(settings) {
      for (const key of ['cdi_annual_percent','house_goal']) {
        const value=settings[key];
        if (value!==null&&value!==undefined&&(!Number.isFinite(Number(value))||Number(value)<0)) throw new Error('Use valores iguais ou maiores que zero.');
      }
      state.settings={cdi_annual_percent:settings.cdi_annual_percent??null,house_goal:settings.house_goal??null};
      return copy(state.settings);
    },
    async importData(parsed) {
      const next=copy(state), ids=new Map();
      let sources_added=0,transactions_added=0,investments_added=0;
      for (const source of parsed.sources||[]) {
        let found=next.sources.find(s=>s.name===source.name);
        if (!found) {found=saveTo(next,'sources',{name:source.name,color:source.color||'#0d9488',is_reserved:!!source.is_reserved});sources_added++;}
        ids.set(source.id,found.id);
      }
      for (const tx of parsed.transactions||[]) {
        if (tx.import_key&&next.transactions.some(t=>t.import_key===tx.import_key)) continue;
        saveTo(next,'transactions',{...tx,id:undefined,source_id:ids.get(tx.source_id)});
        transactions_added++;
      }
      for (const inv of parsed.investments||[]) {
        if (inv.import_key&&next.investments.some(i=>i.import_key===inv.import_key)) continue;
        saveTo(next,'investments',{...inv,id:undefined});investments_added++;
      }
      state=next;
      return {sources_added,transactions_added,investments_added};
    }
  };
}

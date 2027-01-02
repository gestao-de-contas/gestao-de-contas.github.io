const SUPABASE_URL = 'https://ilyznbkdzwmrwokmbapu.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_xnb_x3DFrprQKdSl1YdOug_KQ_7DuqV';
const sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let finState = {
  tab: 'overview',
  dashboard: null,
  clients: [],
  payments: [],
  plans: [],
  planHistory: [],
  auditLogs: [],
  search: '',
  paymentStatusFilter: 'all'
};

async function verifyFinanceAccess() {
  const denied = document.getElementById('access-denied');
  const msg = document.getElementById('access-denied-msg');
  const shell = document.getElementById('finance-shell');

  const { data: { user } } = await sb.auth.getUser();
  if (!user) {
    msg.textContent = 'Faça login como Administrador da Plataforma para acessar.';
    return false;
  }

  const { data: allowed, error } = await sb.rpc('is_platform_finance_admin');
  if (error || !allowed) {
    msg.textContent = 'Acesso negado pelo backend/Supabase (permissão Financeiro SaaS não autorizada).';
    return false;
  }

  denied.classList.add('hidden');
  shell.classList.remove('hidden');
  document.getElementById('finance-actor-label').textContent = `Operador autorizado: ${user.email || user.id}`;
  return true;
}

function switchFinanceTab(tab) {
  finState.tab = tab;
  document.querySelectorAll('.ftab').forEach((b) => {
    const active = b.dataset.ftab === tab;
    b.className = active
      ? 'ftab rounded-xl bg-violet-600 px-4 py-2 text-xs font-bold text-white'
      : 'ftab rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-slate-300 hover:bg-slate-800';
  });
  renderFinanceTab();
}

async function refreshAllFinance() {
  const [dashRes, cliRes, payRes, plansRes, histRes, audRes] = await Promise.all([
    sb.rpc('saas_finance_dashboard'),
    sb.rpc('saas_finance_clients'),
    sb.from('billing_payments').select('*').order('created_at', { ascending: false }).limit(200),
    sb.from('saas_plans').select('*').order('sort_order', { ascending: true }),
    sb.from('saas_plan_history').select('*').order('created_at', { ascending: false }).limit(100),
    sb.from('saas_audit_logs').select('*').order('created_at', { ascending: false }).limit(200)
  ]);

  if (!dashRes.error) finState.dashboard = dashRes.data;
  if (!cliRes.error && Array.isArray(cliRes.data)) finState.clients = cliRes.data;
  if (!payRes.error && Array.isArray(payRes.data)) finState.payments = payRes.data;
  if (!plansRes.error && Array.isArray(plansRes.data)) finState.plans = plansRes.data;
  if (!histRes.error && Array.isArray(histRes.data)) finState.planHistory = histRes.data;
  if (!audRes.error && Array.isArray(audRes.data)) finState.auditLogs = audRes.data;

  renderFinanceTab();
}

function renderFinanceTab() {
  const box = document.getElementById('finance-content');
  if (!box) return;

  if (finState.tab === 'overview') {
    const d = finState.dashboard || {};
    const byPlan = Array.isArray(d.revenue_by_plan) ? d.revenue_by_plan : [];
    box.innerHTML = `
      <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div class="rounded-2xl border border-white/10 bg-slate-900 p-4"><p class="text-[11px] text-slate-400">Clientes cadastrados</p><p class="mt-1 text-2xl font-extrabold">${d.total_clients ?? 0}</p></div>
        <div class="rounded-2xl border border-indigo-500/30 bg-slate-900 p-4"><p class="text-[11px] text-indigo-300">Em teste gratuito</p><p class="mt-1 text-2xl font-extrabold text-indigo-200">${d.trialing ?? 0}</p></div>
        <div class="rounded-2xl border border-emerald-500/30 bg-slate-900 p-4"><p class="text-[11px] text-emerald-300">Assinaturas ativas</p><p class="mt-1 text-2xl font-extrabold text-emerald-300">${d.active ?? 0}</p></div>
        <div class="rounded-2xl border border-amber-500/30 bg-slate-900 p-4"><p class="text-[11px] text-amber-300">Vencidas / Suspensas</p><p class="mt-1 text-2xl font-extrabold text-amber-300">${d.past_due ?? 0}</p></div>
        <div class="rounded-2xl border border-rose-500/30 bg-slate-900 p-4"><p class="text-[11px] text-rose-300">Canceladas</p><p class="mt-1 text-2xl font-extrabold text-rose-300">${d.canceled ?? 0}</p></div>
        <div class="rounded-2xl border border-white/10 bg-slate-900 p-4"><p class="text-[11px] text-slate-400">Pagamentos pendentes</p><p class="mt-1 text-2xl font-extrabold">${d.pending_payments ?? 0}</p></div>
        <div class="rounded-2xl border border-emerald-500/30 bg-slate-900 p-4"><p class="text-[11px] text-emerald-300">Faturamento no mês</p><p class="mt-1 text-xl font-extrabold text-emerald-300">${brl(d.revenue_month)}</p></div>
        <div class="rounded-2xl border border-violet-500/30 bg-slate-900 p-4"><p class="text-[11px] text-violet-300">Faturamento no ano</p><p class="mt-1 text-xl font-extrabold text-violet-300">${brl(d.revenue_year)}</p></div>
      </div>
      <div class="rounded-3xl border border-white/10 bg-slate-900 p-5">
        <h2 class="text-sm font-extrabold text-white">Receita por Plano</h2>
        <div class="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          ${byPlan.length ? byPlan.map((r) => `<div class="rounded-2xl border border-white/10 bg-slate-950 p-3"><p class="text-xs font-bold uppercase text-violet-300">${esc(r.plan_id)}</p><p class="mt-1 text-lg font-extrabold">${brl(r.total_brl)}</p></div>`).join('') : '<p class="text-xs text-slate-400">Sem receitas aprovadas ainda.</p>'}
        </div>
      </div>
    `;
    return;
  }

  if (finState.tab === 'clients' || finState.tab === 'subscriptions') {
    const q = (finState.search || '').toLowerCase();
    const list = finState.clients.filter((c) =>
      !q || String(c.admin_name || '').toLowerCase().includes(q) ||
      String(c.admin_email || '').toLowerCase().includes(q) ||
      String(c.workspace_id || '').toLowerCase().includes(q)
    );
    box.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2">
        <input type="text" value="${esc(finState.search)}" oninput="finState.search=this.value; renderFinanceTab();" placeholder="Buscar por nome, e-mail ou workspace_id..." class="w-full max-w-md rounded-xl border border-white/15 bg-slate-900 px-3.5 py-2 text-xs text-white outline-none focus:border-violet-500" />
        <span class="text-xs text-slate-400">${list.length} administrador(es)</span>
      </div>
      <div class="space-y-2.5">
        ${list.map((c) => `
          <div class="rounded-2xl border border-white/10 bg-slate-900 p-4 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p class="text-sm font-extrabold text-white">${esc(c.admin_name)} <span class="text-xs font-normal text-slate-400">(${esc(c.admin_email)})</span></p>
                <p class="text-[11px] text-slate-400">ID: ${esc(c.workspace_id)} · Plano: <strong class="text-violet-300">${esc(c.plan_id)}</strong> (${esc(c.billing_cycle)}) · Status: <strong class="text-emerald-300">${esc(c.status)}</strong></p>
                <p class="text-[11px] text-slate-400">Vencimento: ${c.current_period_end ? new Date(c.current_period_end).toLocaleDateString('pt-BR') : '—'} · Teste até: ${c.trial_ends_at ? new Date(c.trial_ends_at).toLocaleDateString('pt-BR') : '—'}</p>
              </div>
              ${Number(c.failed_payments || 0) > 0 ? `<span class="rounded-full bg-rose-500/20 px-3 py-1 text-[11px] font-bold text-rose-300 ring-1 ring-rose-500/40">⚠️ ${c.failed_payments} falha(s)</span>` : ''}
            </div>
            <div class="grid grid-cols-1 gap-2 sm:grid-cols-5">
              <select id="plan-${c.workspace_id}" class="rounded-xl border border-white/10 bg-slate-950 px-2.5 py-2 text-xs text-white">
                <option value="start" ${c.plan_id === 'start' ? 'selected' : ''}>Start</option>
                <option value="plus" ${c.plan_id === 'plus' ? 'selected' : ''}>Plus</option>
                <option value="black" ${c.plan_id === 'black' ? 'selected' : ''}>Black</option>
              </select>
              <select id="status-${c.workspace_id}" class="rounded-xl border border-white/10 bg-slate-950 px-2.5 py-2 text-xs text-white">
                <option value="active" ${c.status === 'active' ? 'selected' : ''}>Ativa</option>
                <option value="trialing" ${c.status === 'trialing' ? 'selected' : ''}>Teste</option>
                <option value="suspended" ${c.status === 'suspended' ? 'selected' : ''}>Suspensa</option>
                <option value="canceled" ${c.status === 'canceled' ? 'selected' : ''}>Cancelada</option>
                <option value="past_due" ${c.status === 'past_due' ? 'selected' : ''}>Vencida</option>
              </select>
              <input id="days-${c.workspace_id}" type="number" placeholder="+Dias prorrogar (ex: 7)" class="rounded-xl border border-white/10 bg-slate-950 px-2.5 py-2 text-xs text-white" />
              <input id="reason-${c.workspace_id}" type="text" placeholder="Motivo / justificativa obrigatória" class="rounded-xl border border-white/10 bg-slate-950 px-2.5 py-2 text-xs text-white" />
              <button type="button" onclick="applySubscriptionChange('${c.workspace_id}', '${esc(c.billing_cycle || 'monthly')}')" class="rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-500">Salvar</button>
            </div>
          </div>
        `).join('') || '<p class="text-xs text-slate-400">Nenhum cliente encontrado.</p>'}
      </div>
    `;
    return;
  }

  if (finState.tab === 'payments') {
    const st = finState.paymentStatusFilter;
    const list = finState.payments.filter((p) => st === 'all' || p.status === st);
    box.innerHTML = `
      <div class="flex flex-wrap gap-1.5">
        ${['all', 'approved', 'pending', 'rejected', 'cancelled', 'refunded', 'charged_back'].map((s) => `
          <button type="button" onclick="finState.paymentStatusFilter='${s}'; renderFinanceTab();" class="rounded-xl px-3 py-1.5 text-xs font-bold ${st === s ? 'bg-violet-600 text-white' : 'bg-slate-900 text-slate-300'}">${s.toUpperCase()}</button>
        `).join('')}
      </div>
      <div class="space-y-2">
        ${list.map((p) => `
          <div class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-slate-900 p-3.5 text-xs">
            <div>
              <p class="font-extrabold text-white">${esc(p.plan_id)} · ${esc((p.payment_method || 'pix').toUpperCase())} · <span class="text-emerald-300">${esc(p.status)}</span></p>
              <p class="text-slate-400">Workspace: ${esc(p.workspace_id)} · MP ID: ${esc(p.mp_payment_id || 'pendente')} · Ativado: ${p.activation_applied ? 'Sim' : 'Não'}</p>
              ${p.processing_error ? `<p class="text-rose-400 font-bold">Erro: ${esc(p.processing_error)}</p>` : ''}
              ${p.status === 'approved' && !p.activation_applied ? `<p class="text-amber-300 font-bold">⚠️ Pagamento aprovado mas assinatura ainda não ativada</p>` : ''}
            </div>
            <div class="text-right">
              <p class="text-sm font-extrabold text-white">${brl(p.amount_brl)}</p>
              <p class="text-[11px] text-slate-400">${new Date(p.created_at).toLocaleString('pt-BR')}</p>
            </div>
          </div>
        `).join('') || '<p class="text-xs text-slate-400">Nenhum pagamento encontrado.</p>'}
      </div>
    `;
    return;
  }

  if (finState.tab === 'plans') {
    box.innerHTML = `
      <div class="grid grid-cols-1 gap-4 md:grid-cols-3">
        ${finState.plans.map((pl) => `
          <div class="rounded-2xl border border-white/10 bg-slate-900 p-4 space-y-2.5 text-xs">
            <div class="flex items-center justify-between">
              <h3 class="text-sm font-extrabold text-violet-300">${esc(pl.name)} (${esc(pl.id)})</h3>
              <label class="flex items-center gap-1"><input id="plan-active-${pl.id}" type="checkbox" ${pl.is_active ? 'checked' : ''} /> Ativo</label>
            </div>
            <label class="block text-slate-400">Mensal (R$)<input id="plan-m-${pl.id}" type="number" step="0.01" value="${pl.price_brl}" class="mt-1 w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white" /></label>
            <label class="block text-slate-400">Anual (R$)<input id="plan-y-${pl.id}" type="number" step="0.01" value="${pl.yearly_price_brl}" class="mt-1 w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white" /></label>
            <label class="block text-slate-400">Limite convidados<input id="plan-p-${pl.id}" type="number" value="${pl.max_people}" class="mt-1 w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white" /></label>
            <label class="block text-slate-400">Limite lançamentos (vazio = ilimitado)<input id="plan-t-${pl.id}" type="number" value="${pl.max_transactions ?? ''}" class="mt-1 w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white" /></label>
            <label class="block text-slate-400">Recursos (1 por linha)<textarea id="plan-f-${pl.id}" rows="3" class="mt-1 w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white">${esc((Array.isArray(pl.features) ? pl.features : []).join('\n'))}</textarea></label>
            <input id="plan-reason-${pl.id}" type="text" placeholder="Motivo da alteração (obrigatório)" class="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white" />
            <button type="button" onclick="savePlanConfig('${pl.id}')" class="w-full rounded-xl bg-violet-600 py-2 font-bold text-white hover:bg-violet-500">Salvar Plano</button>
          </div>
        `).join('')}
      </div>
      <div class="rounded-2xl border border-white/10 bg-slate-900 p-4 space-y-2">
        <h3 class="text-xs font-extrabold uppercase text-slate-300">Histórico de Alterações de Planos</h3>
        ${finState.planHistory.map((h) => `<div class="rounded-xl bg-slate-950 p-2.5 text-xs"><strong>${esc(h.plan_id)}</strong> · ${esc(h.reason)} · <span class="text-slate-400">${new Date(h.created_at).toLocaleString('pt-BR')}</span></div>`).join('') || '<p class="text-xs text-slate-400">Sem alterações registradas.</p>'}
      </div>
    `;
    return;
  }

  box.innerHTML = `
    <div class="space-y-2">
      ${finState.auditLogs.map((a) => `
        <div class="rounded-2xl border border-white/10 bg-slate-900 p-3.5 text-xs">
          <div class="flex justify-between"><strong class="text-violet-300">${esc(a.action)}</strong><span class="text-slate-400">${new Date(a.created_at).toLocaleString('pt-BR')}</span></div>
          <p class="mt-1 text-white">Alvo: ${esc(a.target_type)} (${esc(a.target_id)}) · Motivo: <strong>${esc(a.reason)}</strong></p>
          <p class="text-[11px] text-slate-400">Por: ${esc(a.actor_email || a.actor_id)}</p>
        </div>
      `).join('') || '<p class="text-xs text-slate-400">Nenhum registro de auditoria ainda.</p>'}
    </div>
  `;
}

async function applySubscriptionChange(workspaceId, cycle) {
  const planId = document.getElementById('plan-' + workspaceId).value;
  const status = document.getElementById('status-' + workspaceId).value;
  const days = parseInt(document.getElementById('days-' + workspaceId).value || '0', 10) || 0;
  const reason = (document.getElementById('reason-' + workspaceId).value || '').trim();
  if (!reason) { alert('Informe o motivo/justificativa.'); return; }

  const { error } = await sb.rpc('saas_update_subscription', {
    target_workspace_id: workspaceId,
    new_plan_id: planId,
    new_status: status,
    new_cycle: cycle,
    extend_days: days,
    reason
  });
  if (error) { alert('Erro: ' + error.message); return; }
  alert('Assinatura atualizada e auditada!');
  await refreshAllFinance();
}

async function savePlanConfig(planId) {
  const priceM = parseFloat(document.getElementById('plan-m-' + planId).value);
  const priceY = parseFloat(document.getElementById('plan-y-' + planId).value);
  const maxPeople = parseInt(document.getElementById('plan-p-' + planId).value, 10);
  const rawTx = document.getElementById('plan-t-' + planId).value.trim();
  const maxTx = rawTx === '' ? null : parseInt(rawTx, 10);
  const features = document.getElementById('plan-f-' + planId).value.split('\n').map((s) => s.trim()).filter(Boolean);
  const isActive = document.getElementById('plan-active-' + planId).checked;
  const reason = (document.getElementById('plan-reason-' + planId).value || '').trim();
  if (!reason) { alert('Informe o motivo da alteração.'); return; }

  const { error } = await sb.rpc('saas_update_plan', {
    target_plan_id: planId,
    new_price_brl: priceM,
    new_yearly_price_brl: priceY,
    new_max_people: maxPeople,
    new_max_transactions: maxTx,
    new_features: features,
    new_is_active: isActive,
    reason
  });
  if (error) { alert('Erro: ' + error.message); return; }
  alert('Plano atualizado e registrado na auditoria!');
  await refreshAllFinance();
}

window.addEventListener('DOMContentLoaded', async () => {
  if (await verifyFinanceAccess()) {
    await refreshAllFinance();
  }
});

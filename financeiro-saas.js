const SUPABASE_URL = 'https://ilyznbkdzwmrwokmbapu.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_xnb_x3DFrprQKdSl1YdOug_KQ_7DuqV';
const sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let chartRevenueInstance = null;
let chartPlansInstance = null;

let finState = {
  tab: 'overview',
  dashboard: null,
  clients: [],
  payments: [],
  plans: [],
  planHistory: [],
  auditLogs: [],
  search: '',
  paymentStatusFilter: 'all',
  periodFilter: 'this_year',
  customStart: '',
  customEnd: '',
  loading: false
};

function getPaymentEffectiveDate(p) {
  return new Date(p.paid_at || p.approved_at || p.created_at);
}

function isApprovedRevenuePayment(p) {
  return String(p.status || '').toLowerCase() === 'approved';
}

function isPendingPayment(p) {
  const s = String(p.status || '').toLowerCase();
  return s === 'pending' || s === 'in_process' || s === 'authorized';
}

function isProblemPayment(p) {
  const s = String(p.status || '').toLowerCase();
  if (p.processing_error) return true;
  if (s === 'approved' && p.activation_applied === false) return true;
  return ['rejected', 'cancelled', 'refunded', 'charged_back'].includes(s);
}

function deduplicateApprovedPayments(payments) {
  const seen = new Set();
  const unique = [];
  for (const p of payments) {
    if (!isApprovedRevenuePayment(p)) continue;
    const key = p.mp_payment_id ? `mp_${p.mp_payment_id}` : `id_${p.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(p);
  }
  return unique;
}

function getPeriodRange() {
  const now = new Date();
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
  const endOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);

  if (finState.periodFilter === 'today') {
    return { start: startOfDay(now), end: endOfDay(now), label: 'Hoje' };
  }
  if (finState.periodFilter === '7d') {
    const s = new Date(now);
    s.setDate(s.getDate() - 6);
    return { start: startOfDay(s), end: endOfDay(now), label: 'Últimos 7 dias' };
  }
  if (finState.periodFilter === '30d') {
    const s = new Date(now);
    s.setDate(s.getDate() - 29);
    return { start: startOfDay(s), end: endOfDay(now), label: 'Últimos 30 dias' };
  }
  if (finState.periodFilter === 'this_month') {
    return { start: new Date(now.getFullYear(), now.getMonth(), 1), end: endOfDay(now), label: 'Este mês' };
  }
  if (finState.periodFilter === 'this_year') {
    return { start: new Date(now.getFullYear(), 0, 1), end: endOfDay(now), label: 'Este ano' };
  }
  if (finState.periodFilter === 'custom' && finState.customStart && finState.customEnd) {
    return {
      start: startOfDay(new Date(finState.customStart + 'T00:00:00')),
      end: endOfDay(new Date(finState.customEnd + 'T23:59:59')),
      label: `${finState.customStart.split('-').reverse().join('/')} a ${finState.customEnd.split('-').reverse().join('/')}`
    };
  }
  return { start: null, end: null, label: 'Todo o período' };
}

function inRange(dateObj, range) {
  if (!dateObj || isNaN(dateObj.getTime())) return false;
  if (range.start && dateObj < range.start) return false;
  if (range.end && dateObj > range.end) return false;
  return true;
}

function computeOverviewMetrics() {
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const startMonth = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
  const startYear = new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0);
  const range = getPeriodRange();

  const approvedUnique = deduplicateApprovedPayments(finState.payments);
  const periodApproved = approvedUnique.filter((p) => inRange(getPaymentEffectiveDate(p), range));
  const periodPaymentsAll = finState.payments.filter((p) => inRange(new Date(p.created_at), range));

  let revToday = 0;
  let revMonth = 0;
  let revYear = 0;
  for (const p of approvedUnique) {
    const dt = getPaymentEffectiveDate(p);
    const val = Number(p.amount_brl || 0);
    if (dt >= startToday) revToday += val;
    if (dt >= startMonth) revMonth += val;
    if (dt >= startYear) revYear += val;
  }

  const byPlan = { start: 0, plus: 0, black: 0 };
  const byPlanCount = { start: 0, plus: 0, black: 0 };
  for (const p of periodApproved) {
    const pid = String(p.plan_id || '').toLowerCase();
    if (pid in byPlan) {
      byPlan[pid] += Number(p.amount_brl || 0);
      byPlanCount[pid] += 1;
    }
  }

  const pendingList = periodPaymentsAll.filter(isPendingPayment);
  const pendingTotal = pendingList.reduce((acc, p) => acc + Number(p.amount_brl || 0), 0);

  const totalClients = finState.clients.length;
  const trialing = finState.clients.filter((c) => c.status === 'trialing').length;
  const active = finState.clients.filter((c) => c.status === 'active').length;
  const pastDue = finState.clients.filter((c) => ['past_due', 'suspended', 'expired'].includes(c.status)).length;
  const canceled = finState.clients.filter((c) => c.status === 'canceled').length;

  const expiringSoon = finState.clients
    .filter((c) => {
      if (!c.current_period_end || c.status === 'canceled') return false;
      const end = new Date(c.current_period_end);
      const diffDays = Math.ceil((end - now) / (1000 * 60 * 60 * 24));
      return diffDays >= -3 && diffDays <= 14;
    })
    .sort((a, b) => new Date(a.current_period_end) - new Date(b.current_period_end));

  const problemPayments = periodPaymentsAll.filter(isProblemPayment);

  // Série mensal dos últimos 6 meses ou ano atual
  const monthLabels = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const monthlySeries = new Array(12).fill(0);
  const currentYear = now.getFullYear();
  for (const p of approvedUnique) {
    const dt = getPaymentEffectiveDate(p);
    if (dt.getFullYear() === currentYear) {
      monthlySeries[dt.getMonth()] += Number(p.amount_brl || 0);
    }
  }

  const activeByPlan = { start: 0, plus: 0, black: 0 };
  for (const c of finState.clients) {
    if (c.status === 'active' || c.status === 'trialing') {
      const pid = String(c.plan_id || '').toLowerCase();
      if (pid in activeByPlan) activeByPlan[pid] += 1;
    }
  }

  return {
    range,
    revToday,
    revMonth,
    revYear,
    byPlan,
    byPlanCount,
    pendingCount: pendingList.length,
    pendingTotal,
    totalClients,
    trialing,
    active,
    pastDue,
    canceled,
    recentPayments: periodPaymentsAll.slice(0, 10),
    expiringSoon,
    problemPayments,
    monthLabels,
    monthlySeries,
    activeByPlan,
    duplicateSkipped: finState.payments.filter(isApprovedRevenuePayment).length - approvedUnique.length
  };
}

function renderOverviewCharts(metrics) {
  if (typeof Chart === 'undefined') return;

  const revCtx = document.getElementById('chart-monthly-revenue');
  if (revCtx) {
    if (chartRevenueInstance) chartRevenueInstance.destroy();
    chartRevenueInstance = new Chart(revCtx, {
      type: 'bar',
      data: {
        labels: metrics.monthLabels,
        datasets: [{
          label: 'Receita recebida (R$)',
          data: metrics.monthlySeries,
          backgroundColor: 'rgba(139, 92, 246, 0.7)',
          borderColor: 'rgba(167, 139, 250, 1)',
          borderWidth: 1,
          borderRadius: 8
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => brl(ctx.parsed.y)
            }
          }
        },
        scales: {
          x: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#94a3b8', font: { size: 11 } } },
          y: {
            grid: { color: 'rgba(255,255,255,0.06)' },
            ticks: {
              color: '#94a3b8',
              font: { size: 11 },
              callback: (v) => 'R$ ' + Number(v).toLocaleString('pt-BR')
            }
          }
        }
      }
    });
  }

  const planCtx = document.getElementById('chart-plans-dist');
  if (planCtx) {
    if (chartPlansInstance) chartPlansInstance.destroy();
    const values = [metrics.activeByPlan.start, metrics.activeByPlan.plus, metrics.activeByPlan.black];
    const hasData = values.some((v) => v > 0);
    chartPlansInstance = new Chart(planCtx, {
      type: 'doughnut',
      data: {
        labels: hasData ? ['Start', 'Plus', 'Black'] : ['Sem assinantes ativos'],
        datasets: [{
          data: hasData ? values : [1],
          backgroundColor: hasData
            ? ['rgba(56, 189, 248, 0.85)', 'rgba(139, 92, 246, 0.85)', 'rgba(245, 158, 11, 0.85)']
            : ['rgba(51, 65, 85, 0.6)'],
          borderColor: '#0f172a',
          borderWidth: 2
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '66%',
        plugins: {
          legend: {
            position: 'bottom',
            labels: { color: '#cbd5e1', font: { size: 11 }, boxWidth: 12 }
          }
        }
      }
    });
  }
}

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
      ? 'ftab rounded-xl bg-violet-600 px-4 py-2 text-xs font-bold text-white shadow-sm'
      : 'ftab rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-slate-300 hover:bg-slate-800';
  });
  renderFinanceTab();
}

async function refreshAllFinance() {
  finState.loading = true;
  const btn = document.getElementById('btn-refresh-finance');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Atualizando...';
  }

  const [dashRes, cliRes, payRes, plansRes, histRes, audRes] = await Promise.all([
    sb.rpc('saas_finance_dashboard'),
    sb.rpc('saas_finance_clients'),
    sb.from('billing_payments').select('*').order('created_at', { ascending: false }).limit(500),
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

  finState.loading = false;
  if (btn) {
    btn.disabled = false;
    btn.textContent = '↻ Atualizar';
  }

  const updatedEl = document.getElementById('finance-last-updated');
  if (updatedEl) {
    updatedEl.textContent = `Atualizado às ${new Date().toLocaleTimeString('pt-BR')}`;
  }

  renderFinanceTab();
}

function statusBadge(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'approved' || s === 'active') return 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30';
  if (s === 'pending' || s === 'in_process' || s === 'trialing') return 'bg-amber-500/15 text-amber-300 ring-amber-500/30';
  return 'bg-rose-500/15 text-rose-300 ring-rose-500/30';
}

function renderFinanceTab() {
  const box = document.getElementById('finance-content');
  if (!box) return;

  if (finState.tab === 'overview') {
    const m = computeOverviewMetrics();

    box.innerHTML = `
      <!-- Barra de filtros por período -->
      <div class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-slate-900/90 p-3.5">
        <div class="flex flex-wrap items-center gap-1.5">
          ${[
            { id: 'today', label: 'Hoje' },
            { id: '7d', label: '7 dias' },
            { id: '30d', label: '30 dias' },
            { id: 'this_month', label: 'Este mês' },
            { id: 'this_year', label: 'Este ano' },
            { id: 'all', label: 'Tudo' },
            { id: 'custom', label: 'Personalizado' }
          ].map((f) => `
            <button type="button" onclick="finState.periodFilter='${f.id}'; renderFinanceTab();" class="rounded-xl px-3 py-1.5 text-[11px] font-bold transition ${finState.periodFilter === f.id ? 'bg-violet-600 text-white' : 'bg-slate-950 text-slate-300 hover:bg-slate-800'}">${f.label}</button>
          `).join('')}
        </div>
        ${finState.periodFilter === 'custom' ? `
          <div class="flex flex-wrap items-center gap-2 text-xs">
            <input type="date" value="${esc(finState.customStart)}" onchange="finState.customStart=this.value; renderFinanceTab();" class="rounded-xl border border-white/10 bg-slate-950 px-2.5 py-1.5 text-white" />
            <span class="text-slate-400">até</span>
            <input type="date" value="${esc(finState.customEnd)}" onchange="finState.customEnd=this.value; renderFinanceTab();" class="rounded-xl border border-white/10 bg-slate-950 px-2.5 py-1.5 text-white" />
          </div>
        ` : `<span class="text-[11px] font-medium text-slate-400">Filtro ativo: <strong class="text-slate-200">${esc(m.range.label)}</strong></span>`}
      </div>

      <!-- Alertas de pagamentos com problemas -->
      ${m.problemPayments.length ? `
        <div class="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 space-y-2">
          <div class="flex items-center justify-between gap-2">
            <h2 class="text-xs font-extrabold uppercase tracking-wide text-rose-300">⚠️ Alertas de Pagamentos com Problemas (${m.problemPayments.length})</h2>
            <button type="button" onclick="switchFinanceTab('payments')" class="text-[11px] font-bold text-rose-200 underline">Ver todos</button>
          </div>
          <div class="space-y-1.5">
            ${m.problemPayments.slice(0, 4).map((p) => `
              <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-950/70 px-3 py-2 text-xs">
                <div>
                  <span class="font-bold text-white">${esc(p.plan_id).toUpperCase()}</span>
                  <span class="text-slate-400"> · ${esc(p.workspace_id)} · </span>
                  <span class="font-bold text-rose-300">${esc(p.status)}</span>
                  ${p.status === 'approved' && !p.activation_applied ? '<span class="ml-1 text-amber-300">(Aprovado sem ativação!)</span>' : ''}
                  ${p.processing_error ? `<span class="ml-1 text-rose-400">(${esc(p.processing_error)})</span>` : ''}
                </div>
                <span class="font-extrabold text-white">${brl(p.amount_brl)}</span>
              </div>
            `).join('')}
          </div>
        </div>
      ` : ''}

      <!-- Cards de Faturamento Recebido vs Pendente -->
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div class="rounded-2xl border border-emerald-500/30 bg-slate-900 p-4">
          <p class="text-[11px] font-semibold text-emerald-300">Faturamento recebido hoje</p>
          <p class="mt-1 text-2xl font-extrabold text-emerald-300">${brl(m.revToday)}</p>
          <p class="mt-1 text-[10px] text-slate-400">Somente aprovados (sem duplicados)</p>
        </div>
        <div class="rounded-2xl border border-emerald-500/30 bg-slate-900 p-4">
          <p class="text-[11px] font-semibold text-emerald-300">Faturamento recebido no mês</p>
          <p class="mt-1 text-2xl font-extrabold text-emerald-300">${brl(m.revMonth)}</p>
          <p class="mt-1 text-[10px] text-slate-400">Competência do mês atual</p>
        </div>
        <div class="rounded-2xl border border-violet-500/30 bg-slate-900 p-4">
          <p class="text-[11px] font-semibold text-violet-300">Faturamento recebido no ano</p>
          <p class="mt-1 text-2xl font-extrabold text-violet-300">${brl(m.revYear)}</p>
          <p class="mt-1 text-[10px] text-slate-400">Acumulado do ano corrente</p>
        </div>
        <div class="rounded-2xl border border-amber-500/30 bg-slate-900 p-4">
          <p class="text-[11px] font-semibold text-amber-300">Pagamentos pendentes</p>
          <p class="mt-1 text-2xl font-extrabold text-amber-300">${m.pendingCount}</p>
          <p class="mt-1 text-[10px] text-amber-200/80">Valor em aberto: <strong>${brl(m.pendingTotal)}</strong> (não é receita)</p>
        </div>
      </div>

      <!-- Cards de Clientes e Assinaturas -->
      <div class="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <div class="rounded-2xl border border-white/10 bg-slate-900 p-4"><p class="text-[11px] text-slate-400">Clientes cadastrados</p><p class="mt-1 text-2xl font-extrabold text-white">${m.totalClients}</p></div>
        <div class="rounded-2xl border border-indigo-500/30 bg-slate-900 p-4"><p class="text-[11px] text-indigo-300">Em teste gratuito</p><p class="mt-1 text-2xl font-extrabold text-indigo-200">${m.trialing}</p></div>
        <div class="rounded-2xl border border-emerald-500/30 bg-slate-900 p-4"><p class="text-[11px] text-emerald-300">Assinaturas ativas</p><p class="mt-1 text-2xl font-extrabold text-emerald-300">${m.active}</p></div>
        <div class="rounded-2xl border border-amber-500/30 bg-slate-900 p-4"><p class="text-[11px] text-amber-300">Assinaturas vencidas</p><p class="mt-1 text-2xl font-extrabold text-amber-300">${m.pastDue}</p></div>
        <div class="rounded-2xl border border-rose-500/30 bg-slate-900 p-4 col-span-2 sm:col-span-1"><p class="text-[11px] text-rose-300">Canceladas</p><p class="mt-1 text-2xl font-extrabold text-rose-300">${m.canceled}</p></div>
      </div>

      <!-- Receita separada por plano: Start, Plus e Black -->
      <div class="rounded-3xl border border-white/10 bg-slate-900 p-5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-sm font-extrabold text-white">Receita Recebida por Plano (${esc(m.range.label)})</h2>
          ${m.duplicateSkipped > 0 ? `<span class="rounded-full bg-slate-800 px-2.5 py-0.5 text-[10px] text-slate-300">${m.duplicateSkipped} duplicado(s) ignorado(s)</span>` : ''}
        </div>
        <div class="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div class="rounded-2xl border border-sky-500/30 bg-slate-950 p-4">
            <div class="flex items-center justify-between"><span class="text-xs font-extrabold uppercase text-sky-300">Start</span><span class="text-[11px] text-slate-400">${m.byPlanCount.start} pag.</span></div>
            <p class="mt-2 text-xl font-extrabold text-white">${brl(m.byPlan.start)}</p>
          </div>
          <div class="rounded-2xl border border-violet-500/30 bg-slate-950 p-4">
            <div class="flex items-center justify-between"><span class="text-xs font-extrabold uppercase text-violet-300">Plus</span><span class="text-[11px] text-slate-400">${m.byPlanCount.plus} pag.</span></div>
            <p class="mt-2 text-xl font-extrabold text-white">${brl(m.byPlan.plus)}</p>
          </div>
          <div class="rounded-2xl border border-amber-500/30 bg-slate-950 p-4">
            <div class="flex items-center justify-between"><span class="text-xs font-extrabold uppercase text-amber-300">Black</span><span class="text-[11px] text-slate-400">${m.byPlanCount.black} pag.</span></div>
            <p class="mt-2 text-xl font-extrabold text-white">${brl(m.byPlan.black)}</p>
          </div>
        </div>
      </div>

      <!-- Gráficos -->
      <div class="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div class="rounded-3xl border border-white/10 bg-slate-900 p-5 lg:col-span-2">
          <h2 class="text-sm font-extrabold text-white">Faturamento Mensal (${new Date().getFullYear()})</h2>
          <p class="text-[11px] text-slate-400">Apenas pagamentos aprovados e únicos.</p>
          <div class="mt-3 h-56"><canvas id="chart-monthly-revenue"></canvas></div>
        </div>
        <div class="rounded-3xl border border-white/10 bg-slate-900 p-5">
          <h2 class="text-sm font-extrabold text-white">Distribuição dos Planos</h2>
          <p class="text-[11px] text-slate-400">Assinaturas ativas e em teste.</p>
          <div class="mt-3 h-56"><canvas id="chart-plans-dist"></canvas></div>
        </div>
      </div>

      <!-- Listas: Últimos Pagamentos & Próximas do Vencimento -->
      <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div class="rounded-3xl border border-white/10 bg-slate-900 p-5 space-y-3">
          <div class="flex items-center justify-between">
            <h2 class="text-sm font-extrabold text-white">Últimos Pagamentos</h2>
            <button type="button" onclick="switchFinanceTab('payments')" class="text-[11px] font-bold text-violet-300 hover:underline">Ver histórico</button>
          </div>
          <div class="space-y-2">
            ${m.recentPayments.length ? m.recentPayments.map((p) => `
              <div class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/5 bg-slate-950 p-3 text-xs">
                <div>
                  <p class="font-bold text-white">${esc(p.plan_id).toUpperCase()} · ${esc((p.payment_method || 'pix').toUpperCase())}</p>
                  <p class="text-[11px] text-slate-400">${esc(p.workspace_id)} · ${new Date(p.created_at).toLocaleString('pt-BR')}</p>
                </div>
                <div class="text-right">
                  <p class="font-extrabold text-white">${brl(p.amount_brl)}</p>
                  <span class="inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${statusBadge(p.status)}">${esc(p.status)}</span>
                </div>
              </div>
            `).join('') : '<p class="text-xs text-slate-400">Nenhum pagamento registrado no período.</p>'}
          </div>
        </div>

        <div class="rounded-3xl border border-white/10 bg-slate-900 p-5 space-y-3">
          <div class="flex items-center justify-between">
            <h2 class="text-sm font-extrabold text-white">Assinaturas Próximas do Vencimento</h2>
            <button type="button" onclick="switchFinanceTab('subscriptions')" class="text-[11px] font-bold text-violet-300 hover:underline">Gerenciar</button>
          </div>
          <div class="space-y-2">
            ${m.expiringSoon.length ? m.expiringSoon.map((c) => {
              const end = new Date(c.current_period_end);
              const diffDays = Math.ceil((end - new Date()) / (1000 * 60 * 60 * 24));
              const badge = diffDays < 0 ? 'Venceu há ' + Math.abs(diffDays) + 'd' : (diffDays === 0 ? 'Vence hoje' : 'Vence em ' + diffDays + 'd');
              return `
                <div class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/5 bg-slate-950 p-3 text-xs">
                  <div>
                    <p class="font-bold text-white">${esc(c.admin_name)} <span class="font-normal text-slate-400">(${esc(c.plan_id).toUpperCase()})</span></p>
                    <p class="text-[11px] text-slate-400">${esc(c.admin_email)}</p>
                  </div>
                  <div class="text-right">
                    <span class="inline-block rounded-full px-2.5 py-0.5 text-[10px] font-bold ring-1 ${diffDays <= 2 ? 'bg-rose-500/15 text-rose-300 ring-rose-500/30' : 'bg-amber-500/15 text-amber-300 ring-amber-500/30'}">${badge}</span>
                    <p class="mt-0.5 text-[10px] text-slate-400">${end.toLocaleDateString('pt-BR')}</p>
                  </div>
                </div>
              `;
            }).join('') : '<p class="text-xs text-slate-400">Nenhuma assinatura vencendo nos próximos 14 dias.</p>'}
          </div>
        </div>
      </div>
    `;

    renderOverviewCharts(m);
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
              <p class="font-extrabold text-white">${esc(p.plan_id)} · ${esc((p.payment_method || 'pix').toUpperCase())} · <span class="${p.status === 'approved' ? 'text-emerald-300' : (p.status === 'pending' ? 'text-amber-300' : 'text-rose-300')}">${esc(p.status)}</span></p>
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

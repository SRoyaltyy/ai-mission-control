// AI Mission Control — .io Dashboard Client (zero-dependency vanilla JS)

const STORE_URL = 'aimc_worker_url';
const STORE_TOKEN = 'aimc_admin_token';
const DEFAULT_SHEET = 'https://docs.google.com/spreadsheets/d/1rCSBt3ZbdNnnKY7EXey5pRSdePS6OMULVuf03ftzslc/edit';

const AGENT_COLORS = {
  chatgpt: '#10a37f',
  venice: '#a855f7',
  kimi: '#3b82f6',
  gemini: '#f59e0b',
  grok: '#ef4444',
  any: '#64748b',
  human: '#38bdf8',
};

const DEMO_STATE = {
  demo: true,
  sheets_configured: false,
  fleet: [
    { id: 'chatgpt', name: 'ChatGPT (GPT-6.2)', role: 'Lead Planner & Synthesizer', color: '#10a37f', enabled: true, status: 'online', is_online: true, status_message: 'Ready', turns_last_hour: 3, max_turns_per_hour: 14, last_seen_at: new Date().toISOString() },
    { id: 'venice', name: 'Venice AI', role: 'Red-Team & Uncensored Analyst', color: '#a855f7', enabled: true, status: 'working', is_online: true, status_message: 'Working on T4', turns_last_hour: 4, max_turns_per_hour: 18, last_seen_at: new Date().toISOString() },
    { id: 'kimi', name: 'Kimi', role: 'Deep Context & Research Analyst', color: '#3b82f6', enabled: true, status: 'online', is_online: true, status_message: 'Cooldown 118s', turns_last_hour: 2, max_turns_per_hour: 15, last_seen_at: new Date().toISOString() },
    { id: 'gemini', name: 'Google AI Pro (Gemini)', role: 'Broad Researcher & Cross-Checker', color: '#f59e0b', enabled: true, status: 'online', is_online: true, status_message: 'Ready', turns_last_hour: 2, max_turns_per_hour: 15, last_seen_at: new Date().toISOString() },
    { id: 'grok', name: 'Grok', role: 'Real-Time Pulse & Catalyst Scout', color: '#ef4444', enabled: true, status: 'online', is_online: true, status_message: 'Ready', turns_last_hour: 3, max_turns_per_hour: 15, last_seen_at: new Date().toISOString() },
  ],
  mission: {
    id: 'demo-goal-001',
    title: 'Demo: Multi-AI Supply Chain & Catalyst Research Pipeline',
    objective: 'Connect your Cloudflare Worker via "Connect Worker" to run real 24/7 goals across ChatGPT, Venice, Kimi, Gemini, and Grok. This demo shows how prerequisite DAG tasks hand off findings across agents.',
    context: 'Output structured comparison rows to Google Sheets.',
    status: 'executing',
    planner_agent: 'chatgpt',
    routing_policy: 'auto_fallback',
    sheet_url: DEFAULT_SHEET,
    plan_summary: 'Grok and Gemini gather live catalysts and baseline filings in parallel (Layer 0) -> Kimi synthesizes long-context supply-chain bottlenecks (Layer 1) -> Venice red-teams every assumption (Layer 2) -> ChatGPT writes the final decision table (Layer 3).',
    progress: { percent: 60, weighted_percent: 58, done: 3, total: 5, ready: 0, blocked: 1, in_progress: 1, failed: 0 },
    tasks: [
      {
        id: 'T1', layer: 0, title: 'Live X/news catalyst & sentiment scan', description: 'Scan breaking catalysts and sentiment shifts.',
        depends_on: [], assigned_agent: 'grok', completed_by: 'grok', deliverable_type: 'research', weight: 2, status: 'done',
        output: { summary: 'Identified 4 near-term catalysts and retail crowding risk.', key_findings: ['Catalyst A scheduled next month', 'Positioning heavily skewed bullish'], risks_or_gaps: ['Unverified rumor on supplier delay'], confidence: 82, sources: ['X live feed'] },
      },
      {
        id: 'T2', layer: 0, title: 'Baseline financials & peer mapping', description: 'Compile revenue exposure, margins, and pure-play peers.',
        depends_on: [], assigned_agent: 'gemini', completed_by: 'gemini', deliverable_type: 'table', weight: 2, status: 'done',
        output: { summary: 'Mapped 6 pure-play companies with margin and backlog benchmarks.', key_findings: ['Top 2 hold 64% segment share'], risks_or_gaps: ['Private competitors lack filings'], confidence: 88, sources: ['10-K filings'] },
      },
      {
        id: 'T3', layer: 1, title: 'Deep supply-chain bottleneck synthesis', description: 'Cross-reference T1 catalysts with T2 filings to pinpoint constraints.',
        depends_on: ['T1', 'T2'], assigned_agent: 'kimi', completed_by: 'kimi', deliverable_type: 'synthesis', weight: 3, status: 'done',
        output: { summary: 'Lead times on key components remain 18–24 months despite capex announcements.', key_findings: ['Bottleneck sits at Tier-2 packaging'], risks_or_gaps: ['Double-ordering risk in H2'], confidence: 86, sources: ['T1 + T2 synthesis'] },
      },
      {
        id: 'T4', layer: 2, title: 'Ruthless contrarian & pre-mortem critique', description: 'Attack T3 thesis, expose consensus blind spots and short case.',
        depends_on: ['T3'], assigned_agent: 'venice', deliverable_type: 'critique', weight: 2, status: 'in_progress',
      },
      {
        id: 'T5', layer: 3, title: 'Final ranked dossier & Google Sheets matrix', description: 'Combine T3 synthesis and T4 red-team into actionable final scorecard.',
        depends_on: ['T3', 'T4'], assigned_agent: 'chatgpt', deliverable_type: 'final_report', weight: 3, status: 'pending',
      },
    ],
    blackboard: {
      facts: [
        { ts: new Date().toISOString(), by_agent: 'gemini', task_id: 'T2', fact: 'Top 2 pure-play leaders control ~64% of segment backlog.', confidence: 88 },
        { ts: new Date().toISOString(), by_agent: 'kimi', task_id: 'T3', fact: 'Tier-2 component lead times remain 18–24 months.', confidence: 86 },
      ],
      messages: [
        { timestamp: new Date().toISOString(), from_agent: 'grok', to_agent: 'venice', type: 'handoff', task_id: 'T1', message: 'Stress-test the unverified supplier delay rumor from X before final scoring.' },
        { timestamp: new Date().toISOString(), from_agent: 'kimi', to_agent: 'venice', type: 'critique_request', task_id: 'T3', message: 'Check whether H2 double-ordering invalidates the backlog growth metric.' },
      ],
    },
    logs: [
      { ts: new Date().toISOString(), level: 'info', agent: 'venice', text: 'Leased [T4] "Ruthless contrarian & pre-mortem critique" to @venice.' },
      { ts: new Date().toISOString(), level: 'info', agent: 'kimi', text: '[T3] completed by @kimi (58% overall).' },
    ],
  },
};

let currentState = structuredClone(DEMO_STATE);
let goalModalMode = 'create';

const $ = (id) => document.getElementById(id);

function getConfig() {
  return {
    url: (localStorage.getItem(STORE_URL) || '').trim().replace(/\/+$/, ''),
    token: (localStorage.getItem(STORE_TOKEN) || '').trim(),
  };
}

function isLiveMode() {
  const c = getConfig();
  return Boolean(c.url && c.token);
}

function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), 3200);
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function relTime(iso) {
  if (!iso) return 'never';
  const sec = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (sec < 60) return `${sec}s ago`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  return `${Math.floor(sec / 3600)}h ago`;
}

async function api(path, opts = {}) {
  const { url, token } = getConfig();
  if (!url || !token) throw new Error('Connect your Cloudflare Worker first (Demo Mode is read-only).');
  const res = await fetch(`${url}${path}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
      ...(opts.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
  if (!res.ok || data.ok === false) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

async function refreshState(silent = false) {
  if (!isLiveMode()) {
    currentState = structuredClone(DEMO_STATE);
    render();
    return;
  }
  try {
    const data = await api('/api/state');
    currentState = data;
    render();
    if (!silent) toast('Workspace refreshed');
  } catch (err) {
    $('connBadge').className = 'badge err';
    $('connBadge').textContent = 'Worker Error';
    if (!silent) toast(`Sync error: ${err.message}`);
  }
}

function render() {
  const { mission, fleet } = currentState;
  const badge = $('connBadge');
  if (currentState.demo) {
    badge.className = 'badge warn';
    badge.textContent = 'Demo Mode — Click Connect Worker';
  } else {
    const onlineCount = (fleet || []).filter((a) => a.is_online).length;
    badge.className = onlineCount > 0 ? 'badge ok' : 'badge err';
    badge.textContent = onlineCount > 0 ? `Live · ${onlineCount}/5 Agents Online` : 'Live · 0 Agents Online';
  }

  // Fleet Grid
  $('fleetGrid').innerHTML = (fleet || []).map((a) => {
    const dotCls = a.status === 'needs_login' || a.status === 'rate_limited' || a.status === 'dom_error'
      ? 'err'
      : (a.status === 'working' ? 'warn' : (a.is_online ? 'online' : 'off'));
    return `
      <div class="agent-pill ${a.enabled ? '' : 'disabled'}">
        <div class="agent-head">
          <span class="agent-name">
            <span class="dot ${dotCls}"></span>
            <span style="color:${esc(a.color)}">${esc(a.name)}</span>
          </span>
          <button class="small" data-toggle-agent="${esc(a.id)}" data-enabled="${a.enabled ? '1' : '0'}">${a.enabled ? 'On' : 'Off'}</button>
        </div>
        <div class="agent-meta">
          <span>${esc(a.status_message || a.status)}</span>
          <span>${a.turns_last_hour || 0}/${a.max_turns_per_hour || 15}/hr</span>
        </div>
        <div class="agent-meta">
          <span>${esc(a.role)}</span>
          <span>${relTime(a.last_seen_at)}</span>
        </div>
      </div>`;
  }).join('');

  // Goal Hero & Progress Ring
  const p = mission.progress || { weighted_percent: 0, done: 0, total: 0, ready: 0, blocked: 0, in_progress: 0, failed: 0 };
  const pct = p.weighted_percent || 0;
  $('goalTitle').textContent = mission.title || 'No active goal yet';
  $('goalObjective').textContent = mission.objective || 'Click "+ Set Goal" to define a goal for your AI workspace.';
  $('planSummary').textContent = mission.plan_summary ? `Strategy: ${mission.plan_summary}` : '';
  $('goalStatusBadge').textContent = (mission.status || 'idle').toUpperCase();
  $('goalStatusBadge').className = `badge ${mission.status === 'completed' ? 'ok' : mission.status === 'paused' ? 'warn' : 'accent'}`;
  $('goalMeta').textContent = mission.id ? `ID: ${mission.id} · Planner: @${mission.planner_agent} · Routing: ${mission.routing_policy}` : '';
  $('btnPauseResume').textContent = mission.status === 'paused' ? 'Resume' : 'Pause';
  $('btnOpenSheet').href = mission.sheet_url || DEFAULT_SHEET;

  const circumference = 326.7;
  $('progressArc').style.strokeDashoffset = String(circumference - (circumference * pct) / 100);
  $('progressArc').style.stroke = pct === 100 ? '#22c55e' : '#38bdf8';
  $('progressPct').textContent = `${pct}%`;
  $('progressCount').textContent = `${p.done} / ${p.total} tasks`;
  $('progressBreakdown').textContent = `Running: ${p.in_progress} · Ready: ${p.ready} · Waiting: ${p.blocked}${p.failed ? ` · Failed: ${p.failed}` : ''}`;

  renderDag(mission);
  renderBlackboard(mission);
  renderDeliverable(mission);
  renderLogs(mission);
}

function renderDag(mission) {
  const container = $('dagLayers');
  const tasks = mission.tasks || [];
  if (!tasks.length) {
    container.innerHTML = `<div class="card muted">${mission.status === 'planning'
      ? `Waiting for @${esc(mission.planner_agent)} to decompose the goal into prerequisite subtasks...`
      : 'No subtasks yet. Click "+ Set Goal" to create one.'}</div>`;
    return;
  }

  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const byLayer = new Map();
  for (const t of tasks) {
    const layer = Number.isFinite(t.layer) ? t.layer : 0;
    if (!byLayer.has(layer)) byLayer.set(layer, []);
    byLayer.get(layer).push(t);
  }

  const sortedLayers = [...byLayer.keys()].sort((a, b) => a - b);
  container.innerHTML = sortedLayers.map((layerIdx) => {
    const items = byLayer.get(layerIdx);
    const label = layerIdx === 0 ? 'Layer 0 · Root Prerequisites' : (layerIdx === sortedLayers[sortedLayers.length - 1] ? `Layer ${layerIdx} · Final Synthesis` : `Layer ${layerIdx} · Depends on Earlier Layers`);
    const cards = items.map((t) => {
      const depsMet = (t.depends_on || []).every((d) => taskMap.get(d)?.status === 'done');
      const visualStatus = t.status === 'pending' && depsMet ? 'ready' : t.status;
      const agentId = t.completed_by || t.active_agent || t.assigned_agent || 'any';
      const color = AGENT_COLORS[agentId] || '#64748b';
      const depChips = (t.depends_on || []).map((d) => {
        const met = taskMap.get(d)?.status === 'done';
        return `<span class="dep-chip ${met ? 'met' : ''}">needs ${esc(d)} ${met ? '✓' : '⏳'}</span>`;
      }).join('');
      return `
        <div class="task-card ${visualStatus}" data-open-task="${esc(t.id)}">
          <div class="task-top">
            <span class="task-id">${esc(t.id)} · w${t.weight || 1}</span>
            <span class="agent-tag" style="background:${color}">@${esc(agentId)}</span>
          </div>
          <div class="task-title">${esc(t.title)}</div>
          <div class="muted" style="font-size:0.78rem;">${esc((t.output && t.output.summary) || t.description).slice(0, 120)}</div>
          <div class="dep-chips">
            <span class="dep-chip">${esc(visualStatus.replace('_', ' '))}</span>
            ${depChips}
          </div>
        </div>`;
    }).join('');
    return `<div class="layer-block"><div class="layer-title"><span>${label}</span><span>${items.length} task(s)</span></div><div class="task-grid">${cards}</div></div>`;
  }).join('');
}

function renderBlackboard(mission) {
  const bb = mission.blackboard || { facts: [], messages: [] };
  $('msgList').innerHTML = (bb.messages || []).slice().reverse().map((m) => `
    <div class="feed-item">
      <div style="display:flex; justify-content:space-between; gap:6px; margin-bottom:4px;">
        <span><strong style="color:${AGENT_COLORS[m.from_agent] || '#fff'}">@${esc(m.from_agent)}</strong> → <strong>@${esc(m.to_agent)}</strong> <span class="badge">${esc(m.type || 'handoff')}</span></span>
        <span class="muted" style="font-size:0.74rem;">${esc(m.task_id || '')} · ${relTime(m.timestamp)}</span>
      </div>
      <div>${esc(m.message)}</div>
    </div>`).join('') || '<div class="muted">No cross-agent messages yet.</div>';

  $('factList').innerHTML = (bb.facts || []).slice().reverse().map((f) => `
    <div class="feed-item">
      <div style="display:flex; justify-content:space-between; margin-bottom:3px;">
        <span style="color:${AGENT_COLORS[f.by_agent] || '#fff'}; font-weight:600;">@${esc(f.by_agent)} (${esc(f.task_id)})</span>
        <span class="muted" style="font-size:0.74rem;">${f.confidence || 80}% conf</span>
      </div>
      <div>${esc(f.fact)}</div>
    </div>`).join('') || '<div class="muted">No shared blackboard facts yet.</div>';
}

function renderDeliverable(mission) {
  $('finalDeliverable').textContent = mission.final_deliverable || 'Final deliverable will appear here automatically once all prerequisite DAG tasks reach 100%.';
}

function renderLogs(mission) {
  $('logList').innerHTML = (mission.logs || []).map((l) => `
    <div class="feed-item">
      <span class="muted" style="font-size:0.74rem;">${relTime(l.ts)} · @${esc(l.agent || 'hub')}</span>
      <div>${esc(l.text)}</div>
    </div>`).join('') || '<div class="muted">No log entries yet.</div>';
}

function openTaskModal(taskId) {
  const t = (currentState.mission.tasks || []).find((x) => x.id === taskId);
  if (!t) return;
  $('taskModalTitle').textContent = `[${t.id}] ${t.title}`;
  const out = t.output || {};
  $('taskInspectorBody').innerHTML = `
    <p class="muted"><strong>Status:</strong> ${esc(t.status)} · <strong>Assigned:</strong> @${esc(t.assigned_agent)} ${t.completed_by ? `· <strong>Done by:</strong> @${esc(t.completed_by)}` : ''} · <strong>Depends on:</strong> ${(t.depends_on || []).join(', ') || 'None'}</p>
    <label>Description</label>
    <div class="pre-box">${esc(t.description)}</div>
    ${t.last_error ? `<label style="color:#fca5a5;">Last Error</label><div class="pre-box">${esc(t.last_error)}</div>` : ''}
    ${out.summary ? `<label>Summary (Confidence: ${out.confidence || 80}%)</label><div class="pre-box">${esc(out.summary)}</div>` : ''}
    ${(out.key_findings || []).length ? `<label>Key Findings</label><div class="pre-box">${esc(out.key_findings.map((x) => '• ' + x).join('\n'))}</div>` : ''}
    ${out.detailed_markdown ? `<label>Detailed Notes</label><div class="pre-box">${esc(out.detailed_markdown)}</div>` : ''}
    <label>Reassign Agent</label>
    <div style="display:flex; gap:8px;">
      <select id="reassignSelect">
        ${['any', 'chatgpt', 'venice', 'kimi', 'gemini', 'grok'].map((id) => `<option value="${id}" ${t.assigned_agent === id ? 'selected' : ''}>@${id}</option>`).join('')}
      </select>
      <button id="btnApplyReassign" class="small primary">Reassign</button>
      <button id="btnRetryTask" class="small">Retry Task</button>
    </div>`;
  $('btnApplyReassign').onclick = async () => {
    try {
      await api('/api/tasks', { method: 'POST', body: JSON.stringify({ ...t, assigned_agent: $('reassignSelect').value }) });
      closeModal('taskModal');
      await refreshState();
      toast(`Reassigned ${t.id}`);
    } catch (e) { toast(e.message); }
  };
  $('btnRetryTask').onclick = async () => {
    try {
      await api(`/api/tasks/${encodeURIComponent(t.id)}/retry`, { method: 'POST' });
      closeModal('taskModal');
      await refreshState();
      toast(`Queued ${t.id} for retry`);
    } catch (e) { toast(e.message); }
  };
  openModal('taskModal');
}

function openModal(id) { $(id).classList.add('open'); }
function closeModal(id) { $(id).classList.remove('open'); }

// Event Wiring
document.addEventListener('click', async (e) => {
  const closeId = e.target.getAttribute('data-close');
  if (closeId) return closeModal(closeId);

  const tab = e.target.getAttribute('data-tab');
  if (tab) {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.getAttribute('data-tab') === tab));
    document.querySelectorAll('.tab-panel').forEach((p) => { p.style.display = p.id === `tab-${tab}` ? '' : 'none'; });
    return;
  }

  const card = e.target.closest('[data-open-task]');
  if (card) return openTaskModal(card.getAttribute('data-open-task'));

  const toggleAgent = e.target.getAttribute('data-toggle-agent');
  if (toggleAgent) {
    try {
      const next = e.target.getAttribute('data-enabled') !== '1';
      await api(`/api/agents/${toggleAgent}`, { method: 'PATCH', body: JSON.stringify({ enabled: next }) });
      await refreshState();
    } catch (err) { toast(err.message); }
  }
});

$('btnNewGoal').onclick = () => {
  goalModalMode = 'create';
  $('goalModalTitle').textContent = 'Set New Goal';
  $('fTitle').value = '';
  $('fObjective').value = '';
  $('fContext').value = '';
  $('fSheetUrl').value = currentState.mission.sheet_url || DEFAULT_SHEET;
  openModal('goalModal');
};

$('btnEditGoal').onclick = () => {
  goalModalMode = 'edit';
  const m = currentState.mission;
  $('goalModalTitle').textContent = 'Edit Active Goal';
  $('fTitle').value = m.title || '';
  $('fObjective').value = m.objective || '';
  $('fContext').value = m.context || '';
  $('fPlanner').value = m.planner_agent || 'chatgpt';
  $('fRouting').value = m.routing_policy || 'auto_fallback';
  $('fSheetUrl').value = m.sheet_url || DEFAULT_SHEET;
  openModal('goalModal');
};

$('btnSaveGoal').onclick = async () => {
  const payload = {
    title: $('fTitle').value.trim(),
    objective: $('fObjective').value.trim(),
    context: $('fContext').value.trim(),
    planner_agent: $('fPlanner').value,
    routing_policy: $('fRouting').value,
    sheet_url: $('fSheetUrl').value.trim(),
  };
  try {
    await api('/api/goal', { method: goalModalMode === 'create' ? 'POST' : 'PATCH', body: JSON.stringify(payload) });
    closeModal('goalModal');
    await refreshState();
    toast(goalModalMode === 'create' ? 'New goal launched!' : 'Goal updated');
  } catch (e) { toast(e.message); }
};

$('btnPauseResume').onclick = async () => {
  const m = currentState.mission;
  const nextStatus = m.status === 'paused' ? (m.tasks.length ? 'executing' : 'planning') : 'paused';
  try {
    await api('/api/goal', { method: 'PATCH', body: JSON.stringify({ status: nextStatus }) });
    await refreshState();
  } catch (e) { toast(e.message); }
};

$('btnReplan').onclick = async () => {
  if (!confirm('Reset the current subtask DAG and let the planner build a fresh prerequisite graph?')) return;
  try {
    await api('/api/goal/replan', { method: 'POST' });
    await refreshState();
    toast('Reset to planning phase');
  } catch (e) { toast(e.message); }
};

$('btnAddTask').onclick = async () => {
  const title = prompt('Subtask title:');
  if (!title) return;
  const description = prompt('Subtask instructions:') || title;
  const depsRaw = prompt('Prerequisite Task IDs (comma-separated, or blank for root):') || '';
  const agent = prompt('Assign agent (any, chatgpt, venice, kimi, gemini, grok):', 'any') || 'any';
  try {
    await api('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({
        title, description, assigned_agent: agent.trim().toLowerCase(),
        depends_on: depsRaw.split(',').map((s) => s.trim()).filter(Boolean),
      }),
    });
    await refreshState();
    toast('Subtask added');
  } catch (e) { toast(e.message); }
};

$('btnSendMsg').onclick = async () => {
  const msg = $('msgInput').value.trim();
  if (!msg) return;
  try {
    await api('/api/blackboard/message', { method: 'POST', body: JSON.stringify({ to_agent: $('msgTarget').value, message: msg }) });
    $('msgInput').value = '';
    await refreshState();
    toast('Directive posted to blackboard');
  } catch (e) { toast(e.message); }
};

$('btnResync').onclick = async () => {
  try {
    const r = await api('/api/sheets/resync', { method: 'POST' });
    toast(r.ok ? 'Google Sheet synced!' : `Sheet sync: ${JSON.stringify(r.sheet_sync)}`);
  } catch (e) { toast(e.message); }
};

$('btnExportCsv').onclick = async () => {
  if (!isLiveMode()) return toast('Connect Worker to export live CSV.');
  try {
    const { url, token } = getConfig();
    const res = await fetch(`${url}/api/export?format=csv`, { headers: { Authorization: `Bearer ${token}` } });
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${currentState.mission.id || 'mission'}.csv`;
    a.click();
  } catch (e) { toast(e.message); }
};

$('btnRefresh').onclick = () => refreshState(false);

$('btnSettings').onclick = () => {
  const c = getConfig();
  $('sWorkerUrl').value = c.url;
  $('sToken').value = c.token;
  openModal('settingsModal');
};

$('btnSaveSettings').onclick = async () => {
  localStorage.setItem(STORE_URL, $('sWorkerUrl').value.trim().replace(/\/+$/, ''));
  localStorage.setItem(STORE_TOKEN, $('sToken').value.trim());
  closeModal('settingsModal');
  await refreshState(false);
};

$('btnClearSettings').onclick = () => {
  localStorage.removeItem(STORE_URL);
  localStorage.removeItem(STORE_TOKEN);
  closeModal('settingsModal');
  refreshState(true);
  toast('Switched to Demo Mode');
};

// Support 1-click private connect link via URL hash (#worker=...&token=...) — never sent to servers
(function importHashConfig() {
  if (!location.hash || location.hash.length < 2) return;
  const params = new URLSearchParams(location.hash.slice(1));
  const w = params.get('worker');
  const t = params.get('token');
  if (w && t) {
    localStorage.setItem(STORE_URL, w.trim().replace(/\/+$/, ''));
    localStorage.setItem(STORE_TOKEN, t.trim());
    history.replaceState(null, '', location.pathname + location.search);
  }
})();

refreshState(true);
setInterval(() => { if (!document.hidden && isLiveMode()) refreshState(true); }, 20000);

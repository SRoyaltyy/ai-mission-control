// AI Mission Control — Live WhatsApp-Style Multi-Agent Dashboard (v2.0.0)

const UI_VERSION = '2.0.0';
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
  worker_version: UI_VERSION,
  sheets_configured: false,
  fleet: [
    { id: 'chatgpt', name: 'ChatGPT (GPT-6.2)', role: 'Lead Planner & Synthesizer', color: '#10a37f', enabled: true, status: 'online', is_online: true, runner_version: UI_VERSION, status_message: 'Ready', turns_last_hour: 3, max_turns_per_hour: 20, last_seen_at: new Date().toISOString() },
    { id: 'venice', name: 'Venice AI', role: 'Red-Team & Uncensored Analyst', color: '#a855f7', enabled: true, status: 'working', is_online: true, runner_version: UI_VERSION, status_message: 'Debating R2_2', turns_last_hour: 4, max_turns_per_hour: 22, last_seen_at: new Date().toISOString() },
    { id: 'kimi', name: 'Kimi', role: 'Deep Context & Research Analyst', color: '#3b82f6', enabled: true, status: 'online', is_online: true, runner_version: UI_VERSION, status_message: 'Ready', turns_last_hour: 2, max_turns_per_hour: 20, last_seen_at: new Date().toISOString() },
    { id: 'gemini', name: 'Google AI Pro (Gemini)', role: 'Broad Researcher & Cross-Checker', color: '#f59e0b', enabled: true, status: 'online', is_online: true, runner_version: UI_VERSION, status_message: 'Ready', turns_last_hour: 2, max_turns_per_hour: 20, last_seen_at: new Date().toISOString() },
    { id: 'grok', name: 'Grok', role: 'Real-Time Pulse & Catalyst Scout', color: '#ef4444', enabled: true, status: 'online', is_online: true, runner_version: UI_VERSION, status_message: 'Ready', turns_last_hour: 3, max_turns_per_hour: 20, last_seen_at: new Date().toISOString() },
  ],
  mission: {
    id: 'demo-goal-001',
    title: 'Demo: Live WhatsApp-Style Multi-AI Brainstorm Room',
    objective: 'Connect your Cloudflare Worker via "Connect Worker" to watch ChatGPT, Venice, Kimi, Gemini, and Grok debate ideas live and translate every turn into ELI5.',
    context: 'Output structured comparison rows + 5-part ELI5 summary.',
    mode: 'group_chat',
    status: 'executing',
    planner_agent: 'kimi',
    routing_policy: 'auto_fallback',
    pacing_preset: 'balanced',
    sheet_url: DEFAULT_SHEET,
    plan_summary: '4-round Live Group Discussion: Alignment Lock (R0) → Parallel Proposals (R1) → Live Peer Debate (R2) → Final ELI5 Blueprint (R3).',
    progress: { percent: 60, weighted_percent: 58, done: 3, total: 5, ready: 0, blocked: 1, in_progress: 1, failed: 0 },
    consensus_brief: {
      agreed: [
        'Every company card must stay compact (< 5 KB) and cite exact SEC filing paragraphs.',
        'Pure-play revenue exposure (>= 40%) beats mega-cap conglomerates (< 15% slice).',
      ],
      open_debates: [
        'Should we add a dedicated shelf-offering / dilution trap score for small-cap biotechs?',
      ],
    },
    tasks: [
      { id: 'R0_ALIGN', layer: 0, title: 'Lock shared goal scope & ELI5 framing', description: 'Define scope and terms.', depends_on: [], assigned_agent: 'kimi', completed_by: 'kimi', deliverable_type: 'alignment', weight: 2, status: 'done', output: { eli5_takeaway: 'Before building a LEGO castle together, everyone agrees we are building a castle, not a spaceship.', summary: 'Locked 7-field company card scope and pure-play threshold.' } },
      { id: 'R1_1', layer: 1, title: 'Grok: Catalyst & narrative mapping', description: 'Map live catalysts to causal roles.', depends_on: ['R0_ALIGN'], assigned_agent: 'grok', completed_by: 'grok', deliverable_type: 'proposal', weight: 3, status: 'done', output: { eli5_takeaway: 'During a gold rush, sell shovels (NVDA) instead of guessing which miner strikes gold.', summary: 'Mapped Arms Dealer vs Direct Victim vs Unscathed Rival roles.' } },
      { id: 'R1_2', layer: 1, title: 'Kimi: SEC filing structural fields', description: 'Define SEC 10-K inputs/outputs and pass-through clauses.', depends_on: ['R0_ALIGN'], assigned_agent: 'kimi', completed_by: 'kimi', deliverable_type: 'proposal', weight: 3, status: 'done', output: { eli5_takeaway: 'Check if a lemonade stand buys expensive lemons and can raise cup prices without losing kids.', summary: 'Added Input/Output pass-through elasticity and named supplier/customer graph.' } },
      { id: 'R2_1', layer: 2, title: 'Venice: Red-team critique & trap check', description: 'Attack weak assumptions from R1.', depends_on: ['R1_1', 'R1_2'], assigned_agent: 'venice', deliverable_type: 'debate', weight: 3, status: 'in_progress' },
      { id: 'R3_FINAL', layer: 3, title: 'Final Consensus & 5-Part ELI5 Blueprint', description: 'Merge all rounds into final rubric.', depends_on: ['R2_1'], assigned_agent: 'chatgpt', deliverable_type: 'final_report', weight: 4, status: 'pending' },
    ],
    blackboard: {
      facts: [
        { ts: new Date().toISOString(), by_agent: 'kimi', task_id: 'R1_2', fact: 'Freight brokers (RXO) pass through fuel surcharges while asset carriers absorb diesel spikes.', confidence: 90 },
      ],
      messages: [
        { timestamp: new Date().toISOString(), from_agent: 'kimi', to_agent: 'all', type: 'alignment', task_id: 'R0_ALIGN', message: 'Team — we are locking the scope: design the exact compact company dossier fields so Lane pairs any headline to the right pure-play ticker.', eli5_takeaway: 'Think of each company card like a Pokémon trading card: 7 crisp stats on the front so you pick the right fighter in 2 seconds!' },
        { timestamp: new Date().toISOString(), from_agent: 'grok', to_agent: 'kimi', type: 'debate', task_id: 'R1_1', message: '@kimi love the trading card idea — we MUST add an Explicit Negation field so Lane stops confusing asset-light brokers with truck owners!', eli5_takeaway: 'Write "NOT a hotel owner" right on Airbnb\'s card so nobody blames Airbnb when hotel buildings get flooded.' },
      ],
    },
    logs: [
      { ts: new Date().toISOString(), level: 'info', agent: 'venice', text: 'Leased [R2_1] "Venice: Red-team critique & trap check" to @venice.' },
    ],
    explainer_chat: {
      agent: 'venice',
      pending: null,
      messages: [
        { id: 'demo-1', role: 'assistant', agent: 'venice', ts: new Date().toISOString(), text: 'Hi! I am **@venice**, your 1-on-1 Live Explainer.\n\nAsk me anything about what the team is building here and I will break it down in plain 5-part ADHD / ELI5 English.' },
      ],
    },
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
  toast._t = setTimeout(() => el.classList.remove('show'), 3400);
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

function renderHealthAlert(state) {
  const box = $('healthAlert');
  if (state.demo) { box.style.display = 'none'; return; }

  const warnings = [];
  const workerVer = state.worker_version || '1.x (old)';
  if (workerVer !== UI_VERSION) {
    warnings.push(`Cloudflare Worker is running ${workerVer} (UI expects v${UI_VERSION}) — deploy worker/dist/worker.js to activate v2.0 Live Group Chat & Markdown rescue.`);
  }
  const staleTabs = (state.fleet || []).filter((a) => a.is_online && !(a.runner_version || '').startsWith('2.'));
  if (staleTabs.length) {
    const names = staleTabs.map((a) => `@${a.id} (${a.runner_version || 'v1.x'})`).join(', ');
    warnings.push(`Outdated Tampermonkey tab(s): ${names} — update to v${UI_VERSION} in Oracle VM Firefox for clean reply capture & instant lock release.`);
  }
  const errTabs = (state.fleet || []).filter((a) => a.enabled && ['needs_login', 'dom_error', 'rate_limited'].includes(a.status));
  if (errTabs.length) {
    warnings.push(`Attention needed: ${errTabs.map((a) => `@${a.id} [${a.status}: ${a.status_message}]`).join(' · ')}`);
  }

  if (warnings.length) {
    box.style.display = 'block';
    box.innerHTML = warnings.map((w) => `<div>⚠ ${esc(w)}</div>`).join('');
  } else {
    box.style.display = 'none';
  }
}

function render() {
  const { mission, fleet } = currentState;
  const badge = $('connBadge');
  const vBadge = $('versionBadge');
  const wVer = currentState.worker_version || '1.x';
  vBadge.textContent = currentState.demo ? `Demo v${UI_VERSION}` : `UI v${UI_VERSION} · Worker v${wVer}`;
  vBadge.className = `badge ${wVer === UI_VERSION ? 'ok' : 'warn'}`;

  if (currentState.demo) {
    badge.className = 'badge warn';
    badge.textContent = 'Demo Mode — Click Connect Worker';
  } else {
    const onlineCount = (fleet || []).filter((a) => a.is_online).length;
    badge.className = onlineCount > 0 ? 'badge ok' : 'badge err';
    badge.textContent = onlineCount > 0 ? `Live · ${onlineCount}/5 Agents Online` : 'Live · 0 Agents Online';
  }

  if (mission.pacing_preset && $('pacingSelect')) {
    $('pacingSelect').value = mission.pacing_preset;
  }

  renderHealthAlert(currentState);

  // Fleet Grid
  $('fleetGrid').innerHTML = (fleet || []).map((a) => {
    const dotCls = a.status === 'needs_login' || a.status === 'rate_limited' || a.status === 'dom_error'
      ? 'err'
      : (a.status === 'working' ? 'warn' : (a.is_online ? 'online' : 'off'));
    const rVer = a.runner_version ? `v${a.runner_version}` : (a.is_online ? 'v1.x' : '—');
    const verCls = (a.runner_version || '').startsWith('2.') ? 'ok' : (a.is_online ? 'stale' : '');
    return `
      <div class="agent-pill ${a.enabled ? '' : 'disabled'}">
        <div class="agent-head">
          <span class="agent-name">
            <span class="dot ${dotCls}"></span>
            <span style="color:${esc(a.color)}">${esc(a.name)}</span>
          </span>
          <div style="display:flex; gap:5px; align-items:center;">
            <span class="ver-tag ${verCls}">${esc(rVer)}</span>
            <button class="small" data-toggle-agent="${esc(a.id)}" data-enabled="${a.enabled ? '1' : '0'}">${a.enabled ? 'On' : 'Off'}</button>
          </div>
        </div>
        <div class="agent-meta">
          <span>${esc(a.status_message || a.status)}</span>
          <span>${a.turns_last_hour || 0}/${a.max_turns_per_hour || 20}/hr</span>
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
  $('goalObjective').textContent = mission.objective || 'Click "+ Set Goal" to start a live AI group discussion.';
  $('planSummary').textContent = mission.plan_summary ? `Flow: ${mission.plan_summary}` : '';
  $('goalStatusBadge').textContent = (mission.status || 'idle').toUpperCase();
  $('goalStatusBadge').className = `badge ${mission.status === 'completed' ? 'ok' : mission.status === 'paused' ? 'warn' : 'accent'}`;
  $('goalMeta').textContent = mission.id
    ? `ID: ${mission.id} · Mode: ${mission.mode === 'dag' ? 'Architect DAG' : 'Live Group Chat'} · Moderator: @${mission.planner_agent} · Routing: ${mission.routing_policy}`
    : '';
  $('btnPauseResume').textContent = mission.status === 'paused' ? 'Resume' : 'Pause';
  $('btnOpenSheet').href = mission.sheet_url || DEFAULT_SHEET;

  const circumference = 326.7;
  $('progressArc').style.strokeDashoffset = String(circumference - (circumference * pct) / 100);
  $('progressArc').style.stroke = pct === 100 ? '#22c55e' : '#38bdf8';
  $('progressPct').textContent = `${pct}%`;
  $('progressCount').textContent = `${p.done} / ${p.total} turns`;
  $('progressBreakdown').textContent = `Active: ${p.in_progress} · Ready: ${p.ready} · Queued: ${p.blocked}${p.failed ? ` · Failed: ${p.failed}` : ''}`;

  renderBlackboard(mission, fleet);
  renderExplainer(mission, fleet);
  renderDag(mission);
  renderDeliverable(mission);
  renderLogs(mission);
}

function renderSimpleMarkdown(raw) {
  // Defensive spacing if any legacy message arrived without newlines around 5-part ADHD headings
  let normalized = String(raw || '');
  if (!normalized.includes('\n')) {
    normalized = normalized
      .replace(/(?<!\n)(0\.\s*BASELINE CONCEPTS|1\.\s*GOAL|2\.\s*WHAT SHOULD HAPPEN|3\.\s*WHAT SHOULD NOT HAPPEN|4\.\s*ELI5)/gi, '\n\n$1\n')
      .replace(/([.!?])([A-Z][a-zA-Z0-9\s-]{2,26}:)/g, '$1\n- $2');
  }
  const safe = esc(normalized);
  const lines = safe.split(/\r?\n/);
  let html = '';
  let inList = false;

  const fmtInline = (s) => s
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (inList) { html += '</ul>'; inList = false; }
      continue;
    }
    if (/^#{1,4}\s+/.test(trimmed)) {
      if (inList) { html += '</ul>'; inList = false; }
      html += `<h4>${fmtInline(trimmed.replace(/^#{1,4}\s+/, ''))}</h4>`;
    } else if (/^([0-4]\.\s+(?:BASELINE CONCEPTS|GOAL|WHAT SHOULD HAPPEN|WHAT SHOULD NOT HAPPEN|ELI5).*)$/i.test(trimmed)) {
      if (inList) { html += '</ul>'; inList = false; }
      html += `<h4>${fmtInline(trimmed)}</h4>`;
    } else if (/^([-*•])\s+/.test(trimmed)) {
      if (!inList) { html += '<ul>'; inList = true; }
      html += `<li>${fmtInline(trimmed.replace(/^([-*•])\s+/, ''))}</li>`;
    } else {
      if (inList) { html += '</ul>'; inList = false; }
      html += `<p>${fmtInline(trimmed)}</p>`;
    }
  }
  if (inList) html += '</ul>';
  return html || '<p></p>';
}

function renderExplainer(mission, fleet = []) {
  const ec = mission.explainer_chat || { agent: 'venice', messages: [], pending: null };
  const msgs = Array.isArray(ec.messages) ? ec.messages : [];
  const pending = ec.pending || null;
  const venice = (fleet || []).find((a) => a.id === 'venice');

  // Tab badge
  const tabBadge = $('explainerTabBadge');
  if (tabBadge) {
    if (pending) {
      tabBadge.style.display = 'inline-block';
      tabBadge.textContent = 'typing...';
    } else if (msgs.length) {
      tabBadge.style.display = 'inline-block';
      tabBadge.textContent = String(msgs.length);
    } else {
      tabBadge.style.display = 'none';
    }
  }

  // Venice live status
  const dot = $('veniceStatusDot');
  const stText = $('veniceStatusText');
  if (dot && stText) {
    if (!venice || !venice.is_online) {
      dot.className = 'dot off';
      stText.className = 'badge warn';
      stText.textContent = venice ? 'Venice Offline' : 'Demo Mode';
    } else if (pending || venice.status === 'working') {
      dot.className = 'dot warn';
      stText.className = 'badge accent';
      stText.textContent = 'Venice Explaining...';
    } else {
      dot.className = 'dot online';
      stText.className = 'badge ok';
      stText.textContent = `Venice Online · ${relTime(venice.last_seen_at)}`;
    }
  }

  // Context chips so user sees Venice holds live workspace context
  const chipsEl = $('explainerContextChips');
  if (chipsEl) {
    const agreedCount = (mission.consensus_brief?.agreed || []).length;
    const factCount = (mission.blackboard?.facts || []).length;
    const chatCount = (mission.blackboard?.messages || []).length;
    const hasDeliv = Boolean(mission.final_deliverable);
    chipsEl.innerHTML = [
      mission.title ? `Goal: ${mission.title.slice(0, 42)}${mission.title.length > 42 ? '…' : ''}` : 'Workspace Ready',
      `${agreedCount} Consensus`,
      `${factCount} Facts`,
      `${chatCount} Group Msgs`,
      hasDeliv ? 'Final Deliverable ✓' : `Progress ${mission.progress?.weighted_percent || 0}%`,
    ].map((c) => `<span class="ctx-chip">${esc(c)}</span>`).join('');
  }

  // Chat feed
  const feed = $('explainerFeed');
  if (feed) {
    const wasNearBottom = (feed.scrollHeight - feed.scrollTop - feed.clientHeight) < 80;
    const prevCount = Number(feed.dataset.msgCount || '0');

    feed.innerHTML = msgs.map((m) => {
      const isUser = m.role === 'user';
      return `
        <div class="chat-bubble explainer-bubble ${isUser ? 'human' : 'venice'}">
          <div class="bubble-meta">
            <strong style="color:${isUser ? '#38bdf8' : '#c084fc'}">${isUser ? 'You' : `@${esc(m.agent || 'venice')} (Live Explainer)`}</strong>
            <span class="muted" style="font-size:0.72rem;">${relTime(m.ts)}</span>
          </div>
          <div class="md-body">${isUser ? `<div class="bubble-body">${esc(m.text)}</div>` : renderSimpleMarkdown(m.text)}</div>
        </div>`;
    }).join('') || `
      <div class="muted" style="padding:28px 16px; text-align:center;">
        <div style="font-size:0.95rem; color:#e9d5ff; font-weight:600; margin-bottom:6px;">Start a normal 1-on-1 chat with Venice</div>
        <div>Venice already sees your active Goal, Pinned Consensus, Shared Facts, Group Chat, and Final Deliverable.<br/>Click any starter chip above or type a question below!</div>
      </div>`;

    feed.dataset.msgCount = String(msgs.length);
    if (wasNearBottom || msgs.length > prevCount) {
      feed.scrollTop = feed.scrollHeight;
    }
  }

  // Pending bar
  const pBar = $('explainerPendingBar');
  const pTxt = $('explainerPendingText');
  if (pBar && pTxt) {
    if (pending) {
      pBar.style.display = 'flex';
      const stage = pending.status === 'leased'
        ? `@${pending.agent || 'venice'} is reading the workspace and writing your reply...`
        : `Queued for @${pending.agent || 'venice'} (picks up within ~15s)...`;
      pTxt.textContent = stage;
    } else {
      pBar.style.display = 'none';
    }
  }
}

function renderBlackboard(mission, fleet = []) {
  const bb = mission.blackboard || { facts: [], messages: [] };
  const consensus = mission.consensus_brief || { agreed: [], open_debates: [] };

  const agreed = consensus.agreed || [];
  const debates = consensus.open_debates || [];
  $('consensusCounts').textContent = `${agreed.length} agreed · ${debates.length} open debate(s)`;
  $('consensusGrid').innerHTML = `
    <div>
      <div class="muted" style="font-size:0.75rem; margin-bottom:5px;">AGREED CONSENSUS</div>
      ${agreed.length ? agreed.slice(-6).map((x) => `<div class="consensus-pill agreed">✓ ${esc(x)}</div>`).join('') : '<div class="muted" style="font-size:0.8rem;">Consensus points will appear here as agents align.</div>'}
    </div>
    <div>
      <div class="muted" style="font-size:0.75rem; margin-bottom:5px;">OPEN DEBATES TO RESOLVE</div>
      ${debates.length ? debates.slice(-5).map((x) => `<div class="consensus-pill debate">? ${esc(x)}</div>`).join('') : '<div class="muted" style="font-size:0.8rem;">No unresolved debates yet.</div>'}
    </div>`;

  const msgs = bb.messages || [];
  $('chatCountBadge').textContent = `${msgs.length} message${msgs.length === 1 ? '' : 's'}`;

  const feedEl = $('msgList');
  const wasNearBottom = (feedEl.scrollHeight - feedEl.scrollTop - feedEl.clientHeight) < 80;

  feedEl.innerHTML = msgs.map((m) => {
    const isHuman = m.from_agent === 'human';
    const color = AGENT_COLORS[m.from_agent] || '#38bdf8';
    const rescuedTag = m.format_rescued ? '<span class="badge warn" style="font-size:0.66rem; padding:1px 6px;">rescued</span>' : '';
    const eli5Html = m.eli5_takeaway
      ? `<div class="eli5-box"><span class="eli5-label">ELI5</span>${esc(m.eli5_takeaway)}</div>`
      : '';
    return `
      <div class="chat-bubble ${isHuman ? 'human' : ''}" style="${isHuman ? '' : `border-left-color:${color}`}">
        <div class="bubble-meta">
          <span>
            <strong style="color:${color}">@${esc(m.from_agent)}</strong>
            → <strong>@${esc(m.to_agent || 'all')}</strong>
            <span class="badge" style="font-size:0.68rem; padding:1px 6px;">${esc(m.type || 'chat')}</span>
            ${rescuedTag}
          </span>
          <span class="muted" style="font-size:0.72rem;">${esc(m.task_id || '')} · ${relTime(m.timestamp)}</span>
        </div>
        <div class="bubble-body">${esc(m.message)}</div>
        ${eli5Html}
      </div>`;
  }).join('') || '<div class="muted" style="padding:18px; text-align:center;">No chat bubbles yet — click <strong>Start Live Group Chat</strong> above or post a message below to kick off the AI brainstorm!</div>';

  if (wasNearBottom) feedEl.scrollTop = feedEl.scrollHeight;

  // Live "typing..." indicator for working agents
  const working = (fleet || []).filter((a) => a.status === 'working');
  const typingBar = $('typingBar');
  if (working.length) {
    typingBar.style.display = 'block';
    typingBar.textContent = working.map((a) => `@${a.id} is typing (${a.status_message || 'working'})...`).join('  ·  ');
  } else {
    typingBar.style.display = 'none';
  }

  $('factList').innerHTML = (bb.facts || []).slice().reverse().map((f) => `
    <div class="feed-item">
      <div style="display:flex; justify-content:space-between; margin-bottom:3px;">
        <span style="color:${AGENT_COLORS[f.by_agent] || '#fff'}; font-weight:600;">@${esc(f.by_agent)} (${esc(f.task_id)})</span>
        <span class="muted" style="font-size:0.74rem;">${f.confidence || 80}% conf</span>
      </div>
      <div>${esc(f.fact)}</div>
    </div>`).join('') || '<div class="muted">Verified facts discovered during the group chat will be pinned here automatically.</div>';
}

function renderDag(mission) {
  const container = $('dagLayers');
  const tasks = mission.tasks || [];
  if (!tasks.length) {
    container.innerHTML = `<div class="card muted">${mission.status === 'planning'
      ? `Waiting for @${esc(mission.planner_agent)} to build the graph — or click <strong>Start Live Group Chat</strong> above to begin immediately!`
      : 'No discussion rounds yet. Click "+ Set Goal" to create one.'}</div>`;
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
    const label = layerIdx === 0 ? 'Round 0 · Alignment & Root Prerequisites'
      : (layerIdx === sortedLayers[sortedLayers.length - 1] ? `Round ${layerIdx} · Final Consensus & ELI5` : `Round ${layerIdx} · Parallel Debate & Refinement`);
    const cards = items.map((t) => {
      const depsMet = (t.depends_on || []).every((d) => taskMap.get(d)?.status === 'done');
      const visualStatus = t.status === 'pending' && depsMet ? 'ready' : t.status;
      const agentId = t.completed_by || t.active_agent || t.assigned_agent || 'any';
      const color = AGENT_COLORS[agentId] || '#64748b';
      const depChips = (t.depends_on || []).map((d) => {
        const met = taskMap.get(d)?.status === 'done';
        return `<span class="dep-chip ${met ? 'met' : ''}">needs ${esc(d)} ${met ? '✓' : '⏳'}</span>`;
      }).join('');
      const preview = (t.output && (t.output.eli5_takeaway || t.output.summary)) || t.description;
      return `
        <div class="task-card ${visualStatus}" data-open-task="${esc(t.id)}">
          <div class="task-top">
            <span class="task-id">${esc(t.id)} · w${t.weight || 1}</span>
            <span class="agent-tag" style="background:${color}">@${esc(agentId)}</span>
          </div>
          <div class="task-title">${esc(t.title)}</div>
          <div class="muted" style="font-size:0.78rem;">${esc(preview).slice(0, 140)}</div>
          <div class="dep-chips">
            <span class="dep-chip">${esc(visualStatus.replace('_', ' '))}</span>
            ${depChips}
          </div>
        </div>`;
    }).join('');
    return `<div class="layer-block"><div class="layer-title"><span>${label}</span><span>${items.length} turn(s)</span></div><div class="task-grid">${cards}</div></div>`;
  }).join('');
}

function renderDeliverable(mission) {
  $('finalDeliverable').textContent = mission.final_deliverable || 'Final ELI5 consensus deliverable will appear here automatically once all rounds reach 100%.';
}

function renderLogs(mission) {
  $('logList').innerHTML = (mission.logs || []).map((l) => `
    <div class="feed-item">
      <span class="muted" style="font-size:0.74rem;">${relTime(l.ts)} · @${esc(l.agent || 'hub')} · ${esc(l.level || 'info')}</span>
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
    <label>Instructions</label>
    <div class="pre-box">${esc(t.description)}</div>
    ${t.last_error ? `<label style="color:#fca5a5;">Last Error</label><div class="pre-box">${esc(t.last_error)}</div>` : ''}
    ${out.eli5_takeaway ? `<label style="color:#86efac;">ELI5 Takeaway</label><div class="pre-box">${esc(out.eli5_takeaway)}</div>` : ''}
    ${out.summary ? `<label>Summary (Confidence: ${out.confidence || 80}%)</label><div class="pre-box">${esc(out.summary)}</div>` : ''}
    ${(out.key_findings || []).length ? `<label>Key Findings</label><div class="pre-box">${esc(out.key_findings.map((x) => '• ' + x).join('\n'))}</div>` : ''}
    ${out.detailed_markdown ? `<label>Detailed Notes</label><div class="pre-box">${esc(out.detailed_markdown)}</div>` : ''}
    <label>Reassign Agent</label>
    <div style="display:flex; gap:8px;">
      <select id="reassignSelect">
        ${['any', 'chatgpt', 'venice', 'kimi', 'gemini', 'grok'].map((id) => `<option value="${id}" ${t.assigned_agent === id ? 'selected' : ''}>@${id}</option>`).join('')}
      </select>
      <button id="btnApplyReassign" class="small primary">Reassign</button>
      <button id="btnRetryTask" class="small">Retry Turn</button>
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

function switchTab(tab) {
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.getAttribute('data-tab') === tab));
  document.querySelectorAll('.tab-panel').forEach((p) => { p.style.display = p.id === `tab-${tab}` ? '' : 'none'; });
}

// Event Wiring
document.addEventListener('click', async (e) => {
  const closeId = e.target.getAttribute('data-close');
  if (closeId) return closeModal(closeId);

  const tabBtn = e.target.closest('[data-tab]');
  if (tabBtn) {
    switchTab(tabBtn.getAttribute('data-tab'));
    return;
  }

  const starterBtn = e.target.closest('[data-starter]');
  if (starterBtn) {
    const promptText = starterBtn.getAttribute('data-starter');
    if (promptText) {
      $('explainerInput').value = promptText;
      sendExplainerMessage();
    }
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
  $('fMode').value = 'group_chat';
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
  $('fMode').value = m.mode || 'group_chat';
  $('fPlanner').value = m.planner_agent || 'kimi';
  $('fRouting').value = m.routing_policy || 'auto_fallback';
  $('fSheetUrl').value = m.sheet_url || DEFAULT_SHEET;
  openModal('goalModal');
};

$('btnSaveGoal').onclick = async () => {
  const payload = {
    title: $('fTitle').value.trim(),
    objective: $('fObjective').value.trim(),
    context: $('fContext').value.trim(),
    mode: $('fMode').value,
    planner_agent: $('fPlanner').value,
    routing_policy: $('fRouting').value,
    sheet_url: $('fSheetUrl').value.trim(),
  };
  try {
    await api('/api/goal', { method: goalModalMode === 'create' ? 'POST' : 'PATCH', body: JSON.stringify(payload) });
    closeModal('goalModal');
    await refreshState();
    toast(goalModalMode === 'create' ? 'Goal launched!' : 'Goal updated');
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

$('btnUnlock').onclick = async () => {
  try {
    const r = await api('/api/goal/unlock', { method: 'POST' });
    await refreshState();
    toast(`Self-heal complete (${r.unlocked || 0} lock(s) cleared)`);
  } catch (e) { toast(e.message); }
};

$('btnStartGroup').onclick = async () => {
  if (!confirm('Launch an instant 4-round Live Group Chat across all online agents for this goal?')) return;
  try {
    await api('/api/goal/replan', { method: 'POST', body: JSON.stringify({ instant_group_chat: true }) });
    await refreshState();
    toast('Live Group Discussion launched!');
  } catch (e) { toast(e.message); }
};

$('btnReplan').onclick = async () => {
  if (!confirm('Reset the current subtask DAG and let the planner build a fresh prerequisite graph?')) return;
  try {
    await api('/api/goal/replan', { method: 'POST', body: JSON.stringify({ instant_group_chat: false }) });
    await refreshState();
    toast('Reset to planning phase');
  } catch (e) { toast(e.message); }
};

$('pacingSelect').onchange = async () => {
  try {
    await api('/api/fleet/pacing', { method: 'PATCH', body: JSON.stringify({ preset: $('pacingSelect').value }) });
    await refreshState();
    toast(`Fleet speed set to ${$('pacingSelect').value}`);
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

async function sendChatMessage() {
  const msg = $('msgInput').value.trim();
  if (!msg) return;
  const wake = Boolean($('msgWakeAgents') && $('msgWakeAgents').checked);
  try {
    const r = await api('/api/blackboard/message', {
      method: 'POST',
      body: JSON.stringify({ to_agent: $('msgTarget').value, message: msg, trigger_followup: wake }),
    });
    $('msgInput').value = '';
    await refreshState();
    toast(r.spawned ? `Sent! Woke ${r.spawned} agent(s) to reply live.` : 'Message posted to group chat');
  } catch (e) { toast(e.message); }
}

$('btnSendMsg').onclick = sendChatMessage;
$('msgInput').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChatMessage(); } });

// 1-on-1 Ask Venice Live Explainer Wiring
$('btnAskVenice').onclick = () => {
  switchTab('explainer');
  setTimeout(() => { if ($('explainerInput')) $('explainerInput').focus(); }, 60);
};

async function sendExplainerMessage() {
  const input = $('explainerInput');
  const msg = (input ? input.value : '').trim();
  if (!msg) return;
  try {
    await api('/api/explainer/chat', {
      method: 'POST',
      body: JSON.stringify({ agent: 'venice', message: msg }),
    });
    input.value = '';
    await refreshState(true);
    toast('Sent to @venice — reply incoming!');
  } catch (e) { toast(e.message); }
}

$('btnSendExplainer').onclick = sendExplainerMessage;
$('explainerInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendExplainerMessage();
  }
});

$('btnClearExplainer').onclick = async () => {
  if (!confirm('Clear your 1-on-1 Venice chat history? (Does not affect the team mission or deliverables.)')) return;
  try {
    await api('/api/explainer/chat', { method: 'DELETE' });
    await refreshState(true);
    toast('Venice chat cleared');
  } catch (e) { toast(e.message); }
};

$('btnCancelExplainer').onclick = async () => {
  try {
    await api('/api/explainer/chat?pending_only=1', { method: 'DELETE' });
    await refreshState(true);
    toast('Cancelled pending question');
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
let pollTickCount = 0;
setInterval(() => {
  if (document.hidden || !isLiveMode()) return;
  pollTickCount++;
  const hasPendingExplain = Boolean(currentState.mission && currentState.mission.explainer_chat && currentState.mission.explainer_chat.pending);
  if (hasPendingExplain || pollTickCount % 2 === 0) {
    refreshState(true);
  }
}, 4000);

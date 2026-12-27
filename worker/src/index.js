// AI Mission Control — Multi-Agent Cloudflare Worker Hub (v2.0.0 Live Group-Chat & Self-Healing Edition)
import { WORKER_VERSION, AGENT_REGISTRY, AGENT_IDS, PACING_PRESETS, createDefaultAgentsState, isAgentValid, isAgentOnline } from './agents.js';
import { validateDagTasks, computeProgress, releaseStaleLeases, pickNextTaskForAgent, injectPrerequisites } from './dag.js';
import { buildPlanningPrompt, buildFallbackGroupDag, buildExecutionPrompt, buildExplainerPrompt, extractJsonPayload, normalizePlanData, normalizeExecutionData, rescueMarkdownAsExecution } from './prompts.js';
import { pushToSheets, buildTaskSheetPayload, buildGoalSheetPayload, buildResyncSheetPayload, missionToCsv } from './sheets.js';

const KV_CURRENT = 'mission:current';
const KV_AGENTS = 'mission:agents';
const KV_HISTORY = 'mission:history';
const KV_RPC = 'mission:rpc_queue';
const HEARTBEAT_KV_THROTTLE_MS = 3.5 * 60 * 1000;
const PLAN_LEASE_TIMEOUT_MS = 10 * 60 * 1000;
const EXPLAINER_LEASE_TIMEOUT_MS = 5 * 60 * 1000;
const RPC_LEASE_TIMEOUT_MS = 360 * 1000;
const RPC_MAX_JOBS = 48;
const RPC_MAX_PROMPT_CHARS = 96000;
const FALLBACK_AI_MODELS = new Set([
  '@cf/google/gemma-4-26b-a4b-it',
  '@cf/nvidia/nemotron-3-120b-a12b',
  '@cf/openai/gpt-oss-120b',
  '@cf/qwen/qwen3-30b-a3b-fp8',
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
]);

function extractWorkersAiText(res) {
  if (!res) return '';
  if (typeof res === 'string') return res;
  if (typeof res.response === 'string') return res.response;
  if (Array.isArray(res.choices) && res.choices[0]) {
    const msg = res.choices[0].message || {};
    if (typeof msg.content === 'string') return msg.content;
    if (typeof res.choices[0].text === 'string') return res.choices[0].text;
  }
  if (Array.isArray(res.output)) {
    const parts = [];
    for (const item of res.output) {
      if (item && item.type === 'message' && Array.isArray(item.content)) {
        for (const c of item.content) {
          if (c && typeof c.text === 'string') parts.push(c.text);
        }
      }
    }
    if (parts.length) return parts.join('\n');
  }
  return JSON.stringify(res);
}

function isRpcJobTimedOut(job, nowMs = Date.now()) {
  if (!job) return false;
  if (job.status === 'pending') {
    return Boolean(job.expires_at && nowMs > Date.parse(job.expires_at));
  }
  if (job.status === 'leased') {
    const leaseMs = Math.max(RPC_LEASE_TIMEOUT_MS, Number(job.timeout_sec || 120) * 1000 + 60 * 1000);
    return Boolean(job.leased_at && (nowMs - Date.parse(job.leased_at)) > leaseMs);
  }
  return false;
}

async function loadRpcQueue(env) {
  const raw = await env.MISSION_KV.get(KV_RPC, 'json');
  return Array.isArray(raw) ? raw : [];
}

async function saveRpcQueue(env, jobs) {
  const now = Date.now();
  const pruned = (jobs || []).filter((j) => {
    const created = j && j.created_at ? Date.parse(j.created_at) : 0;
    return !created || (now - created) < 20 * 60 * 1000;
  }).slice(-RPC_MAX_JOBS);
  await env.MISSION_KV.put(KV_RPC, JSON.stringify(pruned));
  return pruned;
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Mission-Token',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS },
  });
}

function getToken(req) {
  const auth = req.headers.get('Authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return (req.headers.get('X-Mission-Token') || '').trim();
}

function checkAuth(req, env) {
  const expected = String(env.ADMIN_TOKEN || '').trim();
  if (!expected) return { ok: false, error: 'Worker ADMIN_TOKEN secret is not configured.' };
  const provided = getToken(req);
  if (!provided || provided !== expected) return { ok: false, error: 'Unauthorized: invalid token.' };
  return { ok: true };
}

function addLog(mission, level, text, agent = 'hub') {
  mission.logs = Array.isArray(mission.logs) ? mission.logs : [];
  mission.logs.unshift({ ts: new Date().toISOString(), level, agent, text });
  if (mission.logs.length > 100) mission.logs.length = 100;
}

function createEmptyMission(env) {
  return {
    id: null,
    title: '',
    objective: '',
    context: '',
    mode: 'group_chat', // group_chat | dag
    status: 'idle', // idle | planning | executing | paused | completed | error
    planner_agent: 'kimi',
    routing_policy: 'auto_fallback', // auto_fallback | strict
    pacing_preset: 'balanced',
    fresh_chat_every_turns: 4,
    sheet_url: env.DEFAULT_SHEET_URL || '',
    created_at: null,
    updated_at: new Date().toISOString(),
    plan_summary: '',
    plan_attempts: 0,
    plan_failed_agents: [],
    plan_in_progress_by: null,
    plan_started_at: null,
    tasks: [],
    progress: computeProgress([]),
    consensus_brief: { agreed: [], open_debates: [] },
    blackboard: { facts: [], messages: [] },
    explainer_chat: { agent: 'venice', messages: [], pending: null },
    last_validation_error: null,
    final_deliverable: null,
    turns_completed: 0,
    logs: [],
  };
}

async function loadState(env) {
  const [missionRaw, agentsRaw] = await Promise.all([
    env.MISSION_KV.get(KV_CURRENT, 'json'),
    env.MISSION_KV.get(KV_AGENTS, 'json'),
  ]);
  const mission = Object.assign(createEmptyMission(env), missionRaw || {});
  const defaults = createDefaultAgentsState();
  const agents = {};
  for (const id of AGENT_IDS) {
    agents[id] = Object.assign({}, defaults[id], (agentsRaw && agentsRaw[id]) || {});
  }
  if (!mission.blackboard) mission.blackboard = { facts: [], messages: [] };
  if (!mission.consensus_brief) mission.consensus_brief = { agreed: [], open_debates: [] };
  if (!mission.explainer_chat) mission.explainer_chat = { agent: 'venice', messages: [], pending: null };
  if (!Array.isArray(mission.explainer_chat.messages)) mission.explainer_chat.messages = [];
  if (!Array.isArray(mission.plan_failed_agents)) mission.plan_failed_agents = [];
  mission.progress = computeProgress(mission.tasks || []);
  return { mission, agents };
}

async function saveMission(env, mission) {
  mission.updated_at = new Date().toISOString();
  mission.progress = computeProgress(mission.tasks || []);
  await env.MISSION_KV.put(KV_CURRENT, JSON.stringify(mission));
}

async function saveAgents(env, agents) {
  await env.MISSION_KV.put(KV_AGENTS, JSON.stringify(agents));
}

function randomBetween(min, max) {
  const lo = Math.max(15, Number(min || 50));
  const hi = Math.max(lo, Number(max || 100));
  return Math.floor(lo + Math.random() * (hi - lo));
}

function rpcCooldownSeconds(agentId, agentState, overrideSec = null) {
  const ovr = Number(overrideSec);
  if (Number.isFinite(ovr) && ovr >= 8) {
    return Math.min(180, Math.max(8, Math.round(ovr)));
  }
  const minConfigured = Number(agentState && agentState.min_cooldown_sec);
  const maxConfigured = Number(agentState && agentState.max_cooldown_sec);
  if (agentId === 'gemini') {
    if (Number.isFinite(minConfigured) && minConfigured > 55) {
      return randomBetween(minConfigured, Math.max(minConfigured, Number.isFinite(maxConfigured) ? maxConfigured : minConfigured));
    }
    return randomBetween(55, 95);
  }
  if (agentId === 'grok' || agentId === 'venice') {
    if (Number.isFinite(minConfigured) && minConfigured > 70) {
      return randomBetween(minConfigured, Math.max(minConfigured, Number.isFinite(maxConfigured) ? maxConfigured : minConfigured));
    }
    return randomBetween(35, 70);
  }
  return randomBetween(
    Number.isFinite(minConfigured) && minConfigured > 0 ? minConfigured : 45,
    Number.isFinite(maxConfigured) && maxConfigured > 0 ? maxConfigured : 95,
  );
}

function pruneRecentTurns(timestamps = [], nowMs = Date.now()) {
  const hourAgo = nowMs - 60 * 60 * 1000;
  return timestamps.filter((ts) => {
    const t = Date.parse(ts);
    return Number.isFinite(t) && t >= hourAgo;
  });
}

function getEnabledAgentIds(agents) {
  return AGENT_IDS.filter((id) => agents[id] && agents[id].enabled);
}

function getOnlineEnabledAgentIds(agents, nowMs = Date.now()) {
  const online = AGENT_IDS.filter((id) => isAgentOnline(agents[id], nowMs));
  return online.length ? online : getEnabledAgentIds(agents);
}

function mergeUniqueStrings(targetArr, incomingArr, maxLen = 25) {
  const set = new Set((targetArr || []).map((s) => String(s).trim()).filter(Boolean));
  for (const item of (incomingArr || [])) {
    const clean = String(item || '').trim();
    if (clean) set.add(clean);
  }
  const out = [...set];
  return out.length > maxLen ? out.slice(-maxLen) : out;
}

function activateFallbackGroupDag(mission, agents, reason) {
  const pool = getOnlineEnabledAgentIds(agents);
  const built = buildFallbackGroupDag(mission, pool);
  const check = validateDagTasks(built.tasks, getEnabledAgentIds(agents));
  if (!check.ok) return false;
  mission.tasks = check.tasks;
  mission.plan_summary = built.plan_summary;
  mission.status = 'executing';
  mission.plan_in_progress_by = null;
  mission.plan_started_at = null;
  mission.last_validation_error = null;
  addLog(mission, 'info', `${reason} Launched ${check.tasks.length}-turn Live Group Discussion across ${pool.map((x) => '@' + x).join(', ')}.`, 'hub');
  return true;
}

function wrapStorage(env) {
  if (!env || !env.MISSION_DB) return env;
  const origKv = env.MISSION_KV;
  const d1kv = {
    async get(key, type) {
      const row = await env.MISSION_DB.prepare('SELECT v FROM kv_store WHERE k = ?').bind(key).first();
      if (row && typeof row.v === 'string') return type === 'json' ? JSON.parse(row.v) : row.v;
      if (origKv) {
        try { return await origKv.get(key, type); } catch (_) {}
      }
      return null;
    },
    async put(key, val) {
      const str = typeof val === 'string' ? val : JSON.stringify(val);
      await env.MISSION_DB.prepare('INSERT INTO kv_store (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').bind(key, str).run();
    },
  };
  return { ...env, MISSION_KV: d1kv };
}

export default {
  async fetch(request, rawEnv) {
    const env = wrapStorage(rawEnv);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (path === '/' || path === '/api/health') {
      return json({ ok: true, service: 'ai-mission-control', version: WORKER_VERSION, agents: AGENT_IDS, ts: new Date().toISOString() });
    }

    const auth = checkAuth(request, env);
    if (!auth.ok) return json({ ok: false, error: auth.error }, 401);

    try {
      // GET /api/state
      if (request.method === 'GET' && path === '/api/state') {
        const { mission, agents } = await loadState(env);
        const now = Date.now();
        const fleet = AGENT_IDS.map((id) => ({
          ...AGENT_REGISTRY[id],
          ...agents[id],
          is_online: isAgentOnline(agents[id], now),
          turns_last_hour: pruneRecentTurns(agents[id].turn_timestamps, now).length,
        }));
        const agentsMap = {};
        for (const item of fleet) {
          const rawStatus = String(item.status || '').toLowerCase();
          agentsMap[item.id] = {
            name: item.id,
            online: item.is_online && item.enabled !== false,
            status: item.is_online ? 'online' : (['dom_error', 'needs_login', 'rate_limited'].includes(rawStatus) ? rawStatus : 'offline'),
            hourly_count: item.turns_last_hour,
            hourly_limit: item.max_turns_per_hour || 0,
            enabled: item.enabled !== false,
          };
        }
        return json({
          ok: true,
          worker_version: WORKER_VERSION,
          pacing_presets: PACING_PRESETS,
          mission,
          fleet,
          agents: agentsMap,
          sheets_configured: Boolean(env.SHEETS_WEBHOOK_URL),
        });
      }

      // POST /api/ai/fallback — Automatic $0 Cloudflare Workers AI fallback when AIMC browser tab is down/timed out
      if (request.method === 'POST' && path === '/api/ai/fallback') {
        if (!env.AI) return json({ ok: false, error: 'Workers AI binding (AI) is not attached.' }, 503);
        const body = await request.json();
        const model = String(body.model || '@cf/google/gemma-4-26b-a4b-it').trim();
        if (!FALLBACK_AI_MODELS.has(model)) {
          return json({ ok: false, error: `Model not in allowlist: ${model}`, allowed: [...FALLBACK_AI_MODELS] }, 400);
        }
        const messages = Array.isArray(body.messages) && body.messages.length
          ? body.messages
          : [{ role: 'user', content: String(body.prompt || '').trim() }];
        if (!messages[0] || !String(messages[0].content || '').trim()) {
          return json({ ok: false, error: 'prompt or messages cannot be empty.' }, 400);
        }
        const maxTokens = Math.max(128, Math.min(4096, Number(body.max_tokens || 2048)));
        const temperature = Number.isFinite(Number(body.temperature)) ? Number(body.temperature) : 0.1;
        let rawRes;
        if (model === '@cf/openai/gpt-oss-120b') {
          const joined = messages.map((m) => `${String(m.role || 'user').toUpperCase()}:\n${String(m.content || '')}`).join('\n\n');
          rawRes = await env.AI.run(model, { input: joined, reasoning: { effort: 'medium' } });
        } else {
          rawRes = await env.AI.run(model, { messages, max_tokens: maxTokens, temperature });
        }
        const content = extractWorkersAiText(rawRes).trim();
        return json({ ok: true, provider: 'cloudflare_workers_ai', model, content, usage: rawRes && rawRes.usage ? rawRes.usage : null });
      }

      // POST /api/rpc/submit — Priority-lane prompt RPC (supports both stateless fresh_chat=true for CantoLog & sticky single-chat sessions for Fullscan!)
      if (request.method === 'POST' && path === '/api/rpc/submit') {
        const body = await request.json();
        const rawAgent = String(body.agent || 'gemini').toLowerCase().replace(/^@/, '');
        if (!AGENT_REGISTRY[rawAgent]) return json({ ok: false, error: `Unknown agent: ${rawAgent}` }, 400);
        const prompt = String(body.prompt || '').trim();
        if (!prompt) return json({ ok: false, error: 'prompt cannot be empty.' }, 400);
        const timeoutSec = Math.max(15, Math.min(480, Number(body.timeout_sec || 120)));
        const freshChat = body.fresh_chat === undefined ? true : Boolean(body.fresh_chat);
        const session = body.session ? String(body.session).trim().replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 48) : null;
        const sessionUrl = body.session_url ? String(body.session_url).trim().slice(0, 300) : null;
        const cooldownOverride = Number.isFinite(Number(body.cooldown_sec))
          ? Math.max(8, Math.min(180, Math.round(Number(body.cooldown_sec))))
          : null;
        const now = Date.now();
        const nowIso = new Date(now).toISOString();
        const jobId = `rpc-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
        const jobs = await loadRpcQueue(env);
        const job = {
          id: jobId,
          agent: rawAgent,
          prompt: prompt.slice(0, RPC_MAX_PROMPT_CHARS),
          timeout_sec: timeoutSec,
          fresh_chat: freshChat,
          session,
          session_url: sessionUrl,
          cooldown_sec: cooldownOverride,
          chat_url: null,
          status: 'pending',
          created_at: nowIso,
          expires_at: new Date(now + timeoutSec * 1000).toISOString(),
          leased_at: null,
          completed_at: null,
          attempts: 0,
          result: null,
          error: null,
        };
        jobs.push(job);
        await saveRpcQueue(env, jobs);
        return json({ ok: true, job_id: jobId, id: jobId, agent: rawAgent, session, fresh_chat: freshChat, status: 'pending' }, 202);
      }

      // GET /api/rpc/job/:id — Poll stateless or sticky-session RPC result
      const rpcMatch = path.match(/^\/api\/rpc\/job\/([^/]+)$/);
      if (request.method === 'GET' && rpcMatch) {
        const jobId = decodeURIComponent(rpcMatch[1]);
        const jobs = await loadRpcQueue(env);
        const job = jobs.find((j) => j.id === jobId);
        if (!job) return json({ ok: false, error: `RPC job ${jobId} not found.` }, 404);
        const now = Date.now();
        if (isRpcJobTimedOut(job, now)) {
          job.status = 'timeout';
          job.error = job.leased_at ? 'RPC lease timed out before agent reply.' : 'RPC job expired before agent reply.';
          await saveRpcQueue(env, jobs);
        }
        return json({
          ok: true,
          job_id: job.id,
          id: job.id,
          agent: job.agent,
          session: job.session || null,
          fresh_chat: job.fresh_chat !== false,
          chat_url: job.chat_url || null,
          status: job.status,
          content: job.result,
          result: job.result,
          error: job.error,
          created_at: job.created_at,
          leased_at: job.leased_at || null,
          completed_at: job.completed_at,
        });
      }

      // GET /api/history
      if (request.method === 'GET' && path === '/api/history') {
        const history = (await env.MISSION_KV.get(KV_HISTORY, 'json')) || [];
        return json({ ok: true, history });
      }

      // GET /api/export
      if (request.method === 'GET' && path === '/api/export') {
        const { mission } = await loadState(env);
        const fmt = (url.searchParams.get('format') || 'json').toLowerCase();
        if (fmt === 'csv') {
          return new Response(missionToCsv(mission), {
            headers: {
              'Content-Type': 'text/csv; charset=utf-8',
              'Content-Disposition': `attachment; filename="${mission.id || 'mission'}.csv"`,
              ...CORS,
            },
          });
        }
        return json({ ok: true, mission });
      }

      // POST /api/goal — create/replace active goal (supports instant Live Group Chat mode OR Architect DAG mode!)
      if (request.method === 'POST' && path === '/api/goal') {
        const body = await request.json();
        const title = String(body.title || '').trim();
        const objective = String(body.objective || '').trim();
        if (!title || !objective) return json({ ok: false, error: 'Both title and objective are required.' }, 400);

        const { mission: prev, agents } = await loadState(env);
        if (prev && prev.id) {
          const history = (await env.MISSION_KV.get(KV_HISTORY, 'json')) || [];
          history.unshift({
            id: prev.id,
            title: prev.title,
            status: prev.status,
            progress: prev.progress,
            created_at: prev.created_at,
            updated_at: prev.updated_at,
            final_deliverable: prev.final_deliverable,
          });
          if (history.length > 25) history.length = 25;
          await env.MISSION_KV.put(KV_HISTORY, JSON.stringify(history));
        }

        const nowIso = new Date().toISOString();
        const goalId = `goal-${nowIso.slice(0, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 7)}`;
        const mode = body.mode === 'dag' ? 'dag' : 'group_chat';
        const onlinePool = getOnlineEnabledAgentIds(agents);
        const planner = isAgentValid(body.planner_agent) ? body.planner_agent : (onlinePool[0] || 'kimi');
        const mission = createEmptyMission(env);
        Object.assign(mission, {
          id: goalId,
          title,
          objective,
          context: String(body.context || '').trim(),
          mode,
          status: 'planning',
          planner_agent: planner,
          routing_policy: body.routing_policy === 'strict' ? 'strict' : 'auto_fallback',
          fresh_chat_every_turns: Math.max(1, Number(body.fresh_chat_every_turns || 4)),
          sheet_url: String(body.sheet_url || prev.sheet_url || env.DEFAULT_SHEET_URL || '').trim(),
          created_at: nowIso,
        });

        if (mode === 'group_chat') {
          activateFallbackGroupDag(mission, agents, `Goal "${title}" launched in Live Group Chat mode!`);
        } else {
          addLog(mission, 'info', `Goal created: "${title}". Waiting for @${planner} to build prerequisite DAG.`);
        }

        await saveMission(env, mission);
        const sheetSync = await pushToSheets(env, buildGoalSheetPayload(mission, 'goal_updated'));
        return json({ ok: true, mission, sheet_sync: sheetSync });
      }

      // PATCH /api/goal — edit goal / pause / resume / routing
      if (request.method === 'PATCH' && path === '/api/goal') {
        const body = await request.json();
        const { mission } = await loadState(env);
        if (!mission.id) return json({ ok: false, error: 'No active goal.' }, 400);

        if (body.title != null) mission.title = String(body.title).trim();
        if (body.objective != null) mission.objective = String(body.objective).trim();
        if (body.context != null) mission.context = String(body.context).trim();
        if (body.sheet_url != null) mission.sheet_url = String(body.sheet_url).trim();
        if (body.mode === 'group_chat' || body.mode === 'dag') mission.mode = body.mode;
        if (body.planner_agent && isAgentValid(body.planner_agent)) mission.planner_agent = body.planner_agent;
        if (body.routing_policy === 'strict' || body.routing_policy === 'auto_fallback') {
          mission.routing_policy = body.routing_policy;
        }
        if (body.status && ['planning', 'executing', 'paused', 'completed'].includes(body.status)) {
          mission.status = body.status;
          addLog(mission, 'info', `Status changed to "${body.status}" via dashboard.`);
        }
        await saveMission(env, mission);
        return json({ ok: true, mission });
      }

      // POST /api/goal/replan — reset to planning OR instant Live Group Chat kickoff!
      if (request.method === 'POST' && path === '/api/goal/replan') {
        const body = await request.json().catch(() => ({}));
        const { mission, agents } = await loadState(env);
        if (!mission.id) return json({ ok: false, error: 'No active goal.' }, 400);
        mission.tasks = [];
        mission.plan_summary = '';
        mission.plan_attempts = 0;
        mission.plan_failed_agents = [];
        mission.plan_in_progress_by = null;
        mission.plan_started_at = null;
        mission.last_validation_error = null;
        mission.final_deliverable = null;

        if (body.instant_group_chat || mission.mode === 'group_chat') {
          mission.mode = 'group_chat';
          activateFallbackGroupDag(mission, agents, 'Reset into instant Live Group Discussion!');
        } else {
          mission.status = 'planning';
          addLog(mission, 'warn', 'Goal reset to planning phase for fresh DAG decomposition.');
        }
        await saveMission(env, mission);
        return json({ ok: true, mission });
      }

      // POST /api/goal/unlock — 1-click self-repair to clear stuck leases, failed retries & stalled planning
      if (request.method === 'POST' && path === '/api/goal/unlock') {
        const { mission, agents } = await loadState(env);
        if (!mission.id) return json({ ok: false, error: 'No active goal.' }, 400);
        let unlocked = 0;
        if (mission.plan_in_progress_by) {
          mission.plan_in_progress_by = null;
          mission.plan_started_at = null;
          unlocked++;
        }
        mission.plan_failed_agents = [];
        for (const t of (mission.tasks || [])) {
          if (t.status === 'in_progress' || t.status === 'failed') {
            t.status = 'pending';
            t.started_at = null;
            t.active_agent = null;
            t.last_failed_by = null;
            t.attempts = 0;
            t.last_error = null;
            unlocked++;
          }
        }
        if (mission.explainer_chat && mission.explainer_chat.pending && mission.explainer_chat.pending.status === 'leased') {
          mission.explainer_chat.pending.status = 'pending';
          mission.explainer_chat.pending.leased_at = null;
          unlocked++;
        }
        if (mission.status === 'planning' && !(mission.tasks || []).length) {
          activateFallbackGroupDag(mission, agents, 'Unstick triggered instant Group Discussion!');
        } else if (mission.status === 'error' || (mission.status === 'paused' && (mission.tasks || []).length)) {
          mission.status = 'executing';
        }
        addLog(mission, 'info', `1-Click Self-Repair cleared ${unlocked} stuck/failed item(s).`, 'hub');
        await saveMission(env, mission);
        return json({ ok: true, unlocked, mission });
      }

      // PATCH /api/fleet/pacing — switch entire fleet between fast/balanced/gentle presets
      if (request.method === 'PATCH' && path === '/api/fleet/pacing') {
        const body = await request.json();
        const presetKey = String(body.preset || 'balanced').toLowerCase();
        const preset = PACING_PRESETS[presetKey];
        if (!preset) return json({ ok: false, error: 'Unknown preset. Use fast, balanced, or gentle.' }, 400);
        const { mission, agents } = await loadState(env);
        for (const id of AGENT_IDS) {
          agents[id].min_cooldown_sec = preset.min;
          agents[id].max_cooldown_sec = preset.max;
          agents[id].max_turns_per_hour = preset.maxPerHour;
        }
        mission.pacing_preset = presetKey;
        addLog(mission, 'info', `Fleet pacing updated to "${preset.label}".`, 'hub');
        await Promise.all([saveAgents(env, agents), saveMission(env, mission)]);
        return json({ ok: true, preset: presetKey, agents });
      }

      // PATCH /api/agents/:id — toggle enabled or tweak pacing
      if (request.method === 'PATCH' && path.startsWith('/api/agents/')) {
        const agentId = path.split('/').pop();
        if (!AGENT_REGISTRY[agentId]) return json({ ok: false, error: 'Unknown agent.' }, 404);
        const body = await request.json();
        const { agents } = await loadState(env);
        const a = agents[agentId];
        if (typeof body.enabled === 'boolean') a.enabled = body.enabled;
        if (Number.isFinite(Number(body.min_cooldown_sec))) a.min_cooldown_sec = Math.max(8, Number(body.min_cooldown_sec));
        if (Number.isFinite(Number(body.max_cooldown_sec))) a.max_cooldown_sec = Math.max(a.min_cooldown_sec, Number(body.max_cooldown_sec));
        if (Number.isFinite(Number(body.max_turns_per_hour))) a.max_turns_per_hour = Math.max(1, Math.min(120, Number(body.max_turns_per_hour)));
        await saveAgents(env, agents);
        return json({ ok: true, agent: a });
      }

      // POST /api/tasks — manually add or update a task in the DAG
      if (request.method === 'POST' && path === '/api/tasks') {
        const body = await request.json();
        const { mission, agents } = await loadState(env);
        if (!mission.id) return json({ ok: false, error: 'No active goal.' }, 400);
        const list = [...(mission.tasks || [])];
        const idx = list.findIndex((t) => t.id === body.id);
        const entry = {
          id: String(body.id || `T${list.length + 1}`).trim(),
          title: String(body.title || '').trim(),
          description: String(body.description || '').trim(),
          depends_on: Array.isArray(body.depends_on) ? body.depends_on : [],
          assigned_agent: body.assigned_agent || 'any',
          deliverable_type: body.deliverable_type || 'research',
          acceptance_criteria: body.acceptance_criteria || 'Clear structured deliverable with ELI5 summary',
          weight: Number(body.weight || 2),
          status: idx >= 0 ? (body.status || list[idx].status) : 'pending',
          attempts: idx >= 0 ? list[idx].attempts : 0,
          output: idx >= 0 ? list[idx].output : null,
          completed_by: idx >= 0 ? list[idx].completed_by : null,
          completed_at: idx >= 0 ? list[idx].completed_at : null,
        };
        if (idx >= 0) list[idx] = entry; else list.push(entry);
        const check = validateDagTasks(list, getEnabledAgentIds(agents));
        if (!check.ok) return json({ ok: false, error: check.error }, 400);
        mission.tasks = check.tasks;
        if (mission.status === 'planning' || (mission.status === 'completed' && mission.tasks.some((t) => t.status !== 'done'))) {
          mission.status = 'executing';
        }
        addLog(mission, 'info', `${idx >= 0 ? 'Updated' : 'Added'} task ${entry.id} (@${entry.assigned_agent}).`);
        await saveMission(env, mission);
        return json({ ok: true, mission });
      }

      // POST /api/tasks/:id/retry
      if (request.method === 'POST' && /^\/api\/tasks\/[^/]+\/retry$/.test(path)) {
        const taskId = decodeURIComponent(path.split('/')[3]);
        const { mission } = await loadState(env);
        const task = (mission.tasks || []).find((t) => t.id === taskId);
        if (!task) return json({ ok: false, error: 'Task not found.' }, 404);
        task.status = 'pending';
        task.started_at = null;
        task.active_agent = null;
        task.last_failed_by = null;
        task.attempts = 0;
        task.last_error = null;
        if (mission.status === 'completed' || mission.status === 'error') mission.status = 'executing';
        addLog(mission, 'info', `Task ${taskId} queued for retry.`);
        await saveMission(env, mission);
        return json({ ok: true, mission });
      }

      // POST /api/blackboard/message — user posts live WhatsApp message (+ optional immediate team reply!)
      if (request.method === 'POST' && path === '/api/blackboard/message') {
        const body = await request.json();
        const { mission, agents } = await loadState(env);
        if (!mission.id) return json({ ok: false, error: 'No active goal.' }, 400);
        const rawTarget = String(body.to_agent || 'all').toLowerCase().replace(/^@/, '');
        const msg = {
          timestamp: new Date().toISOString(),
          from_agent: 'human',
          to_agent: AGENT_REGISTRY[rawTarget] ? rawTarget : 'all',
          type: 'directive',
          task_id: body.task_id || 'LIVE',
          message: String(body.message || '').trim(),
          eli5_takeaway: '',
        };
        if (!msg.message) return json({ ok: false, error: 'Message cannot be empty.' }, 400);
        mission.blackboard.messages.push(msg);
        if (mission.blackboard.messages.length > 120) mission.blackboard.messages.shift();

        let spawned = 0;
        if (body.trigger_followup) {
          const targets = msg.to_agent === 'all' ? getOnlineEnabledAgentIds(agents) : [msg.to_agent];
          const existingIds = new Set((mission.tasks || []).map((t) => t.id));
          const list = [...(mission.tasks || [])];
          targets.forEach((ag, idx) => {
            let tid = `CHAT_${Date.now().toString(36).slice(-4).toUpperCase()}_${idx + 1}`;
            while (existingIds.has(tid)) tid += 'X';
            existingIds.add(tid);
            list.push({
              id: tid,
              title: `Live reply to owner (@${ag})`,
              description: `Respond directly to the owner's latest message in the Live Group Chat: "${msg.message}". Refine the group's ideas accordingly and explain your update like I'm 5!`,
              depends_on: [],
              assigned_agent: ag,
              deliverable_type: 'chat_reply',
              acceptance_criteria: 'Direct conversational response + ELI5 takeaway posted to Group Chat.',
              weight: 1,
              status: 'pending',
            });
            spawned++;
          });
          const check = validateDagTasks(list, getEnabledAgentIds(agents));
          if (check.ok) {
            mission.tasks = check.tasks;
            mission.status = 'executing';
          }
        }

        addLog(mission, 'info', `Owner posted to @${msg.to_agent}${spawned ? ` (woke ${spawned} agent(s) to reply!)` : ''}.`, 'human');
        await saveMission(env, mission);
        await pushToSheets(env, { event: 'message_posted', goal_id: mission.id, messages: [msg] });
        return json({ ok: true, spawned, mission });
      }

      // POST /api/explainer/chat — Owner sends a direct 1-on-1 chat message to Venice (works 24/7 even on completed/paused missions!)
      if (request.method === 'POST' && path === '/api/explainer/chat') {
        const body = await request.json();
        const text = String(body.message || '').trim();
        if (!text) return json({ ok: false, error: 'Message cannot be empty.' }, 400);

        const rawAgent = String(body.agent || 'venice').toLowerCase().replace(/^@/, '');
        const targetAgent = AGENT_REGISTRY[rawAgent] ? rawAgent : 'venice';
        const { mission } = await loadState(env);
        const now = Date.now();
        const nowIso = new Date(now).toISOString();

        const ec = mission.explainer_chat;
        if (ec.pending && !body.force) {
          const pendingAge = ec.pending.created_at ? (now - Date.parse(ec.pending.created_at)) : 0;
          if (pendingAge < 3 * 60 * 1000) {
            return json({
              ok: false,
              error: `@${ec.pending.agent || targetAgent} is still answering your previous question. Wait a moment or click Cancel.`,
              explainer_chat: ec,
            }, 409);
          }
        }

        const reqId = `ex-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        ec.agent = targetAgent;
        ec.messages.push({
          id: `u-${reqId}`,
          role: 'user',
          agent: targetAgent,
          ts: nowIso,
          text: text.slice(0, 4000),
        });
        if (ec.messages.length > 60) ec.messages = ec.messages.slice(-60);
        ec.pending = {
          id: reqId,
          agent: targetAgent,
          question: text.slice(0, 4000),
          created_at: nowIso,
          status: 'pending',
          leased_at: null,
          attempts: 0,
          last_error: null,
        };

        addLog(mission, 'info', `Owner asked @${targetAgent} in Live Explainer.`, 'human');
        await saveMission(env, mission);
        return json({ ok: true, explainer_chat: ec });
      }

      // DELETE /api/explainer/chat — Clear 1-on-1 Explainer chat history (or cancel pending only with ?pending_only=1)
      if (request.method === 'DELETE' && path === '/api/explainer/chat') {
        const { mission } = await loadState(env);
        const pendingOnly = url.searchParams.get('pending_only') === '1';
        if (pendingOnly) {
          mission.explainer_chat.pending = null;
          addLog(mission, 'info', 'Cancelled pending Live Explainer question.', 'human');
        } else {
          mission.explainer_chat.messages = [];
          mission.explainer_chat.pending = null;
          addLog(mission, 'info', 'Cleared Live Explainer 1-on-1 chat history.', 'human');
        }
        await saveMission(env, mission);
        return json({ ok: true, explainer_chat: mission.explainer_chat });
      }

      // POST /api/sheets/resync
      if (request.method === 'POST' && path === '/api/sheets/resync') {
        const { mission } = await loadState(env);
        if (!mission.id) return json({ ok: false, error: 'No active goal.' }, 400);
        const res = await pushToSheets(env, buildResyncSheetPayload(mission));
        return json({ ok: res.status === 'ok', sheet_sync: res });
      }

      // POST /api/runner/heartbeat — KV-write throttled + version/DOM telemetry + instant unhealthy lock release
      if (request.method === 'POST' && path === '/api/runner/heartbeat') {
        const body = await request.json();
        const agentId = String(body.agent || '').toLowerCase();
        if (!AGENT_REGISTRY[agentId]) return json({ ok: false, error: 'Unknown agent.' }, 400);

        const { mission, agents } = await loadState(env);
        const a = agents[agentId];
        const nextStatus = String(body.status || 'online');
        const nextMsg = String(body.message || '').slice(0, 200);
        const nextVer = body.runner_version ? String(body.runner_version).slice(0, 24) : a.runner_version;
        const now = Date.now();
        const lastKv = a.last_kv_heartbeat_at ? Date.parse(a.last_kv_heartbeat_at) : 0;
        // Refresh confirmed when an input becomes usable again. Keep normal idle write pacing.
        const inputRecovered = nextStatus === 'online' && body.dom_ok === true && a.dom_ok === false;
        const statusChanged = a.status !== nextStatus
          || inputRecovered
          || a.runner_version !== nextVer
          || (nextStatus !== 'online' && a.status_message !== nextMsg);
        const isUnhealthy = ['dom_error', 'needs_login', 'rate_limited', 'offline'].includes(nextStatus);

        let releasedLock = false;
        if (isUnhealthy && mission && mission.id) {
          if (mission.status === 'planning' && mission.plan_in_progress_by === agentId) {
            mission.plan_in_progress_by = null;
            mission.plan_started_at = null;
            addLog(mission, 'warn', `Auto-released __PLAN__ lock from @${agentId} (${nextStatus}) for instant fallback.`, agentId);
            releasedLock = true;
          }
          for (const t of (mission.tasks || [])) {
            if (t.status === 'in_progress' && (t.active_agent === agentId || t.assigned_agent === agentId)) {
              t.status = 'pending';
              t.started_at = null;
              t.active_agent = null;
              t.last_failed_by = agentId;
              t.last_error = `Auto-released on @${agentId} ${nextStatus}: ${nextMsg}`;
              addLog(mission, 'warn', `Auto-released [${t.id}] from @${agentId} (${nextStatus}) for instant fallback.`, agentId);
              releasedLock = true;
            }
          }
          if (mission.explainer_chat && mission.explainer_chat.pending
            && mission.explainer_chat.pending.status === 'leased'
            && (mission.explainer_chat.pending.agent || 'venice') === agentId) {
            mission.explainer_chat.pending.status = 'pending';
            mission.explainer_chat.pending.leased_at = null;
            mission.explainer_chat.pending.last_error = `Auto-released on @${agentId} ${nextStatus}: ${nextMsg}`;
            releasedLock = true;
          }
          if (releasedLock) await saveMission(env, mission);
        }

        if (statusChanged || isUnhealthy || !lastKv || (now - lastKv) >= HEARTBEAT_KV_THROTTLE_MS) {
          a.status = nextStatus;
          a.status_message = nextMsg || (nextStatus === 'online' ? 'Ready' : nextStatus);
          a.runner_version = nextVer;
          if (body.page_url) a.page_url = String(body.page_url).slice(0, 200);
          if (typeof body.dom_ok === 'boolean') a.dom_ok = body.dom_ok;
          a.last_error = isUnhealthy ? nextMsg : null;
          a.last_seen_at = new Date(now).toISOString();
          a.last_kv_heartbeat_at = a.last_seen_at;
          await saveAgents(env, agents);
          return json({ ok: true, worker_version: WORKER_VERSION, persisted: true, released_lock: releasedLock, agent: a });
        }
        return json({ ok: true, worker_version: WORKER_VERSION, persisted: false, throttled: true });
      }

      // POST /api/runner/release — called IMMEDIATELY on client-side timeout/error so peers pick up in seconds!
      if (request.method === 'POST' && path === '/api/runner/release') {
        const body = await request.json();
        const agentId = String(body.agent || '').toLowerCase();
        if (!AGENT_REGISTRY[agentId]) return json({ ok: false, error: 'Unknown agent.' }, 400);

        const { mission, agents } = await loadState(env);
        const errMsg = String(body.error || 'Client turn error').slice(0, 220);
        const a = agents[agentId];
        a.status = body.status || 'online';
        a.status_message = `Recovered: ${errMsg.slice(0, 80)}`;
        a.last_error = errMsg;
        a.last_seen_at = new Date().toISOString();
        a.last_kv_heartbeat_at = a.last_seen_at;

        let released = false;
        if (body.turn_type === 'rpc' || String(body.task_id || '').startsWith('__RPC_')) {
          const rpcId = String(body.task_id || '').replace(/^__RPC_/, '');
          const jobs = await loadRpcQueue(env);
          const rpcJob = jobs.find((j) => j.id === rpcId);
          if (rpcJob && rpcJob.status === 'leased') {
            rpcJob.status = (rpcJob.attempts || 0) >= 2 ? 'failed' : 'pending';
            rpcJob.leased_at = null;
            rpcJob.error = errMsg;
            await saveRpcQueue(env, jobs);
            released = true;
          }
        } else if (body.turn_type === 'explainer' || String(body.task_id || '').startsWith('__EXPLAIN_')) {
          if (mission.explainer_chat && mission.explainer_chat.pending) {
            mission.explainer_chat.pending.status = 'pending';
            mission.explainer_chat.pending.leased_at = null;
            mission.explainer_chat.pending.last_error = errMsg;
            addLog(mission, 'warn', `@${agentId} released Live Explainer turn (${errMsg}). Ready to retry.`, agentId);
            released = true;
          }
        } else if (body.turn_type === 'plan' || body.task_id === '__PLAN__') {
          if (mission.plan_in_progress_by === agentId) {
            mission.plan_in_progress_by = null;
            mission.plan_started_at = null;
            if (!mission.plan_failed_agents.includes(agentId)) mission.plan_failed_agents.push(agentId);
            addLog(mission, 'warn', `@${agentId} released __PLAN__ lock (${errMsg}). Rotating planner!`, agentId);
            released = true;
          }
        } else if (body.task_id) {
          const task = (mission.tasks || []).find((t) => t.id === body.task_id);
          if (task && task.status === 'in_progress') {
            task.status = 'pending';
            task.started_at = null;
            task.active_agent = null;
            task.last_failed_by = agentId;
            task.last_error = `@${agentId}: ${errMsg}`;
            addLog(mission, 'warn', `@${agentId} released [${task.id}] immediately (${errMsg}). Peer fallback ready.`, agentId);
            released = true;
          }
        }

        await Promise.all([saveMission(env, mission), saveAgents(env, agents)]);
        return json({ ok: true, released });
      }

      // GET /api/runner/next?agent=<id>
      if (request.method === 'GET' && path === '/api/runner/next') {
        const agentId = String(url.searchParams.get('agent') || '').toLowerCase();
        if (!AGENT_REGISTRY[agentId]) return json({ ok: false, error: 'Missing or invalid ?agent= parameter.' }, 400);

        const { mission, agents } = await loadState(env);
        const a = agents[agentId];
        const now = Date.now();
        const cooldown = randomBetween(a.min_cooldown_sec, a.max_cooldown_sec);

        if (!a.enabled) return json({ ok: true, action: 'wait', wait_seconds: 90, reason: 'agent_disabled' });

        const recentTurns = pruneRecentTurns(a.turn_timestamps, now);
        const atHourlyCap = recentTurns.length >= a.max_turns_per_hour;

        // Priority Lane 0: Stateless External RPC Queue (e.g., CantoLog — runs 24/7 isolated from mission/explainer!)
        const rpcJobs = await loadRpcQueue(env);
        let rpcDirty = false;
        let nextRpc = null;
        for (const j of rpcJobs) {
          if (isRpcJobTimedOut(j, now)) {
            j.status = 'timeout';
            j.error = j.leased_at ? 'RPC lease timed out before agent reply.' : 'RPC job expired before lease.';
            rpcDirty = true;
            continue;
          }
          if (j.agent !== agentId) continue;
          const leaseExpired = !j.leased_at || (now - Date.parse(j.leased_at)) > RPC_LEASE_TIMEOUT_MS;
          if (!nextRpc && (j.status === 'pending' || (j.status === 'leased' && leaseExpired))) {
            nextRpc = j;
          }
        }
        if (nextRpc) {
          if (atHourlyCap) {
            if (rpcDirty) await saveRpcQueue(env, rpcJobs);
            return json({ ok: true, action: 'wait', wait_seconds: 240, reason: 'hourly_rate_cap' });
          }
          nextRpc.status = 'leased';
          nextRpc.leased_at = new Date(now).toISOString();
          nextRpc.attempts = (nextRpc.attempts || 0) + 1;
          await saveRpcQueue(env, rpcJobs);
          const knownSessionUrl = nextRpc.session_url
            || (nextRpc.session && a.sessions && a.sessions[nextRpc.session] ? a.sessions[nextRpc.session].url : null);
          return json({
            ok: true,
            action: 'prompt',
            turn_type: 'rpc',
            goal_id: 'rpc',
            task_id: `__RPC_${nextRpc.id}`,
            fresh_chat: nextRpc.fresh_chat !== false,
            session: nextRpc.session || null,
            session_url: knownSessionUrl || null,
            timeout_sec: Number(nextRpc.timeout_sec || 180),
            cooldown_seconds: rpcCooldownSeconds(agentId, a, nextRpc.cooldown_sec),
            prompt: nextRpc.prompt,
          });
        }
        if (rpcDirty) await saveRpcQueue(env, rpcJobs);

        // Priority Lane: 1-on-1 Live Explainer Chat (runs 24/7 even when mission is completed/paused/idle!)
        const pendingExplain = mission.explainer_chat && mission.explainer_chat.pending;
        if (pendingExplain && (pendingExplain.agent || 'venice') === agentId) {
          const leaseExpired = !pendingExplain.leased_at || (now - Date.parse(pendingExplain.leased_at)) > EXPLAINER_LEASE_TIMEOUT_MS;
          if (pendingExplain.status === 'pending' || leaseExpired) {
            pendingExplain.status = 'leased';
            pendingExplain.leased_at = new Date(now).toISOString();
            pendingExplain.attempts = (pendingExplain.attempts || 0) + 1;
            addLog(mission, 'info', `Leased Live Explainer question to @${agentId}.`, agentId);
            await saveMission(env, mission);
            return json({
              ok: true,
              action: 'prompt',
              turn_type: 'explainer',
              goal_id: mission.id || 'workspace',
              task_id: `__EXPLAIN_${pendingExplain.id}`,
              fresh_chat: false,
              cooldown_seconds: 12,
              prompt: buildExplainerPrompt(mission, pendingExplain.question, agentId),
            });
          }
        }

        const idleWait = (agentId === 'gemini' || agentId === 'grok' || agentId === 'venice') ? 12 : 45;
        if (!mission.id || mission.status === 'idle' || mission.status === 'paused' || mission.status === 'completed') {
          return json({ ok: true, action: 'wait', wait_seconds: idleWait, reason: `mission_${mission.status}` });
        }

        if (atHourlyCap) {
          return json({ ok: true, action: 'wait', wait_seconds: 240, reason: 'hourly_rate_cap' });
        }

        // Phase 1: Planning DAG (with automatic planner rotation + fail-safe Live Group Chat fallback!)
        if (mission.status === 'planning') {
          // If planning already failed 3+ times across agents, NEVER stay stuck at 0/0 — auto-launch Group Discussion!
          if ((mission.plan_attempts || 0) >= 3 && (mission.plan_failed_agents || []).length >= 1) {
            activateFallbackGroupDag(mission, agents, 'Planner failed repeatedly — auto-activated Live Group Discussion!');
            await saveMission(env, mission);
          } else {
            const plannerOnline = isAgentOnline(agents[mission.planner_agent], now);
            const plannerFailed = (mission.plan_failed_agents || []).includes(mission.planner_agent);
            const iFailed = (mission.plan_failed_agents || []).includes(agentId);
            const canPlan = (mission.planner_agent === agentId && !iFailed)
              || (mission.planner_agent === 'any')
              || (mission.routing_policy === 'auto_fallback' && (!plannerOnline || plannerFailed) && !iFailed);

            if (!canPlan) {
              return json({ ok: true, action: 'wait', wait_seconds: 30, reason: `waiting_for_planner_${mission.planner_agent}` });
            }

            const planLeaseExpired = !mission.plan_started_at || (now - Date.parse(mission.plan_started_at)) > PLAN_LEASE_TIMEOUT_MS;
            if (mission.plan_in_progress_by && mission.plan_in_progress_by !== agentId && !planLeaseExpired) {
              return json({ ok: true, action: 'wait', wait_seconds: 30, reason: `plan_in_progress_by_${mission.plan_in_progress_by}` });
            }

            mission.plan_in_progress_by = agentId;
            mission.plan_started_at = new Date(now).toISOString();
            mission.plan_attempts = (mission.plan_attempts || 0) + 1;
            addLog(mission, 'info', `Assigned DAG planning turn #${mission.plan_attempts} to @${agentId}.`, agentId);
            await saveMission(env, mission);

            return json({
              ok: true,
              action: 'prompt',
              turn_type: 'plan',
              goal_id: mission.id,
              task_id: '__PLAN__',
              fresh_chat: true,
              cooldown_seconds: cooldown,
              prompt: buildPlanningPrompt(mission, getOnlineEnabledAgentIds(agents, now)),
            });
          }
        }

        // Phase 2: Executing DAG / Group Chat turns
        if (mission.status === 'executing') {
          const released = releaseStaleLeases(mission.tasks, now);
          const nextTask = pickNextTaskForAgent(mission.tasks, agentId, agents, mission.routing_policy, now);
          if (!nextTask) {
            if (released > 0) await saveMission(env, mission);
            const allDone = mission.tasks.length > 0 && mission.tasks.every((t) => t.status === 'done');
            if (allDone) {
              mission.status = 'completed';
              await saveMission(env, mission);
            }
            return json({ ok: true, action: 'wait', wait_seconds: agentId === 'venice' ? 15 : 35, reason: 'no_ready_tasks_for_agent' });
          }

          nextTask.status = 'in_progress';
          nextTask.started_at = new Date(now).toISOString();
          nextTask.attempts = (nextTask.attempts || 0) + 1;
          nextTask.active_agent = agentId;
          addLog(mission, 'info', `Leased [${nextTask.id}] "${nextTask.title}" to @${agentId}.`, agentId);
          await saveMission(env, mission);

          return json({
            ok: true,
            action: 'prompt',
            turn_type: 'execute',
            goal_id: mission.id,
            task_id: nextTask.id,
            fresh_chat: (a.turns_completed || 0) % (mission.fresh_chat_every_turns || 4) === 0,
            cooldown_seconds: cooldown,
            prompt: buildExecutionPrompt(mission, nextTask, agentId),
          });
        }

        return json({ ok: true, action: 'wait', wait_seconds: 60, reason: 'idle' });
      }

      // POST /api/runner/submit
      if (request.method === 'POST' && path === '/api/runner/submit') {
        const body = await request.json();
        const agentId = String(body.agent || '').toLowerCase();
        if (!AGENT_REGISTRY[agentId]) return json({ ok: false, error: 'Unknown agent.' }, 400);

        const { mission, agents } = await loadState(env);
        const nowIso = new Date().toISOString();
        const a = agents[agentId];
        a.last_seen_at = nowIso;
        a.last_kv_heartbeat_at = nowIso;
        a.status = 'online';
        a.status_message = 'Completed turn';
        a.last_error = null;
        a.turns_completed = (a.turns_completed || 0) + 1;
        a.turn_timestamps = [...pruneRecentTurns(a.turn_timestamps), nowIso];

        const turnType = body.turn_type || (body.task_id === '__PLAN__' ? 'plan' : (String(body.task_id || '').startsWith('__RPC_') ? 'rpc' : (String(body.task_id || '').startsWith('__EXPLAIN_') ? 'explainer' : 'execute')));

        // Handle External RPC Submission (stateless OR sticky single-chat session)
        if (turnType === 'rpc') {
          const rpcId = String(body.task_id || '').replace(/^__RPC_/, '');
          const replyText = String(body.raw_response || '').trim();
          const parsedRpc = extractJsonPayload(replyText, body.code_blocks);
          const finalContent = parsedRpc.ok ? JSON.stringify(parsedRpc.data) : replyText;
          const jobs = await loadRpcQueue(env);
          const rpcJob = jobs.find((j) => j.id === rpcId);
          const rpcCooldown = rpcCooldownSeconds(agentId, a, rpcJob ? rpcJob.cooldown_sec : null);
          const chatUrl = body.chat_url ? String(body.chat_url).trim().slice(0, 300) : null;
          if (!rpcJob) {
            await saveAgents(env, agents);
            return json({ ok: true, turn_type: 'rpc', warning: 'RPC job already expired', cooldown_seconds: rpcCooldown });
          }
          if (!finalContent || finalContent.length < 2) {
            rpcJob.status = (rpcJob.attempts || 0) >= 2 ? 'failed' : 'pending';
            rpcJob.leased_at = null;
            rpcJob.error = 'Empty RPC reply';
            await Promise.all([saveRpcQueue(env, jobs), saveAgents(env, agents)]);
            return json({ ok: false, retryable: rpcJob.status === 'pending', error: 'Empty RPC reply.', cooldown_seconds: rpcCooldown });
          }
          rpcJob.status = 'done';
          rpcJob.result = finalContent.slice(0, 128000);
          rpcJob.chat_url = chatUrl;
          rpcJob.completed_at = nowIso;
          rpcJob.error = null;
          if (rpcJob.session && chatUrl) {
            a.sessions = a.sessions || {};
            a.sessions[rpcJob.session] = { url: chatUrl, updated_at: nowIso };
          }
          a.status_message = rpcJob.session ? `Completed RPC (${rpcJob.session})` : 'Completed RPC turn';
          await Promise.all([saveRpcQueue(env, jobs), saveAgents(env, agents)]);
          return json({ ok: true, turn_type: 'rpc', job_id: rpcId, chat_url: chatUrl, cooldown_seconds: rpcCooldown });
        }

        // Handle 1-on-1 Live Explainer Submission (Plain Markdown — ZERO JSON required!)
        if (turnType === 'explainer') {
          const replyText = String(body.raw_response || '').trim();
          const isStub = replyText.length < 15
            || (/^(thinking|reasoning|searching|generating|loading|please wait|analyzing)/i.test(replyText) && replyText.length < 140);
          if (isStub) {
            if (mission.explainer_chat && mission.explainer_chat.pending) {
              mission.explainer_chat.pending.status = 'pending';
              mission.explainer_chat.pending.leased_at = null;
              mission.explainer_chat.pending.last_error = 'Empty or stub reply';
            }
            addLog(mission, 'warn', `Live Explainer rejected stub reply from @${agentId} (${replyText.length} chars).`, agentId);
            await Promise.all([saveMission(env, mission), saveAgents(env, agents)]);
            return json({ ok: false, retryable: true, error: 'Empty or stub explainer reply.', cooldown_seconds: 12 });
          }

          const ec = mission.explainer_chat;
          ec.messages.push({
            id: `a-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
            role: 'assistant',
            agent: agentId,
            ts: nowIso,
            text: replyText.slice(0, 14000),
          });
          if (ec.messages.length > 60) ec.messages = ec.messages.slice(-60);
          ec.pending = null;
          a.status_message = 'Answered Live Explainer';
          addLog(mission, 'info', `@${agentId} replied in Live Explainer (${replyText.length} chars).`, agentId);
          await Promise.all([saveMission(env, mission), saveAgents(env, agents)]);
          return json({ ok: true, turn_type: 'explainer', message_count: ec.messages.length, cooldown_seconds: 12 });
        }

        const parsed = extractJsonPayload(body.raw_response, body.code_blocks);

        // Handle Plan Submission
        if (turnType === 'plan') {
          mission.plan_in_progress_by = null;
          mission.plan_started_at = null;
          if (!parsed.ok) {
            const rawPrev = String(body.raw_response || '').replace(/\s+/g, ' ').trim().slice(0, 180);
            mission.last_validation_error = parsed.error;
            if (!mission.plan_failed_agents.includes(agentId)) mission.plan_failed_agents.push(agentId);
            addLog(mission, 'warn', `Plan JSON error from @${agentId}: ${parsed.error} | raw="${rawPrev}"`, agentId);

            // Auto-fallback to Live Group Chat immediately if >= 2 planning attempts failed!
            if ((mission.plan_attempts || 0) >= 2) {
              activateFallbackGroupDag(mission, agents, `Plan JSON failed (${mission.plan_attempts}x) — auto-launched Live Group Discussion!`);
            }
            await Promise.all([saveMission(env, mission), saveAgents(env, agents)]);
            return json({ ok: mission.status === 'executing', retryable: mission.status === 'planning', error: parsed.error, cooldown_seconds: randomBetween(a.min_cooldown_sec, a.max_cooldown_sec) });
          }

          const normPlan = normalizePlanData(parsed.data);
          const check = validateDagTasks(normPlan.tasks, getEnabledAgentIds(agents));
          if (!check.ok) {
            mission.last_validation_error = check.error;
            if (!mission.plan_failed_agents.includes(agentId)) mission.plan_failed_agents.push(agentId);
            addLog(mission, 'warn', `DAG validation failed from @${agentId}: ${check.error}`, agentId);
            if ((mission.plan_attempts || 0) >= 2) {
              activateFallbackGroupDag(mission, agents, `DAG validation failed (${mission.plan_attempts}x) — auto-launched Live Group Discussion!`);
            }
            await Promise.all([saveMission(env, mission), saveAgents(env, agents)]);
            return json({ ok: mission.status === 'executing', retryable: mission.status === 'planning', error: check.error, cooldown_seconds: randomBetween(a.min_cooldown_sec, a.max_cooldown_sec) });
          }

          mission.tasks = check.tasks;
          mission.plan_summary = normPlan.plan_summary;
          mission.planner_agent = agentId;
          mission.status = 'executing';
          mission.last_validation_error = null;
          mission.plan_failed_agents = [];
          mission.turns_completed = (mission.turns_completed || 0) + 1;
          addLog(mission, 'info', `@${agentId} built valid DAG with ${check.tasks.length} tasks across ${Math.max(...Object.values(check.layers)) + 1} layers.`, agentId);
          await Promise.all([saveMission(env, mission), saveAgents(env, agents)]);
          const sheetSync = await pushToSheets(env, buildGoalSheetPayload(mission, 'goal_updated'));
          return json({ ok: true, status: mission.status, tasks: check.tasks.length, sheet_sync: sheetSync, cooldown_seconds: randomBetween(a.min_cooldown_sec, a.max_cooldown_sec) });
        }

        // Handle Task Execution Submission
        const task = (mission.tasks || []).find((t) => t.id === body.task_id);
        if (!task) {
          await saveAgents(env, agents);
          return json({ ok: false, error: `Task ${body.task_id} not found.` }, 404);
        }

        let out = null;
        if (parsed.ok) {
          out = normalizeExecutionData(parsed.data);
        } else {
          // Layer 4 Zero-Work-Loss Rescue: if agent gave real substantive Markdown prose, rescue it instead of discarding!
          const rescued = rescueMarkdownAsExecution(body.raw_response, agentId, task);
          if (rescued) {
            out = rescued;
            addLog(mission, 'info', `[${task.id}] Auto-rescued plain-Markdown output from @${agentId} (zero work lost!).`, agentId);
          } else {
            const rawPrev = String(body.raw_response || '').replace(/\s+/g, ' ').trim().slice(0, 180);
            task.last_error = `${parsed.error} | raw="${rawPrev}"`;
            task.last_failed_by = agentId;
            task.status = task.attempts >= 4 ? 'failed' : 'pending';
            task.started_at = null;
            task.active_agent = null;
            addLog(mission, 'warn', `[${task.id}] rejected stub/invalid output from @${agentId}: ${parsed.error} | raw="${rawPrev}"`, agentId);
            await Promise.all([saveMission(env, mission), saveAgents(env, agents)]);
            return json({ ok: false, retryable: task.status === 'pending', error: parsed.error, cooldown_seconds: Math.min(45, randomBetween(a.min_cooldown_sec, a.max_cooldown_sec)) });
          }
        }

        // Dynamic prerequisite discovery
        if (out.status === 'needs_prerequisites' && Array.isArray(out.prerequisites) && out.prerequisites.length) {
          const injected = injectPrerequisites(mission.tasks, task.id, out.prerequisites, getEnabledAgentIds(agents));
          if (injected.ok) {
            mission.tasks = injected.tasks;
            addLog(mission, 'info', `@${agentId} added ${out.prerequisites.length} prerequisite(s) before [${task.id}]: ${out.reason || ''}`, agentId);
            await Promise.all([saveMission(env, mission), saveAgents(env, agents)]);
            return json({ ok: true, expanded: true, tasks: mission.tasks.length, cooldown_seconds: randomBetween(a.min_cooldown_sec, a.max_cooldown_sec) });
          }
        }

        if (!out.summary && !out.detailed_markdown && !out.eli5_takeaway) {
          task.last_error = 'Output JSON must contain at least "summary", "eli5_takeaway", or "detailed_markdown".';
          task.last_failed_by = agentId;
          task.status = task.attempts >= 4 ? 'failed' : 'pending';
          task.started_at = null;
          task.active_agent = null;
          await Promise.all([saveMission(env, mission), saveAgents(env, agents)]);
          return json({ ok: false, retryable: true, error: task.last_error });
        }

        task.status = 'done';
        task.completed_at = nowIso;
        task.completed_by = agentId;
        task.active_agent = null;
        task.last_error = null;
        task.output = {
          eli5_takeaway: out.eli5_takeaway || out.summary.slice(0, 260),
          summary: out.summary || out.eli5_takeaway || out.detailed_markdown.slice(0, 320),
          key_findings: out.key_findings,
          consensus_points: out.consensus_points,
          open_disagreements: out.open_disagreements,
          data_rows: out.data_rows,
          handoff_messages: out.handoff_messages,
          risks_or_gaps: out.risks_or_gaps,
          confidence: out.confidence,
          sources: out.sources,
          detailed_markdown: out.detailed_markdown || out.summary,
          format_rescued: Boolean(out.format_rescued),
        };

        // Update Pinned Team Consensus Brief
        mission.consensus_brief = mission.consensus_brief || { agreed: [], open_debates: [] };
        if (out.consensus_points.length) {
          mission.consensus_brief.agreed = mergeUniqueStrings(mission.consensus_brief.agreed, out.consensus_points, 20);
        }
        if (out.open_disagreements.length) {
          mission.consensus_brief.open_debates = mergeUniqueStrings(mission.consensus_brief.open_debates, out.open_disagreements, 12);
        }

        // Update Shared Blackboard Facts
        if (Array.isArray(out.shared_facts)) {
          for (const f of out.shared_facts.slice(0, 6)) {
            const factText = typeof f === 'string' ? f : (f && f.fact ? String(f.fact) : '');
            if (factText) {
              mission.blackboard.facts.push({
                ts: nowIso,
                by_agent: agentId,
                task_id: task.id,
                fact: factText,
                confidence: (f && Number(f.confidence)) || task.output.confidence,
              });
            }
          }
          if (mission.blackboard.facts.length > 100) mission.blackboard.facts = mission.blackboard.facts.slice(-100);
        }

        // ALWAYS post to Live WhatsApp Group Chat (uses group_reply/handoff_messages, or auto-generates a clean bubble from summary + ELI5!)
        const newMessages = [];
        const rawGroupMsgs = out.handoff_messages && out.handoff_messages.length
          ? out.handoff_messages.slice(0, 4)
          : [{ to_agent: 'all', type: task.deliverable_type || 'update', message: task.output.summary }];

        rawGroupMsgs.forEach((m, idx) => {
          if (m && m.message) {
            const target = AGENT_REGISTRY[m.to_agent] ? m.to_agent : 'all';
            const entry = {
              timestamp: nowIso,
              from_agent: agentId,
              to_agent: target,
              type: String(m.type || 'chat'),
              task_id: task.id,
              task_title: task.title,
              message: String(m.message).trim(),
              eli5_takeaway: idx === 0 ? task.output.eli5_takeaway : '',
              consensus_points: idx === 0 ? out.consensus_points.slice(0, 3) : [],
              format_rescued: Boolean(out.format_rescued),
            };
            mission.blackboard.messages.push(entry);
            newMessages.push(entry);
          }
        });
        if (mission.blackboard.messages.length > 120) mission.blackboard.messages = mission.blackboard.messages.slice(-120);

        mission.turns_completed = (mission.turns_completed || 0) + 1;
        mission.progress = computeProgress(mission.tasks);

        const allDone = mission.tasks.length > 0 && mission.tasks.every((t) => t.status === 'done');
        if (allDone) {
          mission.status = 'completed';
          mission.final_deliverable = task.output.detailed_markdown || task.output.summary;
          addLog(mission, 'info', `Goal 100% completed! Final consensus delivered by @${agentId}.`, agentId);
        } else {
          addLog(mission, 'info', `[${task.id}] completed by @${agentId} (${mission.progress.weighted_percent}% overall).`, agentId);
        }

        await Promise.all([saveMission(env, mission), saveAgents(env, agents)]);
        const sheetSync = await pushToSheets(env, buildTaskSheetPayload(mission, task, newMessages));

        return json({
          ok: true,
          progress: mission.progress,
          goal_status: mission.status,
          format_rescued: Boolean(out.format_rescued),
          sheet_sync: sheetSync,
          cooldown_seconds: randomBetween(a.min_cooldown_sec, a.max_cooldown_sec),
        });
      }

      return json({ ok: false, error: `Not found: ${request.method} ${path}` }, 404);
    } catch (err) {
      return json({ ok: false, error: String(err && err.message ? err.message : err) }, 500);
    }
  },
};

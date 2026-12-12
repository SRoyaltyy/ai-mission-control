// AI Mission Control — Multi-Agent Cloudflare Worker Hub
import { AGENT_REGISTRY, AGENT_IDS, createDefaultAgentsState, isAgentValid, isAgentOnline } from './agents.js';
import { validateDagTasks, computeProgress, releaseStaleLeases, pickNextTaskForAgent, injectPrerequisites } from './dag.js';
import { buildPlanningPrompt, buildExecutionPrompt, extractJsonPayload } from './prompts.js';
import { pushToSheets, buildTaskSheetPayload, buildGoalSheetPayload, buildResyncSheetPayload, missionToCsv } from './sheets.js';

const KV_CURRENT = 'mission:current';
const KV_AGENTS = 'mission:agents';
const KV_HISTORY = 'mission:history';
const HEARTBEAT_KV_THROTTLE_MS = 5 * 60 * 1000;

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
  if (mission.logs.length > 80) mission.logs.length = 80;
}

function createEmptyMission(env) {
  return {
    id: null,
    title: '',
    objective: '',
    context: '',
    status: 'idle', // idle | planning | executing | paused | completed | error
    planner_agent: 'chatgpt',
    routing_policy: 'auto_fallback', // auto_fallback | strict
    fresh_chat_every_turns: 1,
    sheet_url: env.DEFAULT_SHEET_URL || '',
    created_at: null,
    updated_at: new Date().toISOString(),
    plan_summary: '',
    plan_attempts: 0,
    plan_in_progress_by: null,
    plan_started_at: null,
    tasks: [],
    progress: computeProgress([]),
    blackboard: { facts: [], messages: [] },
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
  const mission = missionRaw || createEmptyMission(env);
  const agents = Object.assign(createDefaultAgentsState(), agentsRaw || {});
  if (!mission.blackboard) mission.blackboard = { facts: [], messages: [] };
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
  const lo = Math.max(20, Number(min || 120));
  const hi = Math.max(lo, Number(max || 240));
  return Math.floor(lo + Math.random() * (hi - lo));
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

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (path === '/' || path === '/api/health') {
      return json({ ok: true, service: 'ai-mission-control', agents: AGENT_IDS, ts: new Date().toISOString() });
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
        return json({ ok: true, mission, fleet, sheets_configured: Boolean(env.SHEETS_WEBHOOK_URL) });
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

      // POST /api/goal — create/replace active goal
      if (request.method === 'POST' && path === '/api/goal') {
        const body = await request.json();
        const title = String(body.title || '').trim();
        const objective = String(body.objective || '').trim();
        if (!title || !objective) return json({ ok: false, error: 'Both title and objective are required.' }, 400);

        const { mission: prev } = await loadState(env);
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
        const planner = isAgentValid(body.planner_agent) ? body.planner_agent : 'chatgpt';
        const mission = createEmptyMission(env);
        Object.assign(mission, {
          id: goalId,
          title,
          objective,
          context: String(body.context || '').trim(),
          status: 'planning',
          planner_agent: planner,
          routing_policy: body.routing_policy === 'strict' ? 'strict' : 'auto_fallback',
          fresh_chat_every_turns: Math.max(1, Number(body.fresh_chat_every_turns || 1)),
          sheet_url: String(body.sheet_url || prev.sheet_url || env.DEFAULT_SHEET_URL || '').trim(),
          created_at: nowIso,
        });
        addLog(mission, 'info', `Goal created: "${title}". Waiting for @${planner} to build prerequisite DAG.`);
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

      // POST /api/goal/replan
      if (request.method === 'POST' && path === '/api/goal/replan') {
        const { mission } = await loadState(env);
        if (!mission.id) return json({ ok: false, error: 'No active goal.' }, 400);
        mission.status = 'planning';
        mission.tasks = [];
        mission.plan_summary = '';
        mission.plan_attempts = 0;
        mission.plan_in_progress_by = null;
        mission.plan_started_at = null;
        mission.last_validation_error = null;
        mission.final_deliverable = null;
        addLog(mission, 'warn', 'Goal reset to planning phase for fresh DAG decomposition.');
        await saveMission(env, mission);
        return json({ ok: true, mission });
      }

      // PATCH /api/agents/:id — toggle enabled or tweak pacing
      if (request.method === 'PATCH' && path.startsWith('/api/agents/')) {
        const agentId = path.split('/').pop();
        if (!AGENT_REGISTRY[agentId]) return json({ ok: false, error: 'Unknown agent.' }, 404);
        const body = await request.json();
        const { agents } = await loadState(env);
        const a = agents[agentId];
        if (typeof body.enabled === 'boolean') a.enabled = body.enabled;
        if (Number.isFinite(Number(body.min_cooldown_sec))) a.min_cooldown_sec = Math.max(30, Number(body.min_cooldown_sec));
        if (Number.isFinite(Number(body.max_cooldown_sec))) a.max_cooldown_sec = Math.max(a.min_cooldown_sec, Number(body.max_cooldown_sec));
        if (Number.isFinite(Number(body.max_turns_per_hour))) a.max_turns_per_hour = Math.max(1, Math.min(40, Number(body.max_turns_per_hour)));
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
          acceptance_criteria: body.acceptance_criteria || 'Clear structured deliverable',
          weight: Number(body.weight || 1),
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
        if (mission.status === 'completed' && mission.tasks.some((t) => t.status !== 'done')) {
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
        task.last_error = null;
        if (mission.status === 'completed' || mission.status === 'error') mission.status = 'executing';
        addLog(mission, 'info', `Task ${taskId} queued for retry.`);
        await saveMission(env, mission);
        return json({ ok: true, mission });
      }

      // POST /api/blackboard/message — user posts guidance to agents
      if (request.method === 'POST' && path === '/api/blackboard/message') {
        const body = await request.json();
        const { mission } = await loadState(env);
        if (!mission.id) return json({ ok: false, error: 'No active goal.' }, 400);
        const msg = {
          timestamp: new Date().toISOString(),
          from_agent: 'human',
          to_agent: isAgentValid(body.to_agent) ? body.to_agent : 'all',
          type: 'directive',
          task_id: body.task_id || '',
          message: String(body.message || '').trim(),
        };
        if (!msg.message) return json({ ok: false, error: 'Message cannot be empty.' }, 400);
        mission.blackboard.messages.push(msg);
        if (mission.blackboard.messages.length > 80) mission.blackboard.messages.shift();
        addLog(mission, 'info', `Human posted directive to @${msg.to_agent}.`, 'human');
        await saveMission(env, mission);
        await pushToSheets(env, { event: 'message_posted', goal_id: mission.id, messages: [msg] });
        return json({ ok: true, mission });
      }

      // POST /api/sheets/resync
      if (request.method === 'POST' && path === '/api/sheets/resync') {
        const { mission } = await loadState(env);
        if (!mission.id) return json({ ok: false, error: 'No active goal.' }, 400);
        const res = await pushToSheets(env, buildResyncSheetPayload(mission));
        return json({ ok: res.status === 'ok', sheet_sync: res });
      }

      // POST /api/runner/heartbeat — KV-write throttled to stay on Cloudflare Free Tier
      if (request.method === 'POST' && path === '/api/runner/heartbeat') {
        const body = await request.json();
        const agentId = String(body.agent || '').toLowerCase();
        if (!AGENT_REGISTRY[agentId]) return json({ ok: false, error: 'Unknown agent.' }, 400);

        const { mission, agents } = await loadState(env);
        const a = agents[agentId];
        const nextStatus = String(body.status || 'online');
        const nextMsg = String(body.message || '').slice(0, 200);
        const now = Date.now();
        const lastKv = a.last_kv_heartbeat_at ? Date.parse(a.last_kv_heartbeat_at) : 0;
        const statusChanged = a.status !== nextStatus || (nextStatus !== 'online' && a.status_message !== nextMsg);
        const isUnhealthy = ['dom_error', 'needs_login', 'rate_limited', 'offline'].includes(nextStatus);

        // Self-repair: immediately release planning/task locks when an agent reports an error so auto_fallback acts in seconds!
        let releasedLock = false;
        if (isUnhealthy && mission && mission.id) {
          if (mission.status === 'planning' && mission.plan_in_progress_by === agentId) {
            mission.plan_in_progress_by = null;
            mission.plan_started_at = null;
            addLog(mission, 'warn', `Auto-released __PLAN__ lock from @${agentId} (${nextStatus}) for instant fallback.`, agentId);
            releasedLock = true;
          }
          for (const t of (mission.tasks || [])) {
            if (t.status === 'in_progress' && (t.assigned_agent === agentId || t.leased_to === agentId)) {
              t.status = 'pending';
              t.started_at = null;
              t.last_error = `Auto-released on @${agentId} ${nextStatus}`;
              addLog(mission, 'warn', `Auto-released [${t.id}] from @${agentId} (${nextStatus}) for instant fallback.`, agentId);
              releasedLock = true;
            }
          }
          if (releasedLock) await saveMission(env, mission);
        }

        if (statusChanged || isUnhealthy || !lastKv || (now - lastKv) >= HEARTBEAT_KV_THROTTLE_MS) {
          a.status = nextStatus;
          a.status_message = nextMsg || (nextStatus === 'online' ? 'Ready' : nextStatus);
          a.last_seen_at = new Date(now).toISOString();
          a.last_kv_heartbeat_at = a.last_seen_at;
          await saveAgents(env, agents);
          return json({ ok: true, persisted: true, released_lock: releasedLock, agent: a });
        }
        return json({ ok: true, persisted: false, throttled: true });
      }

      // GET /api/runner/next?agent=<id>
      if (request.method === 'GET' && path === '/api/runner/next') {
        const agentId = String(url.searchParams.get('agent') || '').toLowerCase();
        if (!AGENT_REGISTRY[agentId]) return json({ ok: false, error: 'Missing or invalid ?agent= parameter.' }, 400);

        const { mission, agents } = await loadState(env);
        const a = agents[agentId];
        const now = Date.now();
        const cooldown = randomBetween(a.min_cooldown_sec, a.max_cooldown_sec);

        if (!a.enabled) return json({ ok: true, action: 'wait', wait_seconds: 120, reason: 'agent_disabled' });
        if (!mission.id || mission.status === 'idle' || mission.status === 'paused' || mission.status === 'completed') {
          return json({ ok: true, action: 'wait', wait_seconds: 90, reason: `mission_${mission.status}` });
        }

        const recentTurns = pruneRecentTurns(a.turn_timestamps, now);
        if (recentTurns.length >= a.max_turns_per_hour) {
          return json({ ok: true, action: 'wait', wait_seconds: 300, reason: 'hourly_rate_cap' });
        }

        // Phase 1: Planning DAG
        if (mission.status === 'planning') {
          const plannerOnline = isAgentOnline(agents[mission.planner_agent], now);
          const canPlan = (mission.planner_agent === agentId) ||
            (mission.planner_agent === 'any') ||
            (mission.routing_policy === 'auto_fallback' && !plannerOnline);
          if (!canPlan) {
            return json({ ok: true, action: 'wait', wait_seconds: 60, reason: `waiting_for_planner_${mission.planner_agent}` });
          }

          const planLeaseExpired = !mission.plan_started_at || (now - Date.parse(mission.plan_started_at)) > 10 * 60 * 1000;
          if (mission.plan_in_progress_by && mission.plan_in_progress_by !== agentId && !planLeaseExpired) {
            return json({ ok: true, action: 'wait', wait_seconds: 60, reason: `plan_in_progress_by_${mission.plan_in_progress_by}` });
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
            prompt: buildPlanningPrompt(mission, getEnabledAgentIds(agents)),
          });
        }

        // Phase 2: Executing DAG subtasks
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
            return json({ ok: true, action: 'wait', wait_seconds: 75, reason: 'no_ready_tasks_for_agent' });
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
            fresh_chat: true,
            cooldown_seconds: cooldown,
            prompt: buildExecutionPrompt(mission, nextTask, agentId),
          });
        }

        return json({ ok: true, action: 'wait', wait_seconds: 120, reason: 'idle' });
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
        a.turns_completed = (a.turns_completed || 0) + 1;
        a.turn_timestamps = [...pruneRecentTurns(a.turn_timestamps), nowIso];

        const parsed = extractJsonPayload(body.raw_response);
        const turnType = body.turn_type || (body.task_id === '__PLAN__' ? 'plan' : 'execute');

        // Handle Plan Submission
        if (turnType === 'plan') {
          mission.plan_in_progress_by = null;
          mission.plan_started_at = null;
          if (!parsed.ok) {
            const rawPrev = String(body.raw_response || '').replace(/\s+/g, ' ').trim().slice(0, 180);
            mission.last_validation_error = parsed.error;
            addLog(mission, 'warn', `Plan JSON error from @${agentId}: ${parsed.error} | raw="${rawPrev}"`, agentId);
            await Promise.all([saveMission(env, mission), saveAgents(env, agents)]);
            return json({ ok: false, retryable: true, error: parsed.error, cooldown_seconds: randomBetween(a.min_cooldown_sec, a.max_cooldown_sec) });
          }

          const check = validateDagTasks(parsed.data.tasks, getEnabledAgentIds(agents));
          if (!check.ok) {
            mission.last_validation_error = check.error;
            addLog(mission, 'warn', `DAG validation failed from @${agentId}: ${check.error}`, agentId);
            await Promise.all([saveMission(env, mission), saveAgents(env, agents)]);
            return json({ ok: false, retryable: true, error: check.error, cooldown_seconds: randomBetween(a.min_cooldown_sec, a.max_cooldown_sec) });
          }

          mission.tasks = check.tasks;
          mission.plan_summary = String(parsed.data.plan_summary || '').trim();
          mission.planner_agent = agentId;
          mission.status = 'executing';
          mission.last_validation_error = null;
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

        if (!parsed.ok) {
          const rawPrev = String(body.raw_response || '').replace(/\s+/g, ' ').trim().slice(0, 180);
          task.last_error = parsed.error;
          task.status = task.attempts >= 3 ? 'failed' : 'pending';
          task.started_at = null;
          addLog(mission, 'warn', `[${task.id}] parse failed (@${agentId}): ${parsed.error} | raw="${rawPrev}"`, agentId);
          await Promise.all([saveMission(env, mission), saveAgents(env, agents)]);
          return json({ ok: false, retryable: task.status === 'pending', error: parsed.error, cooldown_seconds: randomBetween(a.min_cooldown_sec, a.max_cooldown_sec) });
        }

        const out = parsed.data;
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

        if (!out.summary && !out.detailed_markdown) {
          task.last_error = 'Output JSON must contain at least "summary" or "detailed_markdown".';
          task.status = task.attempts >= 3 ? 'failed' : 'pending';
          task.started_at = null;
          await Promise.all([saveMission(env, mission), saveAgents(env, agents)]);
          return json({ ok: false, retryable: true, error: task.last_error });
        }

        task.status = 'done';
        task.completed_at = nowIso;
        task.completed_by = agentId;
        task.last_error = null;
        task.output = {
          summary: String(out.summary || '').trim(),
          key_findings: Array.isArray(out.key_findings) ? out.key_findings : [],
          data_rows: Array.isArray(out.data_rows) ? out.data_rows : [],
          handoff_messages: Array.isArray(out.handoff_messages) ? out.handoff_messages : [],
          risks_or_gaps: Array.isArray(out.risks_or_gaps) ? out.risks_or_gaps : [],
          confidence: Number.isFinite(Number(out.confidence)) ? Number(out.confidence) : 80,
          sources: Array.isArray(out.sources) ? out.sources : [],
          detailed_markdown: String(out.detailed_markdown || '').trim(),
        };

        // Update Shared Blackboard (facts + cross-agent messages)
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

        const newMessages = [];
        if (Array.isArray(out.handoff_messages)) {
          for (const m of out.handoff_messages.slice(0, 5)) {
            if (m && m.message) {
              const entry = {
                timestamp: nowIso,
                from_agent: agentId,
                to_agent: isAgentValid(m.to_agent) ? m.to_agent : 'all',
                type: String(m.type || 'handoff'),
                task_id: task.id,
                message: String(m.message).trim(),
              };
              mission.blackboard.messages.push(entry);
              newMessages.push(entry);
            }
          }
          if (mission.blackboard.messages.length > 100) mission.blackboard.messages = mission.blackboard.messages.slice(-100);
        }

        mission.turns_completed = (mission.turns_completed || 0) + 1;
        mission.progress = computeProgress(mission.tasks);

        const allDone = mission.tasks.length > 0 && mission.tasks.every((t) => t.status === 'done');
        if (allDone) {
          mission.status = 'completed';
          mission.final_deliverable = task.output.detailed_markdown || task.output.summary;
          addLog(mission, 'info', `Goal 100% completed! Final task [${task.id}] delivered by @${agentId}.`, agentId);
        } else {
          addLog(mission, 'info', `[${task.id}] completed by @${agentId} (${mission.progress.weighted_percent}% overall).`, agentId);
        }

        await Promise.all([saveMission(env, mission), saveAgents(env, agents)]);
        const sheetSync = await pushToSheets(env, buildTaskSheetPayload(mission, task, newMessages));

        return json({
          ok: true,
          progress: mission.progress,
          goal_status: mission.status,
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

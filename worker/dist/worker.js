// =============================================================================
// AI Mission Control — Single-File Cloudflare Worker Bundle (auto-generated)
// Paste this entire file into Cloudflare Dashboard -> Workers -> Edit Code.
// Requires KV binding: MISSION_KV, Secret: ADMIN_TOKEN
// Optional Secrets: SHEETS_WEBHOOK_URL, SHEETS_WEBHOOK_SECRET
// =============================================================================

// --- agents.js ---
// 5-Agent Workspace Fleet Registry (zero-dependency ES module)

const AGENT_REGISTRY = {
  chatgpt: {
    id: 'chatgpt',
    name: 'ChatGPT (GPT-6.2)',
    color: '#10a37f',
    url: 'https://chatgpt.com/',
    role: 'Lead Planner & Synthesizer',
    strengths: 'Deep DAG planning, logical structuring, rigorous synthesis, structured tables',
    default_enabled: true,
    default_min_cooldown_sec: 150,
    default_max_cooldown_sec: 270,
    default_max_turns_per_hour: 14,
  },
  venice: {
    id: 'venice',
    name: 'Venice AI',
    color: '#a855f7',
    url: 'https://venice.ai/chat',
    role: 'Red-Team & Uncensored Analyst',
    strengths: 'Contrarian critique, pre-mortems, blunt risk analysis, unfiltered research, privacy',
    default_enabled: true,
    default_min_cooldown_sec: 120,
    default_max_cooldown_sec: 240,
    default_max_turns_per_hour: 18,
  },
  kimi: {
    id: 'kimi',
    name: 'Kimi',
    color: '#3b82f6',
    url: 'https://www.kimi.com/',
    role: 'Deep Context & Research Analyst',
    strengths: 'Long-context synthesis, thorough multi-source digestion, technical deep dives',
    default_enabled: true,
    default_min_cooldown_sec: 140,
    default_max_cooldown_sec: 260,
    default_max_turns_per_hour: 15,
  },
  gemini: {
    id: 'gemini',
    name: 'Google AI Pro (Gemini)',
    color: '#f59e0b',
    url: 'https://gemini.google.com/app',
    role: 'Broad Researcher & Cross-Checker',
    strengths: 'Broad web research, cross-verification, ecosystem comparisons, Google Sheets formatting',
    default_enabled: true,
    default_min_cooldown_sec: 140,
    default_max_cooldown_sec: 260,
    default_max_turns_per_hour: 15,
  },
  grok: {
    id: 'grok',
    name: 'Grok',
    color: '#ef4444',
    url: 'https://grok.com/',
    role: 'Real-Time Pulse & Catalyst Scout',
    strengths: 'Live X/Twitter sentiment, breaking catalysts, market chatter, fast unfiltered takes',
    default_enabled: true,
    default_min_cooldown_sec: 140,
    default_max_cooldown_sec: 260,
    default_max_turns_per_hour: 15,
  },
};

const AGENT_IDS = Object.keys(AGENT_REGISTRY);

function createDefaultAgentsState() {
  const out = {};
  for (const id of AGENT_IDS) {
    const meta = AGENT_REGISTRY[id];
    out[id] = {
      id,
      enabled: meta.default_enabled,
      status: 'offline', // offline | online | working | needs_login | rate_limited | dom_error
      status_message: 'Waiting for browser tab',
      last_seen_at: null,
      last_kv_heartbeat_at: null,
      turns_completed: 0,
      turn_timestamps: [],
      min_cooldown_sec: meta.default_min_cooldown_sec,
      max_cooldown_sec: meta.default_max_cooldown_sec,
      max_turns_per_hour: meta.default_max_turns_per_hour,
    };
  }
  return out;
}

function isAgentValid(agentId) {
  return agentId === 'any' || Object.prototype.hasOwnProperty.call(AGENT_REGISTRY, agentId);
}

function isAgentOnline(agentState, nowMs = Date.now(), staleMs = 10 * 60 * 1000) {
  if (!agentState || !agentState.enabled || !agentState.last_seen_at) return false;
  if (['needs_login', 'rate_limited', 'dom_error', 'offline'].includes(agentState.status)) return false;
  const age = nowMs - Date.parse(agentState.last_seen_at);
  return Number.isFinite(age) && age <= staleMs;
}

// --- dag.js ---
// Pure deterministic DAG validation, cycle detection, topological layering & scheduling

const MAX_TASKS_PER_GOAL = 35;
const LEASE_TIMEOUT_MS = 15 * 60 * 1000;

function validateDagTasks(rawTasks, enabledAgentIds = []) {
  if (!Array.isArray(rawTasks) || rawTasks.length < 2) {
    return { ok: false, error: 'Plan must contain at least 2 tasks in a "tasks" array.' };
  }
  if (rawTasks.length > MAX_TASKS_PER_GOAL) {
    return { ok: false, error: `Plan exceeds max ${MAX_TASKS_PER_GOAL} tasks.` };
  }

  const seenIds = new Set();
  const normalized = [];

  for (let i = 0; i < rawTasks.length; i++) {
    const t = rawTasks[i] || {};
    const id = String(t.id || '').trim();
    const title = String(t.title || '').trim();
    const description = String(t.description || '').trim();
    if (!id || !/^[A-Za-z0-9_-]{1,24}$/.test(id)) {
      return { ok: false, error: `Task #${i + 1} has invalid id "${id}". Use short IDs like T1, T2.` };
    }
    if (seenIds.has(id)) {
      return { ok: false, error: `Duplicate task id "${id}".` };
    }
    seenIds.add(id);
    if (!title || !description) {
      return { ok: false, error: `Task "${id}" must have non-empty title and description.` };
    }

    const depends_on = Array.isArray(t.depends_on)
      ? [...new Set(t.depends_on.map((d) => String(d).trim()).filter(Boolean))]
      : [];

    let assigned = String(t.assigned_agent || 'any').toLowerCase().trim();
    if (!isAgentValid(assigned)) assigned = 'any';
    if (assigned !== 'any' && enabledAgentIds.length && !enabledAgentIds.includes(assigned)) {
      assigned = 'any';
    }

    const weightRaw = Number(t.weight);
    const weight = Number.isFinite(weightRaw) ? Math.max(1, Math.min(10, Math.round(weightRaw))) : 1;

    normalized.push({
      id,
      title,
      description,
      depends_on,
      assigned_agent: assigned,
      deliverable_type: String(t.deliverable_type || 'research').trim(),
      acceptance_criteria: String(t.acceptance_criteria || 'Clear, verifiable structured output').trim(),
      weight,
      status: t.status || 'pending',
      attempts: Number(t.attempts || 0),
      started_at: t.started_at || null,
      completed_at: t.completed_at || null,
      completed_by: t.completed_by || null,
      output: t.output || null,
      last_error: t.last_error || null,
    });
  }

  for (const t of normalized) {
    for (const dep of t.depends_on) {
      if (dep === t.id) return { ok: false, error: `Task "${t.id}" cannot depend on itself.` };
      if (!seenIds.has(dep)) return { ok: false, error: `Task "${t.id}" depends on unknown task "${dep}".` };
    }
  }

  const topo = computeTopologicalLayers(normalized);
  if (!topo.ok) return topo;

  const roots = normalized.filter((t) => t.depends_on.length === 0);
  if (!roots.length) {
    return { ok: false, error: 'DAG must have at least one root prerequisite with depends_on: [].' };
  }

  for (const t of normalized) {
    t.layer = topo.layers[t.id];
  }
  return { ok: true, tasks: normalized, order: topo.order, layers: topo.layers };
}

function computeTopologicalLayers(tasks) {
  const inDegree = new Map();
  const children = new Map();
  for (const t of tasks) {
    inDegree.set(t.id, t.depends_on.length);
    children.set(t.id, []);
  }
  for (const t of tasks) {
    for (const dep of t.depends_on) {
      children.get(dep).push(t.id);
    }
  }

  const queue = [];
  const layers = {};
  for (const t of tasks) {
    if (inDegree.get(t.id) === 0) {
      queue.push(t.id);
      layers[t.id] = 0;
    }
  }

  const order = [];
  while (queue.length) {
    const id = queue.shift();
    order.push(id);
    for (const childId of children.get(id)) {
      layers[childId] = Math.max(layers[childId] || 0, layers[id] + 1);
      const nextDeg = inDegree.get(childId) - 1;
      inDegree.set(childId, nextDeg);
      if (nextDeg === 0) queue.push(childId);
    }
  }

  if (order.length !== tasks.length) {
    const cycleNodes = tasks.filter((t) => !order.includes(t.id)).map((t) => t.id);
    return { ok: false, error: `Dependency cycle detected involving: ${cycleNodes.join(', ')}` };
  }
  return { ok: true, order, layers };
}

function isTaskReady(task, taskMap) {
  if (task.status !== 'pending') return false;
  return task.depends_on.every((depId) => {
    const dep = taskMap.get(depId);
    return dep && dep.status === 'done';
  });
}

function releaseStaleLeases(tasks, nowMs = Date.now()) {
  let released = 0;
  for (const t of tasks) {
    if (t.status === 'in_progress' && t.started_at) {
      const age = nowMs - Date.parse(t.started_at);
      if (Number.isFinite(age) && age > LEASE_TIMEOUT_MS) {
        t.status = 'pending';
        t.started_at = null;
        t.last_error = 'Lease timed out after 15m; returned to queue.';
        released++;
      }
    }
  }
  return released;
}

function computeProgress(tasks = []) {
  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  let totalWeight = 0;
  let doneWeight = 0;
  let done = 0;
  let ready = 0;
  let blocked = 0;
  let inProgress = 0;
  let failed = 0;

  for (const t of tasks) {
    const w = Number(t.weight || 1);
    totalWeight += w;
    if (t.status === 'done') {
      done++;
      doneWeight += w;
    } else if (t.status === 'in_progress') {
      inProgress++;
    } else if (t.status === 'failed') {
      failed++;
    } else if (isTaskReady(t, taskMap)) {
      ready++;
    } else {
      blocked++;
    }
  }

  const total = tasks.length;
  const percent = total ? Math.round((done / total) * 100) : 0;
  const weighted_percent = totalWeight ? Math.round((doneWeight / totalWeight) * 100) : 0;
  return { percent, weighted_percent, done, total, ready, blocked, in_progress: inProgress, failed };
}

function pickNextTaskForAgent(tasks, agentId, agentsState, routingPolicy = 'auto_fallback', nowMs = Date.now()) {
  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const readyTasks = tasks
    .filter((t) => isTaskReady(t, taskMap))
    .sort((a, b) => (a.layer - b.layer) || (b.weight - a.weight) || a.id.localeCompare(b.id));

  if (!readyTasks.length) return null;

  // 1. Exact match for this agent
  const exact = readyTasks.find((t) => t.assigned_agent === agentId);
  if (exact) return exact;

  // 2. Unassigned ("any") tasks
  const anyTask = readyTasks.find((t) => !t.assigned_agent || t.assigned_agent === 'any');
  if (anyTask) return anyTask;

  // 3. Auto-fallback: if assigned agent is offline/rate-limited/disabled, let this healthy agent take over
  if (routingPolicy === 'auto_fallback') {
    const fallback = readyTasks.find((t) => !isAgentOnline(agentsState[t.assigned_agent], nowMs));
    if (fallback) return fallback;
  }

  return null;
}

function injectPrerequisites(tasks, targetTaskId, newPrereqs, enabledAgentIds = []) {
  if (!Array.isArray(newPrereqs) || !newPrereqs.length) {
    return { ok: false, error: 'No prerequisites provided.' };
  }
  const cloned = tasks.map((t) => ({ ...t, depends_on: [...t.depends_on] }));
  const target = cloned.find((t) => t.id === targetTaskId);
  if (!target) return { ok: false, error: `Target task "${targetTaskId}" not found.` };

  const addedIds = [];
  for (const p of newPrereqs.slice(0, 3)) {
    const id = String(p.id || `P${cloned.length + 1}`).trim();
    cloned.push({
      id,
      title: p.title,
      description: p.description,
      depends_on: Array.isArray(p.depends_on) ? p.depends_on : [],
      assigned_agent: p.assigned_agent || 'any',
      deliverable_type: p.deliverable_type || 'research',
      acceptance_criteria: p.acceptance_criteria || 'Resolved prerequisite for downstream task',
      weight: p.weight || 1,
      status: 'pending',
    });
    addedIds.push(id);
  }
  target.depends_on = [...new Set([...target.depends_on, ...addedIds])];
  target.status = 'pending';
  target.started_at = null;

  return validateDagTasks(cloned, enabledAgentIds);
}

// --- prompts.js ---
// Prompt builders (DAG planner + multi-agent execution) and fault-tolerant JSON extractor

function buildPlanningPrompt(mission, enabledAgentIds) {
  const fleetLines = enabledAgentIds.map((id) => {
    const a = AGENT_REGISTRY[id];
    return `- "${id}" (${a.name}): ${a.role} — Best for: ${a.strengths}`;
  }).join('\n');

  const retryNote = mission.last_validation_error
    ? `\nPREVIOUS PLAN WAS REJECTED WITH ERROR:\n${mission.last_validation_error}\nFix this exact issue in your new plan.\n`
    : '';

  return [
    'You are the Lead Architect of a collaborative multi-AI workspace.',
    'Think deeply about the user goal and decompose it into a Directed Acyclic Graph (DAG) of prerequisite subtasks.',
    'If Task A requires findings from Task B and Task C first, and Task B requires prerequisite Task D first, encode those exact dependencies in "depends_on".',
    '',
    `USER GOAL TITLE: ${mission.title}`,
    `USER GOAL OBJECTIVE:\n${mission.objective}`,
    mission.context ? `ADDITIONAL CONSTRAINTS / CONTEXT:\n${mission.context}` : '',
    '',
    'AVAILABLE AI AGENTS (assign each subtask to the best-fit agent ID, or "any"):',
    fleetLines,
    retryNote,
    'PLANNING RULES:',
    '1. Create between 4 and 15 concrete, non-overlapping subtasks.',
    '2. Root prerequisites MUST have "depends_on": [].',
    '3. Later tasks list exact prerequisite task IDs in "depends_on" (no circular dependencies!).',
    '4. Include at least one contrarian/red-team critique subtask (ideally assigned to "venice") before the final synthesis when appropriate.',
    '5. End with a final synthesis task that depends on all terminal analysis branches and produces the cohesive answer.',
    '6. Assign each task an integer "weight" from 1 (quick) to 5 (heavy) so progress % reflects true effort.',
    '',
    'Return ONLY valid JSON inside a single ```json code block (do NOT use XML/HTML tags, which web chat renderers strip):',
    '```json',
    JSON.stringify({
      plan_summary: '2-3 sentence overview of the dependency strategy and how agents collaborate',
      tasks: [
        {
          id: 'T1',
          title: 'Short imperative title',
          description: 'Exact research/analysis instructions and expected facts/metrics',
          depends_on: [],
          assigned_agent: enabledAgentIds[0] || 'any',
          deliverable_type: 'research',
          acceptance_criteria: 'What makes this subtask complete and verifiable',
          weight: 2,
        },
      ],
    }, null, 2),
    '```',
  ].filter(Boolean).join('\n');
}

function buildExecutionPrompt(mission, task, agentId) {
  const agent = AGENT_REGISTRY[agentId] || { name: agentId, role: 'Workspace Agent', strengths: '' };
  const taskMap = new Map(mission.tasks.map((t) => [t.id, t]));

  const prereqBlocks = task.depends_on.map((depId) => {
    const dep = taskMap.get(depId);
    if (!dep || !dep.output) return `- ${depId}: (no output recorded)`;
    const out = dep.output;
    const findings = Array.isArray(out.key_findings) ? out.key_findings.slice(0, 8).join('\n    * ') : '';
    const risks = Array.isArray(out.risks_or_gaps) ? out.risks_or_gaps.slice(0, 5).join('\n    * ') : '';
    return [
      `### Prerequisite ${dep.id}: ${dep.title} (completed by ${dep.completed_by || dep.assigned_agent})`,
      `Summary: ${out.summary || ''}`,
      findings ? `Key Findings:\n    * ${findings}` : '',
      risks ? `Risks/Gaps:\n    * ${risks}` : '',
      Array.isArray(out.data_rows) && out.data_rows.length
        ? `Structured Data Rows (${out.data_rows.length}): ${JSON.stringify(out.data_rows.slice(0, 12))}`
        : '',
    ].filter(Boolean).join('\n');
  });

  const bb = mission.blackboard || { facts: [], messages: [] };
  const recentFacts = (bb.facts || []).slice(-15)
    .map((f) => `- [${f.by_agent}/${f.task_id}] (${f.confidence || 80}%): ${f.fact}`)
    .join('\n');

  const relevantMsgs = (bb.messages || [])
    .filter((m) => m.to_agent === agentId || m.to_agent === 'all')
    .slice(-10)
    .map((m) => `- From @${m.from_agent} (${m.type || 'handoff'}, ${m.task_id || 'workspace'}): ${m.message}`)
    .join('\n');

  const downstreamTasks = mission.tasks
    .filter((t) => t.depends_on.includes(task.id))
    .map((t) => `- ${t.id} ("${t.title}", assigned to @${t.assigned_agent})`)
    .join('\n');

  const retryNote = task.last_error
    ? `\nPREVIOUS ATTEMPT ERROR: ${task.last_error}\nPlease ensure your output is valid JSON inside <MISSION_JSON>...</MISSION_JSON>.\n`
    : '';

  return [
    `You are @${agentId} (${agent.name} — ${agent.role}) inside a shared multi-AI workspace.`,
    `Your specialty: ${agent.strengths}`,
    '',
    `OVERALL GOAL: ${mission.title}`,
    `GOAL OBJECTIVE: ${mission.objective}`,
    mission.context ? `CONSTRAINTS: ${mission.context}` : '',
    '',
    `YOUR ASSIGNED SUBTASK: [${task.id}] ${task.title}`,
    `INSTRUCTIONS: ${task.description}`,
    `DELIVERABLE TYPE: ${task.deliverable_type}`,
    `ACCEPTANCE CRITERIA: ${task.acceptance_criteria}`,
    '',
    prereqBlocks.length
      ? `COMPLETED PREREQUISITE INPUTS:\n${prereqBlocks.join('\n\n')}`
      : 'COMPLETED PREREQUISITE INPUTS: None (this is a root prerequisite task).',
    '',
    recentFacts ? `SHARED WORKSPACE BLACKBOARD FACTS:\n${recentFacts}` : '',
    relevantMsgs ? `MESSAGES FOR YOU (@${agentId} / @all):\n${relevantMsgs}` : '',
    downstreamTasks ? `DOWNSTREAM TASKS WAITING ON YOUR OUTPUT:\n${downstreamTasks}` : '',
    retryNote,
    'COLLABORATION RULES:',
    '1. Build directly on prerequisite outputs and blackboard facts — do not repeat work already done.',
    '2. Populate "data_rows" with clean tabular records whenever you extract metrics, comparisons, entities, or scores (these go directly into Google Sheets!).',
    '3. Populate "shared_facts" with 2-5 concise, high-signal facts other AIs should know.',
    '4. Populate "handoff_messages" to pass tips, warnings, or critique requests to downstream agents (e.g., to_agent: "venice", "chatgpt", "kimi", "gemini", "grok", or "all").',
    '5. ONLY if you discover a critical missing prerequisite that MUST be done first, return {"status":"needs_prerequisites","reason":"...","prerequisites":[...]} (max 2). Otherwise return {"status":"done", ...}.',
    '',
    'Return ONLY valid JSON inside a single ```json code block (do NOT wrap in XML/HTML tags; escape newlines as \\n inside strings):',
    '```json',
    JSON.stringify({
      status: 'done',
      summary: 'Concise 3-5 sentence executive summary for downstream AIs and Google Sheets',
      key_findings: ['Finding 1 with specifics', 'Finding 2'],
      data_rows: [
        { entity: 'Example Entity', category: 'Category', metric: 'Metric Name', value: 'Value', notes: 'Context', source: 'URL or citation' },
      ],
      shared_facts: [{ fact: 'High-signal verified fact for the shared blackboard', confidence: 85 }],
      handoff_messages: [{ to_agent: 'all', type: 'handoff', message: 'Key guidance or claim for downstream agents to verify' }],
      risks_or_gaps: ['Uncertainty or blind spot'],
      confidence: 85,
      sources: ['Source 1'],
      detailed_markdown: 'Full structured markdown write-up for human review',
    }, null, 2),
    '```',
  ].filter(Boolean).join('\n');
}

function repairJsonString(str) {
  // Escape literal unescaped newlines/tabs inside double-quoted JSON strings & strip trailing commas
  let out = '', inStr = false, esc = false;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (esc) { out += ch; esc = false; continue; }
    if (ch === '\\' && inStr) { out += ch; esc = true; continue; }
    if (ch === '"') { inStr = !inStr; out += ch; continue; }
    if (inStr && ch === '\n') { out += '\\n'; continue; }
    if (inStr && ch === '\r') { continue; }
    if (inStr && ch === '\t') { out += '\\t'; continue; }
    out += ch;
  }
  return out.replace(/,\s*([}\]])/g, '$1');
}

function extractJsonPayload(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return { ok: false, error: 'Empty response from agent.' };

  const candidates = [];

  // 1. Explicit <MISSION_JSON>...</MISSION_JSON> tags (prefer the LAST match in case model echoed template)
  const tagMatches = [...text.matchAll(/<MISSION_JSON>\s*([\s\S]*?)\s*<\/MISSION_JSON>/gi)];
  for (let i = tagMatches.length - 1; i >= 0; i--) {
    candidates.push(tagMatches[i][1]);
  }

  // 2. Markdown ```json ... ``` blocks (last first)
  const fenceMatches = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)\s*```/gi)];
  for (let i = fenceMatches.length - 1; i >= 0; i--) {
    candidates.push(fenceMatches[i][1]);
  }

  // 3. Raw text itself
  candidates.push(text);

  // 4. Outermost {...} slice
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(text.slice(firstBrace, lastBrace + 1));
  }

  // 5. Balanced top-level {...} blocks (last first — survives "json Copy {...} Note: {x}" in innerText!)
  const balanced = [];
  let depth = 0, inStr = false, esc = false, startIdx = -1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (esc) { esc = false; continue; }
    if (ch === '\\' && inStr) { esc = true; continue; }
    if (ch === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (ch === '{') {
      if (depth === 0) startIdx = i;
      depth++;
    } else if (ch === '}' && depth > 0) {
      depth--;
      if (depth === 0 && startIdx !== -1) {
        balanced.push(text.slice(startIdx, i + 1));
        startIdx = -1;
      }
    }
  }
  for (let i = balanced.length - 1; i >= 0; i--) {
    candidates.push(balanced[i]);
  }

  for (const cand of candidates) {
    const cleaned = cand.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    for (const attempt of [cleaned, repairJsonString(cleaned)]) {
      try {
        const parsed = JSON.parse(attempt);
        if (parsed && typeof parsed === 'object') {
          return { ok: true, data: parsed };
        }
      } catch (_) {
        // try next candidate
      }
    }
  }

  return { ok: false, error: 'Could not parse valid JSON from agent response. Wrap JSON in a ```json code block.' };
}

// --- sheets.js ---
// Google Sheets Apps Script Webhook client & CSV export generator

async function pushToSheets(env, payload) {
  const url = env.SHEETS_WEBHOOK_URL;
  if (!url) return { status: 'skipped', reason: 'SHEETS_WEBHOOK_URL not configured' };

  try {
    const body = {
      ...payload,
      secret: env.SHEETS_WEBHOOK_SECRET || '',
      timestamp: payload.timestamp || new Date().toISOString(),
    };
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'follow',
    });
    const text = await res.text();
    let parsed = null;
    try { parsed = JSON.parse(text); } catch (_) {}
    if (!res.ok || (parsed && parsed.ok === false)) {
      return { status: 'error', http: res.status, error: (parsed && parsed.error) || text.slice(0, 200) };
    }
    return { status: 'ok', result: parsed || text.slice(0, 120) };
  } catch (err) {
    return { status: 'error', error: String(err && err.message ? err.message : err) };
  }
}

function buildTaskSheetPayload(mission, task, newMessages = []) {
  return {
    event: 'task_completed',
    goal_id: mission.id,
    goal_title: mission.title,
    planner_agent: mission.planner_agent || '',
    goal_status: mission.status,
    progress_percent: mission.progress ? mission.progress.weighted_percent : 0,
    total_tasks: mission.tasks.length,
    completed_tasks: mission.progress ? mission.progress.done : 0,
    plan_summary: mission.plan_summary || '',
    final_deliverable: mission.final_deliverable || '',
    task,
    messages: newMessages,
  };
}

function buildGoalSheetPayload(mission, event = 'goal_updated') {
  return {
    event,
    goal_id: mission.id,
    goal_title: mission.title,
    planner_agent: mission.planner_agent || '',
    goal_status: mission.status,
    progress_percent: mission.progress ? mission.progress.weighted_percent : 0,
    total_tasks: mission.tasks.length,
    completed_tasks: mission.progress ? mission.progress.done : 0,
    plan_summary: mission.plan_summary || '',
    final_deliverable: mission.final_deliverable || '',
  };
}

function buildResyncSheetPayload(mission) {
  return {
    ...buildGoalSheetPayload(mission, 'resync_all'),
    tasks: mission.tasks,
    messages: (mission.blackboard && mission.blackboard.messages) || [],
  };
}

function csvCell(v) {
  const s = v == null ? '' : String(v);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function missionToCsv(mission) {
  const header = ['Goal ID', 'Task ID', 'Task Title', 'Agent', 'Depends On', 'Status', 'Confidence', 'Summary', 'Key Findings', 'Risks / Gaps', 'Sources'];
  const lines = [header.map(csvCell).join(',')];
  for (const t of mission.tasks || []) {
    const out = t.output || {};
    lines.push([
      mission.id,
      t.id,
      t.title,
      t.completed_by || t.assigned_agent,
      (t.depends_on || []).join('; '),
      t.status,
      out.confidence != null ? out.confidence : '',
      out.summary || '',
      Array.isArray(out.key_findings) ? out.key_findings.join(' | ') : '',
      Array.isArray(out.risks_or_gaps) ? out.risks_or_gaps.join(' | ') : '',
      Array.isArray(out.sources) ? out.sources.join(' | ') : '',
    ].map(csvCell).join(','));
  }
  return lines.join('\r\n');
}

// --- index.js ---
// AI Mission Control — Multi-Agent Cloudflare Worker Hub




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

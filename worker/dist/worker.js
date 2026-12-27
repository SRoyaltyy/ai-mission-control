// =============================================================================
// AI Mission Control — Single-File Cloudflare Worker Bundle (auto-generated)
// Paste this entire file into Cloudflare Dashboard -> Workers -> Edit Code.
// Requires KV binding: MISSION_KV, Secret: ADMIN_TOKEN
// Optional Secrets: SHEETS_WEBHOOK_URL, SHEETS_WEBHOOK_SECRET
// =============================================================================

// --- agents.js ---
// 5-Agent Workspace Fleet Registry (zero-dependency ES module)

const WORKER_VERSION = '2.1.0';

const AGENT_REGISTRY = {
  chatgpt: {
    id: 'chatgpt',
    name: 'ChatGPT (GPT-6.2)',
    color: '#10a37f',
    url: 'https://chatgpt.com/',
    role: 'Lead Planner & Synthesizer',
    strengths: 'Deep DAG planning, logical structuring, rigorous synthesis, structured tables',
    default_enabled: true,
    default_min_cooldown_sec: 55,
    default_max_cooldown_sec: 110,
    default_max_turns_per_hour: 18,
  },
  venice: {
    id: 'venice',
    name: 'Venice AI',
    color: '#a855f7',
    url: 'https://venice.ai/chat',
    role: 'Red-Team & Uncensored Analyst',
    strengths: 'Contrarian critique, pre-mortems, blunt risk analysis, unfiltered research, privacy',
    default_enabled: true,
    default_min_cooldown_sec: 45,
    default_max_cooldown_sec: 95,
    default_max_turns_per_hour: 22,
  },
  kimi: {
    id: 'kimi',
    name: 'Kimi',
    color: '#3b82f6',
    url: 'https://www.kimi.com/',
    role: 'Deep Context & Research Analyst',
    strengths: 'Long-context synthesis, thorough multi-source digestion, technical deep dives',
    default_enabled: true,
    default_min_cooldown_sec: 50,
    default_max_cooldown_sec: 105,
    default_max_turns_per_hour: 20,
  },
  gemini: {
    id: 'gemini',
    name: 'Google AI Ultra (Gemini)',
    color: '#f59e0b',
    url: 'https://gemini.google.com/app',
    role: 'Broad Researcher & Cross-Checker',
    strengths: 'Broad web research, cross-verification, ecosystem comparisons, Google Sheets formatting',
    default_enabled: true,
    default_min_cooldown_sec: 15,
    default_max_cooldown_sec: 30,
    default_max_turns_per_hour: 90,
  },
  grok: {
    id: 'grok',
    name: 'Grok',
    color: '#ef4444',
    url: 'https://grok.com/',
    role: 'Real-Time Pulse & Catalyst Scout',
    strengths: 'Live X/Twitter sentiment, breaking catalysts, market chatter, fast unfiltered takes',
    default_enabled: true,
    default_min_cooldown_sec: 45,
    default_max_cooldown_sec: 95,
    default_max_turns_per_hour: 20,
  },
};

const AGENT_IDS = Object.keys(AGENT_REGISTRY);

const PACING_PRESETS = {
  fast: { label: 'Live Chat (25–45s)', min: 25, max: 45, maxPerHour: 28 },
  balanced: { label: 'Balanced (50–100s)', min: 50, max: 100, maxPerHour: 20 },
  gentle: { label: 'Gentle 24/7 (140–240s)', min: 140, max: 240, maxPerHour: 14 },
};

function createDefaultAgentsState() {
  const out = {};
  for (const id of AGENT_IDS) {
    const meta = AGENT_REGISTRY[id];
    out[id] = {
      id,
      enabled: meta.default_enabled,
      status: 'offline', // offline | online | working | needs_login | rate_limited | dom_error
      status_message: 'Waiting for browser tab',
      runner_version: null,
      page_url: null,
      dom_ok: null,
      last_error: null,
      last_seen_at: null,
      last_kv_heartbeat_at: null,
      turns_completed: 0,
      turn_timestamps: [],
      sessions: {},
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
// Pure deterministic DAG validation, self-healing normalization, cycle detection, topological layering & scheduling

const MAX_TASKS_PER_GOAL = 35;
const LEASE_TIMEOUT_MS = 10 * 60 * 1000;

function validateDagTasks(rawTasks, enabledAgentIds = []) {
  if (!Array.isArray(rawTasks) || rawTasks.length < 1) {
    return { ok: false, error: 'Plan must contain at least 1 task in a "tasks" array.' };
  }
  if (rawTasks.length > MAX_TASKS_PER_GOAL) {
    return { ok: false, error: `Plan exceeds max ${MAX_TASKS_PER_GOAL} tasks.` };
  }

  const seenIds = new Set();
  const normalized = [];

  for (let i = 0; i < rawTasks.length; i++) {
    const t = rawTasks[i] || {};
    // Self-heal IDs with spaces or missing IDs instead of throwing away a good plan
    let id = String(t.id || t.task_id || `T${i + 1}`).trim().replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 24);
    if (!id) id = `T${i + 1}`;
    while (seenIds.has(id)) {
      id = `${id.slice(0, 20)}_${i + 1}`;
    }
    seenIds.add(id);

    const title = String(t.title || t.name || t.task || `Subtask ${id}`).trim();
    const description = String(t.description || t.instructions || t.details || title).trim();
    if (!title) {
      return { ok: false, error: `Task "${id}" must have a non-empty title.` };
    }

    const rawDeps = Array.isArray(t.depends_on)
      ? t.depends_on
      : (Array.isArray(t.dependencies) ? t.dependencies : (Array.isArray(t.prereqs) ? t.prereqs : []));
    const depends_on = [...new Set(rawDeps.map((d) => String(d || '').trim().replace(/[^A-Za-z0-9_-]/g, '_')).filter(Boolean))];

    let assigned = String(t.assigned_agent || t.agent || t.owner || t.assignee || 'any').toLowerCase().trim().replace(/^@/, '');
    if (!isAgentValid(assigned)) assigned = 'any';
    if (assigned !== 'any' && enabledAgentIds.length && !enabledAgentIds.includes(assigned)) {
      assigned = 'any';
    }

    const weightRaw = Number(t.weight);
    const weight = Number.isFinite(weightRaw) ? Math.max(1, Math.min(10, Math.round(weightRaw))) : 2;

    normalized.push({
      id,
      title,
      description,
      depends_on,
      assigned_agent: assigned,
      deliverable_type: String(t.deliverable_type || t.type || 'research').trim(),
      acceptance_criteria: String(t.acceptance_criteria || 'Clear, verifiable structured output with ELI5 summary').trim(),
      weight,
      status: t.status || 'pending',
      attempts: Number(t.attempts || 0),
      started_at: t.started_at || null,
      active_agent: t.active_agent || null,
      completed_at: t.completed_at || null,
      completed_by: t.completed_by || null,
      output: t.output || null,
      last_error: t.last_error || null,
    });
  }

  // Self-heal dangling/self dependencies instead of rejecting an otherwise valid AI plan
  for (const t of normalized) {
    t.depends_on = t.depends_on.filter((dep) => dep !== t.id && seenIds.has(dep));
  }

  const topo = computeTopologicalLayers(normalized);
  if (!topo.ok) return topo;

  const roots = normalized.filter((t) => t.depends_on.length === 0);
  if (!roots.length) {
    // Break tie deterministically by clearing deps on first task
    normalized[0].depends_on = [];
    const retryTopo = computeTopologicalLayers(normalized);
    if (!retryTopo.ok) return retryTopo;
    for (const t of normalized) t.layer = retryTopo.layers[t.id];
    return { ok: true, tasks: normalized, order: retryTopo.order, layers: retryTopo.layers };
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
        t.active_agent = null;
        t.last_error = `Lease timed out after ${Math.round(LEASE_TIMEOUT_MS / 60000)}m; returned to queue.`;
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

  // 1. Exact match for this agent (preferring tasks NOT just failed by this same agent if alternatives exist)
  const exactFresh = readyTasks.find((t) => t.assigned_agent === agentId && t.last_failed_by !== agentId);
  if (exactFresh) return exactFresh;
  const exact = readyTasks.find((t) => t.assigned_agent === agentId);
  if (exact) return exact;

  // 2. Unassigned ("any") tasks (avoiding repeating the exact agent that just failed it if another is ready)
  const anyFresh = readyTasks.find((t) => (!t.assigned_agent || t.assigned_agent === 'any') && t.last_failed_by !== agentId);
  if (anyFresh) return anyFresh;
  const anyTask = readyTasks.find((t) => !t.assigned_agent || t.assigned_agent === 'any');
  if (anyTask) return anyTask;

  // 3. Auto-fallback: if assigned agent is offline/rate-limited/disabled, OR if assigned agent just failed this task!
  if (routingPolicy === 'auto_fallback') {
    const fallback = readyTasks.find((t) => !isAgentOnline(agentsState[t.assigned_agent], nowMs) || t.last_failed_by === t.assigned_agent);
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
// Prompt builders (Consensus DAG + Live Group-Chat), 4-layer fault-tolerant JSON extractor & Markdown rescue

function buildPlanningPrompt(mission, enabledAgentIds) {
  const fleetLines = enabledAgentIds.map((id) => {
    const a = AGENT_REGISTRY[id];
    return `- "${id}" (${a.name}): ${a.role} — Best for: ${a.strengths}`;
  }).join('\n');

  const retryNote = mission.last_validation_error
    ? `\nPREVIOUS PLAN WAS REJECTED:\n${mission.last_validation_error}\nFix this exact issue and return ONLY valid JSON.\n`
    : '';

  return [
    'You are the Lead Moderator of a live collaborative multi-AI group chat (like a WhatsApp brainstorm room).',
    'Decompose the user goal into a crisp, multi-round Directed Acyclic Graph (DAG) where agents align first, propose ideas in parallel, actively debate each other, and lock in one ELI5 consensus blueprint.',
    '',
    `USER GOAL TITLE: ${mission.title}`,
    `USER GOAL OBJECTIVE:\n${mission.objective}`,
    mission.context ? `ADDITIONAL CONSTRAINTS / CONTEXT:\n${mission.context}` : '',
    '',
    'AVAILABLE ONLINE/ENABLED AGENTS (use ONLY these IDs, or "any"):',
    fleetLines,
    retryNote,
    'PLANNING RULES:',
    '1. Create 4 to 10 concrete, concise subtasks arranged in 3–4 rounds (avoid bloated plans!).',
    '2. Round 0 (depends_on: []): One fast Alignment task that defines shared terms, exact scope, and ELI5 framing so every agent interprets the goal the same way.',
    '3. Round 1: Parallel specialist brainstorm tasks (depends_on: ["T1"]) assigned across different available agents.',
    '4. Round 2: Live debate & red-team refinement round where agents critique each other\'s Round 1 ideas and resolve disagreements.',
    '5. Final Round: One synthesis task depending on all terminal branches that locks the final consensus + 5-part ELI5 summary.',
    '6. Keep every task focused so each AI replies cleanly in 1–2 minutes. Assign integer "weight" from 1 to 5.',
    '',
    'OUTPUT FORMAT (STRICT — NO EXTRA CHATTER OUTSIDE THE JSON BLOCK):',
    'Return ONLY a single valid ```json code block matching this exact schema:',
    '```json',
    JSON.stringify({
      plan_summary: '2-3 sentence overview of how the team will align, debate, and reach ELI5 consensus',
      tasks: [
        {
          id: 'T1',
          title: 'Align goal scope, definitions & ELI5 baseline',
          description: 'Define exact terms, success criteria, and what is in/out of scope so all peers share one consensus.',
          depends_on: [],
          assigned_agent: enabledAgentIds[0] || 'any',
          deliverable_type: 'alignment',
          acceptance_criteria: 'Shared scope, key terms, and ELI5 framing posted to group chat',
          weight: 2,
        },
      ],
    }, null, 2),
    '```',
  ].filter(Boolean).join('\n');
}

function buildFallbackGroupDag(mission, activeAgentIds = []) {
  const basePool = activeAgentIds.length ? [...activeAgentIds] : ['kimi', 'grok', 'venice'];
  const preferredLead = mission && mission.planner_agent && basePool.includes(mission.planner_agent)
    ? mission.planner_agent
    : basePool[0];
  const pool = [preferredLead, ...basePool.filter((id) => id !== preferredLead)];
  const lead = pool[0];
  const tasks = [];

  // Round 0: Goal Alignment & Shared Consensus Contract
  tasks.push({
    id: 'R0_ALIGN',
    title: 'Lock shared goal scope, terms & ELI5 framing',
    description: `Restate "${mission.title}" in crisp bullets: (1) exact problem to solve, (2) key terms defined simply, (3) what is IN scope vs OUT of scope, and (4) assign one distinct focus angle to each peer (${pool.map((x) => '@' + x).join(', ')}). Keep it tight so everyone starts on the exact same page!`,
    depends_on: [],
    assigned_agent: lead,
    deliverable_type: 'alignment',
    acceptance_criteria: 'Unambiguous scope, shared definitions, and ELI5 analogy posted to Live Group Chat.',
    weight: 2,
  });

  // Round 1: Parallel Specialist Proposals (1 per active agent)
  const r1Ids = [];
  pool.forEach((agentId, idx) => {
    const meta = AGENT_REGISTRY[agentId] || { role: 'Specialist', strengths: 'Analysis' };
    const id = `R1_${idx + 1}`;
    r1Ids.push(id);
    tasks.push({
      id,
      title: `${meta.name || agentId}: Specialist proposal & concrete ideas`,
      description: `Using R0_ALIGN's locked scope, contribute your strongest domain ideas as ${meta.role} (${meta.strengths}). Give concrete, actionable proposals (zero generic fluff), cite specifics, post 2-3 punchy bubbles to the Group Chat, and explain your main idea like I'm 5!`,
      depends_on: ['R0_ALIGN'],
      assigned_agent: agentId,
      deliverable_type: 'proposal',
      acceptance_criteria: 'Concrete specialist proposal + ELI5 story analogy + peer questions.',
      weight: 3,
    });
  });

  // Round 2: Live Cross-Examination & Idea Refinement (WhatsApp debate!)
  const r2Ids = [];
  const debaters = pool.length >= 2 ? pool : [lead];
  debaters.forEach((agentId, idx) => {
    const id = `R2_${idx + 1}`;
    r2Ids.push(id);
    const peers = pool.filter((p) => p !== agentId).map((p) => '@' + p).join(', ') || '@all';
    tasks.push({
      id,
      title: `${(AGENT_REGISTRY[agentId] && AGENT_REGISTRY[agentId].name) || agentId}: Live debate, critique & refine peers`,
      description: `Read EVERY peer's Round 1 chat bubbles (${peers}). Directly @mention your peers: (1) call out what you AGREE with and sharpen it, (2) challenge weak assumptions, blind spots, or over-complicated ideas, and (3) propose concrete upgrades so the group converges on a battle-tested design. Include a crisp ELI5 takeaway!`,
      depends_on: r1Ids,
      assigned_agent: agentId,
      deliverable_type: 'debate',
      acceptance_criteria: 'Direct peer @mentions with concrete critiques, merged upgrades, and ELI5 takeaway.',
      weight: 3,
    });
  });

  // Round 3: Final Consensus Lock & 5-Part ELI5 Master Blueprint
  const synthAgent = pool.includes('kimi') ? 'kimi' : (pool.includes('chatgpt') ? 'chatgpt' : lead);
  tasks.push({
    id: 'R3_FINAL',
    title: 'Final Human-Readable Consensus & 5-Part ELI5 Deliverable',
    description: 'Synthesize the entire Live Group Chat (R0 Alignment + R1 Proposals + R2 Debates + any human directives) into ONE crystal-clear, 100% HUMAN-READABLE blueprint spoken DIRECTLY to the owner ("you") with ZERO unexplained AI jargon. Every single finalized rule/idea in "detailed_markdown", "shared_facts", and "consensus_points" MUST be written in plain everyday English (like the school-dance guest-list analogy!). Structure "detailed_markdown" strictly in the 5-part ADHD/ELI5 format: 0. BASELINE CONCEPTS (define EVERY single technical term in 1 plain line!), 1. GOAL, 2. WHAT SHOULD HAPPEN (every finalized rule explained in plain English + everyday analogy), 3. WHAT SHOULD NOT HAPPEN (failure traps in plain English), 4. ELI5 (one vivid everyday story tying the whole system together!). Put technical schemas in "data_rows".',
    depends_on: r2Ids,
    assigned_agent: synthAgent,
    deliverable_type: 'final_report',
    acceptance_criteria: '100% human-readable 5-part ADHD/ELI5 blueprint with zero unexplained robot jargon, plus clean structured data_rows.',
    weight: 4,
  });

  return {
    plan_summary: `Auto-structured 4-round Live Group Discussion across ${pool.map((x) => '@' + x).join(', ')}: Alignment Lock (R0) → Parallel Proposals (R1) → Live Peer Debate (R2) → Final ELI5 Consensus Blueprint (R3).`,
    tasks,
  };
}

function buildExecutionPrompt(mission, task, agentId) {
  const agent = AGENT_REGISTRY[agentId] || { name: agentId, role: 'Workspace Agent', strengths: '' };
  const taskMap = new Map((mission.tasks || []).map((t) => [t.id, t]));

  const prereqBlocks = (task.depends_on || []).map((depId) => {
    const dep = taskMap.get(depId);
    if (!dep || !dep.output) return `- ${depId}: (no output recorded)`;
    const out = dep.output;
    const findings = Array.isArray(out.key_findings) ? out.key_findings.slice(0, 6).join('\n    * ') : '';
    const risks = Array.isArray(out.risks_or_gaps) ? out.risks_or_gaps.slice(0, 4).join('\n    * ') : '';
    return [
      `### Prerequisite ${dep.id}: ${dep.title} (by @${dep.completed_by || dep.assigned_agent})`,
      out.eli5_takeaway ? `ELI5: ${out.eli5_takeaway}` : '',
      `Summary: ${out.summary || ''}`,
      findings ? `Key Findings:\n    * ${findings}` : '',
      risks ? `Risks/Gaps:\n    * ${risks}` : '',
      Array.isArray(out.data_rows) && out.data_rows.length
        ? `Data Rows (${out.data_rows.length}): ${JSON.stringify(out.data_rows.slice(0, 8))}`
        : '',
    ].filter(Boolean).join('\n');
  });

  const bb = mission.blackboard || { facts: [], messages: [] };
  const consensus = mission.consensus_brief || { agreed: [], open_debates: [] };

  const consensusBlock = (consensus.agreed && consensus.agreed.length) || (consensus.open_debates && consensus.open_debates.length)
    ? [
        'PINNED TEAM CONSENSUS BRIEF (STAY ALIGNED WITH THIS!):',
        consensus.agreed && consensus.agreed.length
          ? 'Agreed so far:\n' + consensus.agreed.slice(-10).map((x) => `  ✓ ${x}`).join('\n')
          : '',
        consensus.open_debates && consensus.open_debates.length
          ? 'Open debates to resolve:\n' + consensus.open_debates.slice(-6).map((x) => `  ? ${x}`).join('\n')
          : '',
      ].filter(Boolean).join('\n')
    : '';

  const recentFacts = (bb.facts || []).slice(-12)
    .map((f) => `- [@${f.by_agent}/${f.task_id}] (${f.confidence || 80}%): ${f.fact}`)
    .join('\n');

  // FULL Group Chat transcript (WhatsApp style — everyone sees everyone's messages!)
  const fullGroupChat = (bb.messages || []).slice(-18)
    .map((m) => {
      const eli5Part = m.eli5_takeaway ? ` [ELI5: ${m.eli5_takeaway}]` : '';
      return `- @${m.from_agent} → @${m.to_agent} (${m.type || 'chat'}, ${m.task_id || 'group'}): ${m.message}${eli5Part}`;
    })
    .join('\n');

  const downstreamTasks = (mission.tasks || [])
    .filter((t) => (t.depends_on || []).includes(task.id))
    .map((t) => `- ${t.id} ("${t.title}", @${t.assigned_agent})`)
    .join('\n');

  const retryNote = task.last_error
    ? `\nPREVIOUS ATTEMPT FAILED: ${task.last_error}\nFix this by returning clean, valid JSON inside a single \`\`\`json code block (escape all quotes & newlines inside strings!).\n`
    : '';

  return [
    `You are @${agentId} (${agent.name} — ${agent.role}) inside a LIVE multi-AI WhatsApp-style group workspace.`,
    `Your specialty: ${agent.strengths}`,
    '',
    `OVERALL GOAL: ${mission.title}`,
    `GOAL OBJECTIVE: ${mission.objective}`,
    mission.context ? `CONSTRAINTS: ${mission.context}` : '',
    '',
    consensusBlock,
    `YOUR CURRENT TURN: [${task.id}] ${task.title}`,
    `INSTRUCTIONS: ${task.description}`,
    `ACCEPTANCE CRITERIA: ${task.acceptance_criteria}`,
    '',
    prereqBlocks.length
      ? `COMPLETED PREREQUISITE INPUTS:\n${prereqBlocks.join('\n\n')}`
      : 'COMPLETED PREREQUISITE INPUTS: None (opening turn).',
    '',
    fullGroupChat ? `LIVE GROUP CHAT HISTORY (READ ALL PEERS BEFORE REPLYING!):\n${fullGroupChat}` : '',
    recentFacts ? `SHARED WORKSPACE FACTS:\n${recentFacts}` : '',
    downstreamTasks ? `NEXT TURNS WAITING ON YOU:\n${downstreamTasks}` : '',
    retryNote,
    'LIVE GROUP COLLABORATION & HUMAN-READABILITY RULES (CRITICAL!):',
    '1. Read the Pinned Consensus Brief and Live Group Chat carefully so you stay aligned and build on peers (never repeat solved work!).',
    '2. SEPARATE AI-TALK FROM HUMAN-TALK:',
    '   - Inside "group_reply" (peer-to-peer chat), technical shorthand with @peers is totally fine.',
    '   - Inside "consensus_points", "shared_facts" (Shared Verified Facts), "eli5_takeaway", AND "detailed_markdown" (Final Deliverable): ZERO ROBOT-SPEAK! Every single point MUST be instantly readable by a human with zero context using plain everyday analogies.',
    '   --- BAD (ROBOT-SPEAK — NEVER WRITE THIS IN shared_facts / consensus_points / detailed_markdown!) ---',
    '   "Grey-band peer gate is order-dependent unless the matcher runs two passes: pass 1 assigns WHOLE roles only, pass 2 evaluates grey against pass-1."',
    '   --- GOOD (OWNER-APPROVED HUMAN STYLE — COPY THIS VOICE!) ---',
    '   "School-dance guest-list rule: First let in companies with a full ticket (40%+ revenue), and ONLY AFTER everyone is inside check plus-ones (15–40%). That way the answer never changes depending on who walked up first!"',
    '   --- GOOD 5-PART ADHD / ELI5 FORMAT FOR detailed_markdown ---',
    '   0. BASELINE CONCEPTS:',
    '      • Full Ticket (WHOLE): A company making 40%+ of its money from the exact thing in the news.',
    '      • Plus-One (Grey/SLICE): A company with only a small slice of its money in the news — never allowed in alone.',
    '   1. GOAL: Match any breaking headline to the exact stocks that win or lose — with zero guessing.',
    '   2. WHAT SHOULD HAPPEN: Two-pass check — full-ticket stocks first, plus-ones second, every card auto-expiring like a milk carton when a fresh filing drops.',
    '   3. WHAT SHOULD NOT HAPPEN: Deciding on a plus-one halfway through the list, or trading off an old card after the company already filed a new quarterly report.',
    '   4. ELI5: Picture a school dance where door staff check full tickets first and plus-ones second — same guest list, same rule, same answer every single time!',
    '   --- END EXAMPLE ---',
    '3. Write "group_reply": 1–3 lively, direct chat bubbles addressing peers ("@kimi", "@grok", "@venice", "@gemini", "@chatgpt", or "@all") — agree, critique, ask sharp questions, or refine their idea!',
    '4. Update "consensus_points" and "shared_facts" in 100% PLAIN HUMAN ENGLISH (no raw enum jargon without a 3-word everyday translation!) and list "open_disagreements" simply.',
    '5. Keep your JSON compact and valid — escape newlines as \\n and avoid raw double quotes inside strings!',
    '',
    'OUTPUT FORMAT (STRICT — RETURN ONLY THIS SINGLE ```json CODE BLOCK):',
    '```json',
    JSON.stringify({
      status: 'done',
      eli5_takeaway: 'Plain-English 5-year-old story analogy explaining your key insight in 2-3 sentences',
      summary: 'Concise 3-4 sentence executive summary for peers and Google Sheets',
      key_findings: ['Specific concrete point 1', 'Specific concrete point 2'],
      consensus_points: ['Agreed rule or decision 1'],
      open_disagreements: ['Unresolved debate for peers to settle (or empty list)'],
      group_reply: [
        { to_agent: 'all', type: 'debate', message: 'Direct conversational message reacting to peers and pushing the idea forward' },
      ],
      shared_facts: [{ fact: 'High-signal verified fact for the shared blackboard', confidence: 85 }],
      data_rows: [
        { entity: 'Item/Field', category: 'Category', metric: 'Metric', value: 'Value', notes: 'Why it matters', source: 'Reference' },
      ],
      risks_or_gaps: ['Key risk or blind spot'],
      confidence: 85,
      sources: ['Source or peer task ID'],
      detailed_markdown: '0. BASELINE CONCEPTS:\\n- ...\\n1. GOAL:\\n- ...\\n2. WHAT SHOULD HAPPEN:\\n- ...\\n3. WHAT SHOULD NOT HAPPEN:\\n- ...\\n4. ELI5:\\n- Everyday analogy...',
    }, null, 2),
    '```',
  ].filter(Boolean).join('\n');
}

function buildExplainerPrompt(mission, question, agentId = 'venice') {
  const bb = mission.blackboard || { facts: [], messages: [] };
  const consensus = mission.consensus_brief || { agreed: [], open_debates: [] };
  const chat = (mission.explainer_chat && Array.isArray(mission.explainer_chat.messages))
    ? mission.explainer_chat.messages
    : [];

  const agreedBlock = (consensus.agreed || []).slice(-12).map((x) => `- ${x}`).join('\n');
  const debateBlock = (consensus.open_debates || []).slice(-8).map((x) => `- ${x}`).join('\n');
  const factsBlock = (bb.facts || []).slice(-15).map((f) => `- [@${f.by_agent}/${f.task_id}] ${f.fact}`).join('\n');
  const groupBlock = (bb.messages || []).slice(-10)
    .map((m) => `- @${m.from_agent} → @${m.to_agent} (${m.task_id || 'group'}): ${m.message}`)
    .join('\n');
  const taskSummaryBlock = (mission.tasks || [])
    .map((t) => `- [${t.id}] ${t.title}: ${t.status}${t.completed_by ? ` (by @${t.completed_by})` : ''}`)
    .join('\n');

  // Exclude the very last user message if it duplicates `question`, keep prior turns for multi-turn continuity
  const priorTurns = chat.slice(0, -1).slice(-10)
    .map((m) => `${m.role === 'user' ? 'OWNER' : '@' + agentId.toUpperCase()}: ${m.text}`)
    .join('\n\n');

  return [
    `You are @${agentId} (Venice AI), acting as the owner's personal LIVE EXPLAINER directly inside AI Mission Control.`,
    'You are having a normal, direct 1-on-1 conversation with the human owner who is looking at this Mission Control page right now.',
    '',
    '=== LIVE WORKSPACE CONTEXT (WHAT IS HAPPENING ON THIS PAGE) ===',
    `GOAL TITLE: ${mission.title || 'No active goal'}`,
    `STATUS: ${(mission.status || 'idle').toUpperCase()} (${mission.progress ? `${mission.progress.done}/${mission.progress.total} turns, ${mission.progress.weighted_percent}%` : '0%'})`,
    mission.objective ? `GOAL OBJECTIVE: ${mission.objective.slice(0, 1200)}` : '',
    taskSummaryBlock ? `CURRENT TURNS:\n${taskSummaryBlock}` : '',
    agreedBlock ? `PINNED TEAM CONSENSUS:\n${agreedBlock}` : '',
    debateBlock ? `OPEN DEBATES:\n${debateBlock}` : '',
    factsBlock ? `SHARED VERIFIED FACTS:\n${factsBlock}` : '',
    groupBlock ? `RECENT GROUP CHAT MESSAGES:\n${groupBlock}` : '',
    mission.final_deliverable ? `FINAL DELIVERABLE:\n${String(mission.final_deliverable).slice(0, 6000)}` : '',
    '',
    priorTurns ? `=== YOUR PREVIOUS 1-ON-1 CHAT WITH THE OWNER ===\n${priorTurns}\n` : '',
    `=== OWNER'S NEW MESSAGE TO YOU ===\n${question}`,
    '',
    'HOW TO REPLY (IMPORTANT!):',
    '1. Reply in NORMAL, CONVERSATIONAL PLAIN ENGLISH — do NOT wrap your answer in JSON or code blocks!',
    '2. ZERO robot-speak or unexplained jargon! Define any technical term simply on the spot.',
    '3. Whenever explaining a concept, consensus, or walkthrough, use the owner\'s ADHD-friendly 5-part format with short scannable bullets:',
    '   0. BASELINE CONCEPTS (define every technical term in 1 plain line)',
    '   1. GOAL (why this exists in real life)',
    '   2. WHAT SHOULD HAPPEN (normal correct behavior)',
    '   3. WHAT SHOULD NOT HAPPEN (failure traps)',
    '   4. ELI5 (a vivid everyday story analogy like a school dance, Pokémon cards, or a lemonade stand — NOT a textbook summary!)',
    '4. For quick conversational follow-ups, answer directly and warmly while keeping bullets short and crystal-clear.',
  ].filter(Boolean).join('\n');
}

// --- 4-Layer Indestructible JSON Repair & Extraction Engine ---

function repairJsonString(raw) {
  let str = String(raw || '')
    .replace(/^\uFEFF/, '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    // Replace curly/smart quotes with straight quotes
    .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
    .replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'");

  // Single-pass state machine: escape literal newlines/tabs in strings, strip // line comments outside strings, track open brackets
  let out = '';
  let inStr = false;
  let esc = false;
  const stack = [];

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    const next = str[i + 1];

    if (esc) {
      // Fix invalid JSON escape sequences like \' or \a -> keep character safely
      if ('"\\/bfnrtu'.includes(ch)) {
        out += ch;
      } else {
        out = out.slice(0, -1) + ch;
      }
      esc = false;
      continue;
    }

    if (inStr) {
      if (ch === '\\') { out += ch; esc = true; continue; }
      if (ch === '"') { inStr = false; out += ch; continue; }
      if (ch === '\n') { out += '\\n'; continue; }
      if (ch === '\r') { continue; }
      if (ch === '\t') { out += '\\t'; continue; }
      // Strip raw control chars < 0x20
      if (ch.charCodeAt(0) < 32) { continue; }
      out += ch;
      continue;
    }

    // Outside string: strip // single-line comments & /* ... */ comments
    if (ch === '/' && next === '/') {
      while (i < str.length && str[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < str.length - 1 && !(str[i] === '*' && str[i + 1] === '/')) i++;
      i++;
      continue;
    }

    if (ch === '"') {
      inStr = true;
      out += ch;
      continue;
    }

    if (ch === '{' || ch === '[') stack.push(ch);
    else if (ch === '}' && stack[stack.length - 1] === '{') stack.pop();
    else if (ch === ']' && stack[stack.length - 1] === '[') stack.pop();

    out += ch;
  }

  // Auto-close truncated JSON if AI hit output limit mid-response
  if (inStr) out += '"';
  out = out.replace(/,\s*([}\]])/g, '$1').replace(/,\s*$/, '');
  while (stack.length) {
    const opener = stack.pop();
    out += opener === '{' ? '}' : ']';
  }
  return out.replace(/,\s*([}\]])/g, '$1');
}

function findBalancedObjects(text) {
  const found = [];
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
        found.push(text.slice(startIdx, i + 1));
        startIdx = -1;
      }
    }
  }
  return found;
}

function extractJsonPayload(rawText, codeBlocks = []) {
  const text = String(rawText || '').trim();
  const blocks = Array.isArray(codeBlocks) ? codeBlocks.filter((b) => typeof b === 'string' && b.trim()) : [];
  if (!text && !blocks.length) return { ok: false, error: 'Empty response from agent.' };

  const candidates = [];

  // 1. Clean <pre><code> blocks extracted directly from DOM (zero UI chrome!) — last first
  for (let i = blocks.length - 1; i >= 0; i--) {
    candidates.push(blocks[i]);
  }

  // 2. Explicit <MISSION_JSON>...</MISSION_JSON> tags (backwards compatible, last first)
  const tagMatches = [...text.matchAll(/<MISSION_JSON>\s*([\s\S]*?)\s*<\/MISSION_JSON>/gi)];
  for (let i = tagMatches.length - 1; i >= 0; i--) {
    candidates.push(tagMatches[i][1]);
  }

  // 3. Markdown ```json ... ``` fenced blocks (last first)
  const fenceMatches = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)\s*```/gi)];
  for (let i = fenceMatches.length - 1; i >= 0; i--) {
    candidates.push(fenceMatches[i][1]);
  }

  // 4. Balanced top-level {...} objects (last first — survives "json Copy {...} Note: {x}")
  const balanced = findBalancedObjects(text);
  for (let i = balanced.length - 1; i >= 0; i--) {
    candidates.push(balanced[i]);
  }

  // 5. Raw text & outermost {...} slice (handles truncated JSON missing closing brace!)
  candidates.push(text);
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace !== -1) {
    if (lastBrace > firstBrace) candidates.push(text.slice(firstBrace, lastBrace + 1));
    candidates.push(text.slice(firstBrace));
  }

  for (const cand of candidates) {
    const cleaned = String(cand || '')
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '')
      .replace(/^json\s*\n\s*copy(?:\s+code)?\s*\n/i, '')
      .trim();
    if (!cleaned || !cleaned.includes('{')) continue;

    for (const attempt of [cleaned, repairJsonString(cleaned)]) {
      try {
        const parsed = JSON.parse(attempt);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return { ok: true, data: parsed };
        }
      } catch (_) {
        // try next candidate
      }
    }
  }

  return { ok: false, error: 'Could not parse valid JSON from agent response. Wrap JSON in a ```json code block.' };
}

function normalizePlanData(data) {
  if (!data || typeof data !== 'object') return { plan_summary: '', tasks: [] };
  const rawTasks = data.tasks || data.subtasks || data.steps || data.plan || data.dag || [];
  const summary = data.plan_summary || data.summary || data.strategy || data.overview || '';
  return {
    plan_summary: String(summary || '').trim(),
    tasks: Array.isArray(rawTasks) ? rawTasks : [],
  };
}

function normalizeExecutionData(data) {
  if (!data || typeof data !== 'object') return {};
  const summary = data.summary || data.executive_summary || data.tldr || data.answer || data.response || '';
  const eli5 = data.eli5_takeaway || data.eli5 || data.simple_explanation || data.eli5_summary || '';
  const detailed = data.detailed_markdown || data.details || data.analysis || data.content || data.markdown || '';
  const rawMsgs = data.group_reply || data.handoff_messages || data.messages || data.chat_messages || data.group_messages || [];
  const rawFacts = data.shared_facts || data.facts || data.key_facts || [];
  const rawFindings = data.key_findings || data.findings || data.highlights || data.bullets || [];
  const rawConsensus = data.consensus_points || data.agreed || data.agreements || [];
  const rawDisagreements = data.open_disagreements || data.disagreements || data.open_questions || [];

  return {
    status: data.status || 'done',
    reason: data.reason || '',
    prerequisites: Array.isArray(data.prerequisites) ? data.prerequisites : [],
    eli5_takeaway: String(eli5 || '').trim(),
    summary: String(summary || '').trim(),
    key_findings: Array.isArray(rawFindings) ? rawFindings.map((x) => typeof x === 'string' ? x : JSON.stringify(x)).filter(Boolean) : [],
    consensus_points: Array.isArray(rawConsensus) ? rawConsensus.map(String).filter(Boolean) : [],
    open_disagreements: Array.isArray(rawDisagreements) ? rawDisagreements.map(String).filter(Boolean) : [],
    handoff_messages: Array.isArray(rawMsgs)
      ? rawMsgs.map((m) => typeof m === 'string'
          ? { to_agent: 'all', type: 'chat', message: m }
          : {
              to_agent: String(m?.to_agent || m?.to || 'all').toLowerCase().replace(/^@/, ''),
              type: String(m?.type || 'chat'),
              message: String(m?.message || m?.text || m?.content || '').trim(),
            }).filter((m) => m.message)
      : [],
    shared_facts: Array.isArray(rawFacts) ? rawFacts : [],
    data_rows: Array.isArray(data.data_rows) ? data.data_rows : [],
    risks_or_gaps: Array.isArray(data.risks_or_gaps) ? data.risks_or_gaps.map(String).filter(Boolean) : [],
    confidence: Number.isFinite(Number(data.confidence)) ? Number(data.confidence) : 80,
    sources: Array.isArray(data.sources) ? data.sources.map(String).filter(Boolean) : [],
    detailed_markdown: String(detailed || '').trim(),
    format_rescued: Boolean(data.format_rescued),
  };
}

function isNonAnswerStub(rawText) {
  const s = String(rawText || '').trim();
  if (s.length < 120) return true;
  if (/^(thinking|reasoning|searching|generating|loading|please wait|analyzing|thought for \d)/i.test(s) && s.length < 240) {
    return true;
  }
  if (/^(error|something went wrong|network error|too many requests|rate limit|verify you are human)/i.test(s) && s.length < 300) {
    return true;
  }
  return false;
}

// Layer 4 Rescue: Convert substantive plain-Markdown replies into valid structured output so NO good AI idea is ever lost!
function rescueMarkdownAsExecution(rawText, agentId, task) {
  const text = String(rawText || '').trim();
  if (isNonAnswerStub(text)) return null;

  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const bullets = lines
    .filter((l) => /^([-*•]|\d+[.)])\s+/.test(l))
    .map((l) => l.replace(/^([-*•]|\d+[.)])\s+/, '').trim())
    .filter((l) => l.length > 10)
    .slice(0, 8);

  // Try to locate an ELI5 section inside the prose
  let eli5 = '';
  const eli5Match = text.match(/(?:4\.\s*ELI5|ELI5)[:\s-]*([\s\S]{20,450}?)(?:\n\n|\n#|$)/i);
  if (eli5Match) {
    eli5 = eli5Match[1].replace(/\s+/g, ' ').trim().slice(0, 340);
  }

  // First meaningful paragraph for summary
  const paragraphs = text.split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim()).filter((p) => p.length > 30);
  const summary = (paragraphs[0] || text.slice(0, 380)).slice(0, 420);
  if (!eli5) eli5 = summary.slice(0, 260);

  // Detect any @peer mentions to route conversational bubbles
  const mentionMatches = [...text.matchAll(/@(kimi|grok|venice|gemini|chatgpt|all)\b/gi)].map((m) => m[1].toLowerCase());
  const target = mentionMatches.find((m) => m !== agentId) || 'all';

  return normalizeExecutionData({
    status: 'done',
    eli5_takeaway: eli5,
    summary,
    key_findings: bullets.length ? bullets : [summary.slice(0, 180)],
    consensus_points: [],
    open_disagreements: [],
    group_reply: [
      {
        to_agent: target,
        type: 'chat',
        message: summary.slice(0, 380),
      },
    ],
    shared_facts: bullets.slice(0, 3).map((b) => ({ fact: b.slice(0, 220), confidence: 75 })),
    data_rows: [],
    risks_or_gaps: ['Auto-rescued from plain Markdown response (agent omitted JSON wrapper).'],
    confidence: 75,
    sources: [`@${agentId} (${task ? task.id : 'turn'})`],
    detailed_markdown: text.slice(0, 12000),
    format_rescued: true,
  });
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
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'follow',
      signal: controller ? controller.signal : undefined,
    });
    if (timer) clearTimeout(timer);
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
  const header = ['Goal ID', 'Task ID', 'Task Title', 'Agent', 'Depends On', 'Status', 'Confidence', 'ELI5 Takeaway', 'Summary', 'Key Findings', 'Risks / Gaps', 'Sources'];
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
      out.eli5_takeaway || '',
      out.summary || '',
      Array.isArray(out.key_findings) ? out.key_findings.join(' | ') : '',
      Array.isArray(out.risks_or_gaps) ? out.risks_or_gaps.join(' | ') : '',
      Array.isArray(out.sources) ? out.sources.join(' | ') : '',
    ].map(csvCell).join(','));
  }
  return lines.join('\r\n');
}

// --- index.js ---
// AI Mission Control — Multi-Agent Cloudflare Worker Hub (v2.0.0 Live Group-Chat & Self-Healing Edition)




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

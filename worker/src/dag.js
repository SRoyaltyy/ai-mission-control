// Pure deterministic DAG validation, self-healing normalization, cycle detection, topological layering & scheduling
import { isAgentValid, isAgentOnline } from './agents.js';

export const MAX_TASKS_PER_GOAL = 35;
export const LEASE_TIMEOUT_MS = 10 * 60 * 1000;

export function validateDagTasks(rawTasks, enabledAgentIds = []) {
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

export function computeTopologicalLayers(tasks) {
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

export function isTaskReady(task, taskMap) {
  if (task.status !== 'pending') return false;
  return task.depends_on.every((depId) => {
    const dep = taskMap.get(depId);
    return dep && dep.status === 'done';
  });
}

export function releaseStaleLeases(tasks, nowMs = Date.now()) {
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

export function computeProgress(tasks = []) {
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

export function pickNextTaskForAgent(tasks, agentId, agentsState, routingPolicy = 'auto_fallback', nowMs = Date.now()) {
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

export function injectPrerequisites(tasks, targetTaskId, newPrereqs, enabledAgentIds = []) {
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

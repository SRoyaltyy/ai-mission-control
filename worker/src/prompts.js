// Prompt builders (DAG planner + multi-agent execution) and fault-tolerant JSON extractor
import { AGENT_REGISTRY } from './agents.js';

export function buildPlanningPrompt(mission, enabledAgentIds) {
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

export function buildExecutionPrompt(mission, task, agentId) {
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

export function extractJsonPayload(rawText) {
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

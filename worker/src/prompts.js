// Prompt builders (Consensus DAG + Live Group-Chat), 4-layer fault-tolerant JSON extractor & Markdown rescue
import { AGENT_REGISTRY } from './agents.js';

export function buildPlanningPrompt(mission, enabledAgentIds) {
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

export function buildFallbackGroupDag(mission, activeAgentIds = []) {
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

export function buildExecutionPrompt(mission, task, agentId) {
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

export function buildExplainerPrompt(mission, question, agentId = 'venice') {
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

export function repairJsonString(raw) {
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

export function extractJsonPayload(rawText, codeBlocks = []) {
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

export function normalizePlanData(data) {
  if (!data || typeof data !== 'object') return { plan_summary: '', tasks: [] };
  const rawTasks = data.tasks || data.subtasks || data.steps || data.plan || data.dag || [];
  const summary = data.plan_summary || data.summary || data.strategy || data.overview || '';
  return {
    plan_summary: String(summary || '').trim(),
    tasks: Array.isArray(rawTasks) ? rawTasks : [],
  };
}

export function normalizeExecutionData(data) {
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

export function isNonAnswerStub(rawText) {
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
export function rescueMarkdownAsExecution(rawText, agentId, task) {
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

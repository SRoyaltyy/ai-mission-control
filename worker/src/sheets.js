// Google Sheets Apps Script Webhook client & CSV export generator

export async function pushToSheets(env, payload) {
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

export function buildTaskSheetPayload(mission, task, newMessages = []) {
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

export function buildGoalSheetPayload(mission, event = 'goal_updated') {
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

export function buildResyncSheetPayload(mission) {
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

export function missionToCsv(mission) {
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

/**
 * AI Mission Control — Multi-Agent Google Apps Script Web App Sink
 *
 * Bind this script to your Google Sheet (ID: 1rCSBt3ZbdNnnKY7EXey5pRSdePS6OMULVuf03ftzslc):
 *   1. Open the Sheet -> Extensions -> Apps Script
 *   2. Paste this entire file into Code.gs and Save
 *   3. Project Settings -> Script Properties -> Add property:
 *        WEBHOOK_SECRET = <same random string as Cloudflare Worker SHEETS_WEBHOOK_SECRET>
 *   4. Deploy -> New deployment -> Web app:
 *        Execute as: Me
 *        Who has access: Anyone
 *   5. Paste the Web App URL into Cloudflare Worker secret SHEETS_WEBHOOK_URL.
 */

const SHEET_NAMES = {
  TASK_PROGRESS: 'Task_Progress',
  EXTRACTED_DATA: 'Extracted_Data',
  GOALS_LOG: 'Goals_Log',
  AGENT_MESSAGES: 'Agent_Messages',
};

function doGet() {
  return jsonResponse({ ok: true, service: 'ai-mission-control-sheets-sink' });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    const body = JSON.parse(e.postData && e.postData.contents ? e.postData.contents : '{}');
    const expectedSecret = PropertiesService.getScriptProperties().getProperty('WEBHOOK_SECRET') || '';

    if (expectedSecret && body.secret !== expectedSecret) {
      return jsonResponse({ ok: false, error: 'unauthorized' });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    ensureTabs_(ss);

    const eventType = body.event || 'task_completed';
    let rowsWritten = 0;

    if (eventType === 'task_completed') {
      rowsWritten += appendTaskRow_(ss, body);
      rowsWritten += appendDataRows_(ss, body);
      rowsWritten += appendMessages_(ss, body.messages || [], body.goal_id, body.task ? body.task.id : '');
      upsertGoalRow_(ss, body);
    } else if (eventType === 'goal_updated' || eventType === 'goal_completed') {
      upsertGoalRow_(ss, body);
      rowsWritten += 1;
    } else if (eventType === 'message_posted') {
      rowsWritten += appendMessages_(ss, body.messages || [], body.goal_id, body.task_id || '');
    } else if (eventType === 'resync_all') {
      const tasks = Array.isArray(body.tasks) ? body.tasks : [];
      const existingKeys = getExistingTaskKeys_(ss);
      for (let i = 0; i < tasks.length; i++) {
        const t = tasks[i];
        const key = `${body.goal_id || ''}::${t.id || ''}`;
        if (!existingKeys[key] && t.status === 'done') {
          const singlePayload = {
            timestamp: t.completed_at || body.timestamp,
            goal_id: body.goal_id,
            goal_title: body.goal_title,
            planner_agent: body.planner_agent,
            goal_status: body.goal_status,
            progress_percent: body.progress_percent,
            total_tasks: body.total_tasks,
            completed_tasks: body.completed_tasks,
            plan_summary: body.plan_summary,
            final_deliverable: body.final_deliverable,
            task: t,
          };
          rowsWritten += appendTaskRow_(ss, singlePayload);
          rowsWritten += appendDataRows_(ss, singlePayload);
          existingKeys[key] = true;
        }
      }
      if (Array.isArray(body.messages) && body.messages.length) {
        const existingMsgs = getExistingMessageKeys_(ss);
        const freshMsgs = body.messages.filter(function (m) {
          const k = `${body.goal_id || ''}::${m.timestamp || ''}::${m.from_agent || ''}::${String(m.message || '').slice(0, 40)}`;
          return !existingMsgs[k];
        });
        rowsWritten += appendMessages_(ss, freshMsgs, body.goal_id, '');
      }
      upsertGoalRow_(ss, body);
    }

    return jsonResponse({ ok: true, event: eventType, rows_written: rowsWritten });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function ensureTabs_(ss) {
  const specs = [
    {
      name: SHEET_NAMES.TASK_PROGRESS,
      headers: [
        'Timestamp', 'Goal ID', 'Goal Title', 'Task ID', 'Task Title', 'Agent',
        'Depends On', 'Status', 'Progress %', 'Confidence', 'Summary',
        'Key Findings', 'Handoff Notes', 'Risks / Gaps', 'Sources', 'Detailed Notes',
      ],
    },
    {
      name: SHEET_NAMES.EXTRACTED_DATA,
      headers: [
        'Timestamp', 'Goal ID', 'Task ID', 'Agent', 'Entity / Topic', 'Category',
        'Metric / Field', 'Value', 'Notes', 'Source',
      ],
    },
    {
      name: SHEET_NAMES.GOALS_LOG,
      headers: [
        'Timestamp', 'Goal ID', 'Goal Title', 'Planner Agent', 'Status', 'Progress %',
        'Total Tasks', 'Completed Tasks', 'Plan Summary', 'Final Deliverable',
      ],
    },
    {
      name: SHEET_NAMES.AGENT_MESSAGES,
      headers: [
        'Timestamp', 'Goal ID', 'Task ID', 'From Agent', 'To Agent',
        'Type', 'Message', 'Referenced Facts',
      ],
    },
  ];

  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];
    let sheet = ss.getSheetByName(spec.name);
    if (!sheet) sheet = ss.insertSheet(spec.name);
    if (sheet.getLastRow() === 0) {
      sheet.appendRow(spec.headers);
      sheet.setFrozenRows(1);
    }
  }
}

function appendTaskRow_(ss, body) {
  const sheet = ss.getSheetByName(SHEET_NAMES.TASK_PROGRESS);
  const t = body.task || {};
  const out = t.output || {};
  const ts = body.timestamp || new Date().toISOString();
  const handoffText = Array.isArray(out.handoff_messages)
    ? out.handoff_messages.map(function (m) { return `@${m.to_agent || 'all'}: ${m.message || ''}`; }).join('\n')
    : '';

  const row = [
    ts,
    body.goal_id || '',
    body.goal_title || '',
    t.id || '',
    t.title || '',
    t.completed_by || t.assigned_agent || '',
    Array.isArray(t.depends_on) ? t.depends_on.join(', ') : '',
    t.status || 'done',
    body.progress_percent != null ? `${body.progress_percent}%` : '',
    out.confidence != null ? out.confidence : '',
    truncate_(out.summary || '', 45000),
    truncate_(formatList_(out.key_findings), 45000),
    truncate_(handoffText, 20000),
    truncate_(formatList_(out.risks_or_gaps), 45000),
    truncate_(formatList_(out.sources), 45000),
    truncate_(out.detailed_markdown || '', 45000),
  ];

  sheet.appendRow(row);
  return 1;
}

function appendDataRows_(ss, body) {
  const sheet = ss.getSheetByName(SHEET_NAMES.EXTRACTED_DATA);
  const t = body.task || {};
  const out = t.output || {};
  const rows = Array.isArray(out.data_rows) ? out.data_rows : [];
  if (!rows.length) return 0;

  const ts = body.timestamp || new Date().toISOString();
  const agent = t.completed_by || t.assigned_agent || '';
  const matrix = rows.map(function (r) {
    return [
      ts,
      body.goal_id || '',
      t.id || '',
      agent,
      str_(r.entity || r.topic || r.item || ''),
      str_(r.category || ''),
      str_(r.metric || r.field || r.key || ''),
      str_(r.value != null ? r.value : ''),
      truncate_(str_(r.notes || ''), 10000),
      str_(r.source || ''),
    ];
  });

  const startRow = sheet.getLastRow() + 1;
  sheet.getRange(startRow, 1, matrix.length, matrix[0].length).setValues(matrix);
  return matrix.length;
}

function appendMessages_(ss, messages, goalId, defaultTaskId) {
  if (!Array.isArray(messages) || !messages.length) return 0;
  const sheet = ss.getSheetByName(SHEET_NAMES.AGENT_MESSAGES);
  const matrix = messages.map(function (m) {
    return [
      m.timestamp || new Date().toISOString(),
      goalId || '',
      m.task_id || defaultTaskId || '',
      str_(m.from_agent || ''),
      str_(m.to_agent || 'all'),
      str_(m.type || 'handoff'),
      truncate_(str_(m.message || ''), 20000),
      truncate_(formatList_(m.referenced_facts), 10000),
    ];
  });

  const startRow = sheet.getLastRow() + 1;
  sheet.getRange(startRow, 1, matrix.length, matrix[0].length).setValues(matrix);
  return matrix.length;
}

function upsertGoalRow_(ss, body) {
  const sheet = ss.getSheetByName(SHEET_NAMES.GOALS_LOG);
  const goalId = body.goal_id || '';
  if (!goalId) return;

  const ts = body.timestamp || new Date().toISOString();
  const values = [
    ts,
    goalId,
    body.goal_title || '',
    body.planner_agent || '',
    body.goal_status || '',
    body.progress_percent != null ? `${body.progress_percent}%` : '',
    body.total_tasks != null ? body.total_tasks : '',
    body.completed_tasks != null ? body.completed_tasks : '',
    truncate_(body.plan_summary || '', 45000),
    truncate_(body.final_deliverable || '', 45000),
  ];

  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    const ids = sheet.getRange(2, 2, lastRow - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === String(goalId)) {
        sheet.getRange(i + 2, 1, 1, values.length).setValues([values]);
        return;
      }
    }
  }
  sheet.appendRow(values);
}

function getExistingTaskKeys_(ss) {
  const sheet = ss.getSheetByName(SHEET_NAMES.TASK_PROGRESS);
  const map = {};
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return map;
  const rows = sheet.getRange(2, 2, lastRow - 1, 3).getValues();
  for (let i = 0; i < rows.length; i++) {
    map[`${rows[i][0]}::${rows[i][2]}`] = true;
  }
  return map;
}

function getExistingMessageKeys_(ss) {
  const sheet = ss.getSheetByName(SHEET_NAMES.AGENT_MESSAGES);
  const map = {};
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return map;
  const rows = sheet.getRange(2, 1, lastRow - 1, 7).getValues();
  for (let i = 0; i < rows.length; i++) {
    map[`${rows[i][1]}::${rows[i][0]}::${rows[i][3]}::${String(rows[i][6] || '').slice(0, 40)}`] = true;
  }
  return map;
}

function formatList_(arr) {
  if (!arr) return '';
  if (typeof arr === 'string') return arr;
  if (!Array.isArray(arr)) return String(arr);
  return arr.map(function (item) {
    return '• ' + (typeof item === 'string' ? item : JSON.stringify(item));
  }).join('\n');
}

function str_(v) { return v == null ? '' : String(v); }

function truncate_(s, maxLen) {
  const text = str_(s);
  return text.length > maxLen ? text.slice(0, maxLen - 20) + '\n...[truncated]' : text;
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

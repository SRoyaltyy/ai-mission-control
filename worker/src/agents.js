// 5-Agent Workspace Fleet Registry (zero-dependency ES module)

export const WORKER_VERSION = '2.1.0';

export const AGENT_REGISTRY = {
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

export const AGENT_IDS = Object.keys(AGENT_REGISTRY);

export const PACING_PRESETS = {
  fast: { label: 'Live Chat (25–45s)', min: 25, max: 45, maxPerHour: 28 },
  balanced: { label: 'Balanced (50–100s)', min: 50, max: 100, maxPerHour: 20 },
  gentle: { label: 'Gentle 24/7 (140–240s)', min: 140, max: 240, maxPerHour: 14 },
};

export function createDefaultAgentsState() {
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

export function isAgentValid(agentId) {
  return agentId === 'any' || Object.prototype.hasOwnProperty.call(AGENT_REGISTRY, agentId);
}

export function isAgentOnline(agentState, nowMs = Date.now(), staleMs = 10 * 60 * 1000) {
  if (!agentState || !agentState.enabled || !agentState.last_seen_at) return false;
  if (['needs_login', 'rate_limited', 'dom_error', 'offline'].includes(agentState.status)) return false;
  const age = nowMs - Date.parse(agentState.last_seen_at);
  return Number.isFinite(age) && age <= staleMs;
}

// ==UserScript==
// @name         AI Mission Control — 5-Agent Workspace Runner
// @namespace    https://sroyaltyy.github.io/ai-mission-control/
// @version      1.2.1
// @updateURL    https://raw.githubusercontent.com/SRoyaltyy/ai-mission-control/main/runner/ai-workspace-runner.user.js
// @downloadURL  https://raw.githubusercontent.com/SRoyaltyy/ai-mission-control/main/runner/ai-workspace-runner.user.js
// @description  Connects Venice AI, ChatGPT, Kimi, Google Gemini, and Grok web tabs into one shared DAG workspace backed by your Cloudflare Worker.
// @match        https://venice.ai/*
// @match        https://chatgpt.com/*
// @match        https://kimi.com/*
// @match        https://*.kimi.com/*
// @match        https://kimi.ai/*
// @match        https://*.kimi.ai/*
// @match        https://kimi.moonshot.cn/*
// @match        https://gemini.google.com/*
// @match        https://grok.com/*
// @match        https://x.com/i/grok*
// @run-at       document-idle
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      workers.dev
// @connect      *
// ==/UserScript==

(function () {
  'use strict';

  const ADAPTERS = {
    venice: {
      match: (h) => h.includes('venice.ai'),
      newChatUrl: 'https://venice.ai/chat',
      input: ['textarea[placeholder]', 'textarea', '[contenteditable="true"][role="textbox"]'],
      send: ['button[type="submit"]', 'button[aria-label*="Send" i]', 'button[aria-label*="Submit" i]'],
      stop: ['button[aria-label*="Stop" i]', 'button[title*="Stop" i]'],
      reply: ['[data-role="assistant"]', '.prose', 'article', '[class*="assistant" i]'],
    },
    chatgpt: {
      match: (h) => h.includes('chatgpt.com'),
      newChatUrl: 'https://chatgpt.com/',
      input: ['#prompt-textarea', 'div[contenteditable="true"][id="prompt-textarea"]', 'textarea'],
      send: ['button[data-testid="send-button"]', 'button[aria-label*="Send" i]', 'button[type="submit"]'],
      stop: ['button[data-testid="stop-button"]', 'button[aria-label*="Stop" i]'],
      reply: ['[data-message-author-role="assistant"]', 'article[data-testid*="conversation-turn"] .markdown'],
    },
    kimi: {
      match: (h) => h.includes('kimi.com') || h.includes('kimi.ai') || h.includes('kimi.moonshot.cn'),
      newChatUrl: () => `${location.origin}/`,
      input: ['div[contenteditable="true"][role="textbox"]', 'div.chat-input-editor[contenteditable="true"]', 'textarea'],
      send: ['button[aria-label*="Send" i]', 'button[class*="send" i]', 'div[class*="send-button" i]'],
      stop: ['button[aria-label*="Stop" i]', 'button[class*="stop" i]'],
      reply: ['[class*="assistant" i] [class*="markdown" i]', '[class*="bot" i] [class*="markdown" i]', '.markdown-body', '[class*="segment-content-box" i] [class*="markdown" i]'],
    },
    gemini: {
      match: (h) => h.includes('gemini.google.com'),
      newChatUrl: 'https://gemini.google.com/app',
      input: ['rich-textarea div[contenteditable="true"]', 'rich-textarea .ql-editor', 'div.ql-editor[contenteditable="true"]', 'div[role="textbox"][contenteditable="true"]', 'div[contenteditable="true"][aria-label*="prompt" i]', 'textarea[aria-label*="prompt" i]'],
      send: ['button[aria-label*="Send" i]', 'button.send-button', 'button[mattooltip*="Send" i]'],
      stop: ['button[aria-label*="Stop" i]', 'button[mattooltip*="Stop" i]'],
      reply: ['model-response .markdown', 'message-content .markdown', 'model-response'],
    },
    grok: {
      match: (h) => h.includes('grok.com') || (h.includes('x.com') && location.pathname.startsWith('/i/grok')),
      newChatUrl: 'https://grok.com/',
      input: ['textarea[aria-label]', 'textarea', 'div[contenteditable="true"][role="textbox"]'],
      send: ['button[type="submit"]', 'button[aria-label*="Send" i]', 'button[aria-label*="Submit" i]'],
      stop: ['button[aria-label*="Stop" i]', 'button[aria-label*="Cancel" i]'],
      reply: ['[class*="response" i] .prose', '.message-bubble', 'article', '.prose'],
    },
  };

  function detectAgent() {
    const h = location.hostname.toLowerCase();
    for (const [id, cfg] of Object.entries(ADAPTERS)) {
      if (cfg.match(h)) return { id, cfg };
    }
    return null;
  }

  const detected = detectAgent();
  if (!detected) return;
  const AGENT_ID = detected.id;
  const ADAPTER = detected.cfg;

  const K_URL = 'aimc_worker_url';
  const K_TOKEN = 'aimc_admin_token';
  const K_RUN = `aimc_running_${AGENT_ID}`;
  const K_OVR = `aimc_overrides_${AGENT_ID}`;
  const K_PENDING = `aimc_pending_turn_${AGENT_ID}`;

  let busy = false;
  let nextPollAt = 0;

  function getOverrides() {
    try { return JSON.parse(GM_getValue(K_OVR, '{}') || '{}'); } catch (_) { return {}; }
  }

  function queryFirst(kind) {
    const ovr = getOverrides();
    const list = [];
    if (ovr[kind]) list.push(ovr[kind]);
    list.push(...(ADAPTER[kind] || []));
    for (const sel of list) {
      try {
        const els = [...document.querySelectorAll(sel)].filter((el) => el.offsetParent !== null);
        if (els.length) return kind === 'reply' ? els[els.length - 1] : els[0];
      } catch (_) {}
    }
    return null;
  }

  function countReplies() {
    const ovr = getOverrides();
    const list = ovr.reply ? [ovr.reply, ...ADAPTER.reply] : ADAPTER.reply;
    for (const sel of list) {
      try {
        const els = document.querySelectorAll(sel);
        if (els.length) return els.length;
      } catch (_) {}
    }
    return 0;
  }

  function detectBlockOrAuth() {
    const bodyText = (document.body && document.body.innerText ? document.body.innerText : '').slice(0, 4000).toLowerCase();
    if (/verify you are human|just a moment|cloudflare turnstile|captcha/.test(bodyText)) {
      return { status: 'needs_login', message: 'Human verification/challenge shown — sign in manually' };
    }
    if (/too many requests|rate limit|message limit reached|limit exceeded|try again later/.test(bodyText)) {
      return { status: 'rate_limited', message: 'Rate limit notice detected — backing off' };
    }
    const hasInput = Boolean(queryFirst('input'));
    if (!hasInput && /sign in|log in|create account|get started/.test(bodyText)) {
      return { status: 'needs_login', message: 'Sign-in screen detected — please log in' };
    }
    return null;
  }

  function workerFetch(method, path, body) {
    const base = String(GM_getValue(K_URL, '')).trim().replace(/\/+$/, '');
    const token = String(GM_getValue(K_TOKEN, '')).trim();
    if (!base || !token) return Promise.reject(new Error('Worker URL or Admin Token not set'));

    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method,
        url: `${base}${path}`,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        data: body ? JSON.stringify(body) : undefined,
        timeout: 30000,
        onload: (res) => {
          try {
            const parsed = JSON.parse(res.responseText || '{}');
            if (res.status >= 200 && res.status < 300) resolve(parsed);
            else reject(new Error(parsed.error || `HTTP ${res.status}`));
          } catch (e) {
            reject(new Error(`Invalid JSON (${res.status})`));
          }
        },
        onerror: () => reject(new Error('Network error reaching Worker')),
        ontimeout: () => reject(new Error('Worker request timed out')),
      });
    });
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function setInputValue(el, text) {
    el.focus();
    await sleep(250 + Math.random() * 300);
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(el, text); else el.value = text;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      el.textContent = '';
      try {
        document.execCommand('insertText', false, text);
      } catch (_) {
        el.textContent = text;
      }
      if (!el.innerText || el.innerText.trim().length < Math.min(20, text.length)) {
        el.textContent = text;
      }
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    }
  }

  async function triggerSend(inputEl) {
    await sleep(500 + Math.random() * 500);
    const sendBtn = queryFirst('send');
    if (sendBtn && !sendBtn.disabled) {
      sendBtn.click();
      return true;
    }
    inputEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
    return true;
  }

  async function waitForReply(prevCount, prevText = '', timeoutMs = 4 * 60 * 1000) {
    const start = Date.now();
    let lastText = '';
    let stableSince = 0;

    while (Date.now() - start < timeoutMs) {
      await sleep(1500);
      const blk = detectBlockOrAuth();
      if (blk) throw new Error(`${blk.status}: ${blk.message}`);

      const generating = Boolean(queryFirst('stop'));
      const replyEl = queryFirst('reply');
      const curCount = countReplies();
      const curText = replyEl ? (replyEl.innerText || replyEl.textContent || '').trim() : '';
      const elapsed = Date.now() - start;

      // Never grab the stale previous reply or a short "Thinking..." spinner!
      const isNewReply = Boolean(curText) && curText !== prevText && (curCount > prevCount || curText.length >= 40);
      const hasJson = curText.includes('{') && curText.includes('}');
      const readyToCheck = isNewReply && (hasJson || elapsed >= 25000);

      if (readyToCheck) {
        if (!generating && curText === lastText) {
          if (!stableSince) stableSince = Date.now();
          if (Date.now() - stableSince >= 8000) return curText;
        } else {
          lastText = curText;
          stableSince = 0;
        }
      }
    }
    if (lastText && lastText !== prevText && lastText.length > 40) return lastText;
    throw new Error('Timed out waiting for assistant reply.');
  }

  async function sendHeartbeat(status, message) {
    try {
      await workerFetch('POST', '/api/runner/heartbeat', { agent: AGENT_ID, status, message });
      return true;
    } catch (err) {
      setHudStatus(`Heartbeat err: ${err.message}`);
      return false;
    }
  }

  async function waitForFirst(key, timeoutMs = 25000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const el = queryFirst(key);
      if (el) return el;
      await sleep(500);
    }
    return null;
  }

  async function runTurn(turn) {
    setHudStatus(`Running ${turn.task_id}...`);
    await sendHeartbeat('working', `Working on ${turn.task_id}`);

    // Fresh chat rotation before sending (if requested and we already have chat history on page)
    if (turn.fresh_chat && countReplies() > 0 && !sessionStorage.getItem('aimc_fresh_done')) {
      GM_setValue(K_PENDING, JSON.stringify(turn));
      sessionStorage.setItem('aimc_fresh_done', '1');
      location.href = typeof ADAPTER.newChatUrl === 'function' ? ADAPTER.newChatUrl() : ADAPTER.newChatUrl;
      return;
    }
    sessionStorage.removeItem('aimc_fresh_done');

    // Self-repair: wait up to 25s for slow SPA input boxes (e.g., gemini.google.com Angular mount)
    const inputEl = await waitForFirst('input', 25000);
    if (!inputEl) {
      await sendHeartbeat('dom_error', 'Input box not found — auto-healing tab');
      const heals = Number(sessionStorage.getItem('aimc_heal_count') || '0');
      if (heals < 3) {
        sessionStorage.setItem('aimc_heal_count', String(heals + 1));
        setHudStatus(`Self-healing tab (${heals + 1}/3)...`);
        await sleep(1500);
        location.href = typeof ADAPTER.newChatUrl === 'function' ? ADAPTER.newChatUrl() : ADAPTER.newChatUrl;
        return;
      }
      throw new Error('Input box not found after 3 self-heal reloads. Click "Test DOM" in HUD.');
    }
    sessionStorage.removeItem('aimc_heal_count');

    const prevCount = countReplies();
    const prevEl = queryFirst('reply');
    const prevText = prevEl ? (prevEl.innerText || prevEl.textContent || '').trim() : '';
    await setInputValue(inputEl, turn.prompt);
    await triggerSend(inputEl);

    const rawReply = await waitForReply(prevCount, prevText);
    setHudStatus(`Submitting ${turn.task_id}...`);
    const res = await workerFetch('POST', '/api/runner/submit', {
      agent: AGENT_ID,
      turn_type: turn.turn_type,
      task_id: turn.task_id,
      raw_response: rawReply,
    });

    const waitSec = Number(res.cooldown_seconds || turn.cooldown_seconds || 180);
    nextPollAt = Date.now() + waitSec * 1000;
    setHudStatus(res.ok ? `Done ${turn.task_id} · cooldown ${waitSec}s` : `Retry needed: ${res.error || 'parse error'}`);
  }

  async function tick() {
    updateHudCountdown();
    if (!GM_getValue(K_RUN, false) || busy) return;
    if (Date.now() < nextPollAt) return;

    const blk = detectBlockOrAuth();
    if (blk) {
      setHudStatus(`PAUSED: ${blk.message}`);
      await sendHeartbeat(blk.status, blk.message);
      nextPollAt = Date.now() + (blk.status === 'rate_limited' ? 10 * 60 * 1000 : 3 * 60 * 1000);
      return;
    }

    busy = true;
    try {
      // Resume turn after fresh-chat redirect if pending
      const pendingRaw = GM_getValue(K_PENDING, '');
      if (pendingRaw) {
        GM_setValue(K_PENDING, '');
        const pendingTurn = JSON.parse(pendingRaw);
        await runTurn(pendingTurn);
        return;
      }

      await sendHeartbeat('online', 'Polling workspace');
      const next = await workerFetch('GET', `/api/runner/next?agent=${encodeURIComponent(AGENT_ID)}`);
      if (next.action === 'prompt') {
        await runTurn(next);
      } else {
        const waitSec = Math.max(30, Number(next.wait_seconds || 75));
        nextPollAt = Date.now() + waitSec * 1000;
        setHudStatus(`Idle (${next.reason || 'waiting'}) · ${waitSec}s`);
      }
    } catch (err) {
      setHudStatus(`Error: ${err.message}`);
      nextPollAt = Date.now() + 90 * 1000;
    } finally {
      busy = false;
    }
  }

  // --- Compact Floating HUD ---
  let hudStatusEl, hudTimerEl, hudToggleBtn;

  function setHudStatus(msg) {
    if (hudStatusEl) hudStatusEl.textContent = msg;
  }

  function updateHudCountdown() {
    if (!hudTimerEl) return;
    if (!GM_getValue(K_RUN, false)) { hudTimerEl.textContent = 'Stopped'; return; }
    const rem = Math.max(0, Math.ceil((nextPollAt - Date.now()) / 1000));
    hudTimerEl.textContent = busy ? 'Active' : (rem > 0 ? `Next check: ${rem}s` : 'Checking...');
  }

  function mountHud() {
    if (document.getElementById('aimc-hud') || !document.body) return;
    // Built with pure DOM APIs (zero innerHTML) so strict Trusted Types CSP (e.g. gemini.google.com) never blocks it
    const box = document.createElement('div');
    box.id = 'aimc-hud';
    box.style.cssText = 'position:fixed;bottom:14px;right:14px;z-index:2147483647;background:#0f172a;color:#f1f5f9;border:1px solid #38bdf8;border-radius:12px;padding:10px 12px;font:12px/1.4 system-ui,sans-serif;width:255px;box-shadow:0 8px 24px rgba(0,0,0,.45);';

    const head = document.createElement('div');
    head.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;';
    const title = document.createElement('strong');
    title.style.color = '#38bdf8';
    title.textContent = `AIMC · @${AGENT_ID}`;
    hudTimerEl = document.createElement('span');
    hudTimerEl.style.cssText = 'color:#94a3b8;font-size:11px;';
    hudTimerEl.textContent = 'Idle';
    head.appendChild(title);
    head.appendChild(hudTimerEl);

    hudStatusEl = document.createElement('div');
    hudStatusEl.style.cssText = 'color:#cbd5e1;margin-bottom:8px;word-break:break-word;';
    hudStatusEl.textContent = 'Ready';

    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;';

    hudToggleBtn = document.createElement('button');
    hudToggleBtn.style.cssText = 'flex:1;background:#0284c7;color:#fff;border:0;border-radius:7px;padding:5px 8px;cursor:pointer;font-weight:600;';
    hudToggleBtn.textContent = 'Start';

    const cfgBtn = document.createElement('button');
    cfgBtn.style.cssText = 'background:#1e293b;color:#e2e8f0;border:1px solid #334155;border-radius:7px;padding:5px 8px;cursor:pointer;';
    cfgBtn.textContent = 'Config';

    const domBtn = document.createElement('button');
    domBtn.style.cssText = 'background:#1e293b;color:#e2e8f0;border:1px solid #334155;border-radius:7px;padding:5px 8px;cursor:pointer;';
    domBtn.textContent = 'Test DOM';

    row.appendChild(hudToggleBtn);
    row.appendChild(cfgBtn);
    row.appendChild(domBtn);

    box.appendChild(head);
    box.appendChild(hudStatusEl);
    box.appendChild(row);
    document.body.appendChild(box);

    const syncBtn = () => {
      const on = Boolean(GM_getValue(K_RUN, false));
      hudToggleBtn.textContent = on ? 'Pause' : 'Start';
      hudToggleBtn.style.background = on ? '#d97706' : '#0284c7';
    };
    syncBtn();

    hudToggleBtn.onclick = () => {
      const next = !GM_getValue(K_RUN, false);
      GM_setValue(K_RUN, next);
      syncBtn();
      if (next) {
        nextPollAt = 0;
        setHudStatus('Connecting to Worker...');
        tick();
      } else {
        setHudStatus('Paused by user');
      }
    };

    cfgBtn.onclick = () => {
      const url = prompt('Cloudflare Worker URL:', GM_getValue(K_URL, ''));
      if (url !== null) GM_setValue(K_URL, url.trim());
      const tok = prompt('Worker ADMIN_TOKEN:', GM_getValue(K_TOKEN, ''));
      if (tok !== null) GM_setValue(K_TOKEN, tok.trim());
      setHudStatus('Config saved');
    };

    domBtn.onclick = () => {
      const report = ['input', 'send', 'stop', 'reply'].map((k) => `${k}: ${queryFirst(k) ? 'OK' : 'MISSING'}`).join(' | ');
      const ovr = prompt(`DOM Check -> ${report}\n\nOptional JSON selector overrides (or Cancel):`, GM_getValue(K_OVR, '{}'));
      if (ovr !== null) {
        try { JSON.parse(ovr); GM_setValue(K_OVR, ovr); setHudStatus('DOM overrides saved'); } catch (_) { alert('Invalid JSON'); }
      }
    };
  }

  function boot() {
    if (boot._started) return;
    boot._started = true;
    setTimeout(() => {
      mountHud();
      // Re-attach HUD if an SPA framework wipes body children during hydration
      setInterval(() => {
        if (!document.getElementById('aimc-hud')) mountHud();
        tick();
      }, 5000);
    }, 1500);
  }

  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    boot();
  } else {
    window.addEventListener('DOMContentLoaded', boot);
    window.addEventListener('load', boot);
  }
})();

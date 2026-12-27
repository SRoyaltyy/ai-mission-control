// ==UserScript==
// @name         AI Mission Control — 5-Agent Workspace Runner
// @namespace    https://sroyaltyy.github.io/ai-mission-control/
// @version      2.1.1
// @updateURL    https://raw.githubusercontent.com/SRoyaltyy/ai-mission-control/main/runner/ai-workspace-runner.user.js
// @downloadURL  https://raw.githubusercontent.com/SRoyaltyy/ai-mission-control/main/runner/ai-workspace-runner.user.js
// @description  Connects Venice AI, ChatGPT, Kimi, Google Gemini, and Grok web tabs into one live WhatsApp-style collaborative workspace backed by your Cloudflare Worker.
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
// @noframes
// @run-at       document-idle
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      workers.dev
// @connect      *
// ==/UserScript==

(function () {
  'use strict';

  // CRITICAL: Never execute inside hidden iframes (fixes Gemini /_/bscframe stealing jobs & sending dom_ok=false!)
  if (window.top !== window.self) return;
  if (location.hostname.toLowerCase().includes('gemini.google.com') && location.pathname.startsWith('/_/')) return;

  const RUNNER_VERSION = '2.1.1';
  const PAGE_BOOT_AT = Date.now();

  const ADAPTERS = {
    venice: {
      match: (h) => h.includes('venice.ai'),
      newChatUrl: 'https://venice.ai/chat',
      input: ['textarea[placeholder]', 'textarea', '[contenteditable="true"][role="textbox"]'],
      send: ['button[type="submit"]', 'button[aria-label*="Send" i]', 'button[aria-label*="Submit" i]'],
      stop: ['button[aria-label*="Stop" i]', 'button[title*="Stop" i]', '[class*="streaming" i]'],
      reply: [
        '[data-role="assistant"] .prose',
        '[data-role="assistant"]',
        '[class*="assistant" i] .prose',
        '[class*="assistant" i]',
        'article:not([data-role="user"]) .prose',
        '.prose',
      ],
    },
    chatgpt: {
      match: (h) => h.includes('chatgpt.com'),
      newChatUrl: 'https://chatgpt.com/',
      input: ['#prompt-textarea', 'div[contenteditable="true"][id="prompt-textarea"]', 'textarea'],
      send: ['button[data-testid="send-button"]', 'button[aria-label*="Send" i]', 'button[type="submit"]'],
      stop: ['button[data-testid="stop-button"]', 'button[aria-label*="Stop" i]'],
      reply: [
        '[data-message-author-role="assistant"] .markdown',
        '[data-message-author-role="assistant"]',
        'article[data-testid*="conversation-turn"] .markdown',
      ],
    },
    kimi: {
      match: (h) => h.includes('kimi.com') || h.includes('kimi.ai') || h.includes('kimi.moonshot.cn'),
      newChatUrl: () => `${location.origin}/`,
      input: [
        'div.chat-input-editor[contenteditable="true"]',
        'div[contenteditable="true"][role="textbox"]',
        'div[contenteditable="true"]',
        'textarea',
      ],
      send: [
        'div.send-button-container:not(.disabled)',
        'button[aria-label*="Send" i]',
        'button[class*="send" i]',
        'div[class*="send-button" i]',
      ],
      stop: [
        'button[aria-label*="Stop" i]',
        'button[class*="stop" i]',
        'div[class*="stop-button" i]',
        '[class*="generating" i]',
      ],
      reply: [
        '[class*="segment-assistant" i] [class*="markdown" i]',
        '[class*="assistant" i] [class*="markdown" i]',
        '[class*="bot" i] [class*="markdown" i]',
        '[class*="segment-content-box" i] .markdown-body',
        '.markdown-body',
        '[class*="markdown-container" i]',
      ],
    },
    gemini: {
      match: (h) => h.includes('gemini.google.com'),
      newChatUrl: 'https://gemini.google.com/app',
      input: [
        'rich-textarea div[contenteditable="true"]',
        'rich-textarea .ql-editor',
        'div.ql-editor[contenteditable="true"]',
        'div[role="textbox"][contenteditable="true"]',
        'div[contenteditable="true"][aria-label*="prompt" i]',
        'textarea[aria-label*="prompt" i]',
      ],
      send: [
        'button[aria-label*="Send" i]',
        'button.send-button',
        'button[mattooltip*="Send" i]',
      ],
      stop: [
        'button[aria-label*="Stop" i]',
        'button[mattooltip*="Stop" i]',
        'button.stop-button',
        '.stop-icon',
        '.response-streaming',
      ],
      reply: [
        'model-response',
        'message-content .markdown',
      ],
    },
    grok: {
      match: (h) => h.includes('grok.com') || (h.includes('x.com') && location.pathname.startsWith('/i/grok')),
      newChatUrl: 'https://grok.com/',
      input: [
        'textarea[aria-label]',
        'div[contenteditable="true"][role="textbox"]',
        'textarea',
      ],
      send: [
        'button[type="submit"]',
        'button[aria-label*="Send" i]',
        'button[aria-label*="Submit" i]',
      ],
      stop: [
        'button[aria-label*="Stop" i]',
        'button[aria-label*="Cancel" i]',
        'button[aria-label*="Pause" i]',
      ],
      reply: [
        '.response-content-markdown',
        '[id^="response-"]',
        '[class*="response" i] .prose',
        '[class*="assistant" i] .prose',
        '.message-bubble:not([class*="user" i])',
        'div[class*="message-bubble" i]',
        'article .prose',
        '.prose',
        'main pre code',
      ],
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
  const K_SESSIONS = `aimc_sessions_${AGENT_ID}`;

  function getSessionsMap() {
    try { return JSON.parse(GM_getValue(K_SESSIONS, '{}') || '{}'); } catch (_) { return {}; }
  }

  function saveSessionUrl(sessionName, urlStr) {
    if (!sessionName || !urlStr) return;
    // Only pin real Gemini conversation URLs (/app/<id> or /gem/<id>/<chat>) rather than bare /app landing page
    if (AGENT_ID === 'gemini' && !/\/app\/[A-Za-z0-9_-]{6,}/.test(urlStr)) return;
    const map = getSessionsMap();
    map[sessionName] = { url: urlStr, updated_at: Date.now() };
    GM_setValue(K_SESSIONS, JSON.stringify(map));
  }

  function isSameChatUrl(currentUrl, targetUrl) {
    if (!currentUrl || !targetUrl) return false;
    try {
      const a = new URL(currentUrl);
      const b = new URL(targetUrl);
      return a.origin === b.origin && a.pathname.replace(/\/+$/, '') === b.pathname.replace(/\/+$/, '');
    } catch (_) {
      return currentUrl.split('?')[0] === targetUrl.split('?')[0];
    }
  }

  let busy = false;
  let nextPollAt = 0;

  function getOverrides() {
    try { return JSON.parse(GM_getValue(K_OVR, '{}') || '{}'); } catch (_) { return {}; }
  }

  function isVisible(el) {
    if (!el) return false;
    if (el.offsetParent !== null) return true;
    const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    return Boolean(rect && (rect.width > 0 || rect.height > 0));
  }

  function queryAllVisible(kind) {
    const ovr = getOverrides();
    const list = [];
    if (ovr[kind]) list.push(ovr[kind]);
    list.push(...(ADAPTER[kind] || []));
    for (const sel of list) {
      try {
        const els = [...document.querySelectorAll(sel)].filter(isVisible);
        if (els.length) return els;
      } catch (_) {}
    }
    return [];
  }

  function queryFirst(kind) {
    const els = queryAllVisible(kind);
    if (!els.length) return null;
    return kind === 'reply' ? els[els.length - 1] : els[0];
  }

  function countReplies() {
    return queryAllVisible('reply').length;
  }

  // Convert detached cloned DOM into clean Markdown preserving headings, bullets, bold & paragraph breaks!
  function domToMarkdown(node) {
    if (!node) return '';
    if (node.nodeType === 3) return node.nodeValue || '';
    if (node.nodeType !== 1) return '';
    const tag = node.tagName.toUpperCase();
    if (tag === 'BR') return '\n';
    if (tag === 'PRE') {
      const t = (node.textContent || '').trim();
      return t ? `\n\`\`\`\n${t}\n\`\`\`\n` : '';
    }
    if (tag === 'CODE') {
      const t = (node.textContent || '').trim();
      return t ? `\`${t}\`` : '';
    }
    const inner = [...node.childNodes].map(domToMarkdown).join('');
    if (!inner.trim()) return '';
    if (/^H[1-6]$/.test(tag)) return `\n\n### ${inner.trim()}\n\n`;
    if (tag === 'LI') return `\n- ${inner.trim()}`;
    if (tag === 'UL' || tag === 'OL') return `\n${inner}\n`;
    if (tag === 'STRONG' || tag === 'B') return `**${inner.trim()}**`;
    if (tag === 'P' || tag === 'BLOCKQUOTE') return `\n\n${inner.trim()}\n\n`;
    if (tag === 'DIV' || tag === 'SECTION' || tag === 'ARTICLE' || tag === 'TR') return `\n${inner}\n`;
    return inner;
  }

  // Extract clean assistant text + pure <pre><code> JSON blocks (stripping Copy buttons & collapsed Thinking panels!)
  function extractCleanReply(el) {
    if (!el) return { cleanText: '', codeBlocks: [] };
    // For Gemini <model-response>, target the final answer container (<message-content>) and never grab <model-thoughts>!
    let targetEl = el;
    if (AGENT_ID === 'gemini' && el.tagName && el.tagName.toUpperCase() === 'MODEL-RESPONSE') {
      const msgContent = el.querySelector('message-content .markdown, message-content, .model-response-text .markdown, .model-response-text');
      if (msgContent) targetEl = msgContent;
    }

    const codeBlocks = [];
    try {
      const codes = targetEl.querySelectorAll('pre code, pre');
      const seen = new Set();
      for (const c of codes) {
        if (c.closest && c.closest('model-thoughts, .thoughts-container, [class*="thought" i]')) continue;
        const t = (c.innerText || c.textContent || '').trim();
        if (t && t.includes('{') && t.includes('}') && !seen.has(t)) {
          seen.add(t);
          codeBlocks.push(t);
        }
      }
    } catch (_) {}

    let cleanText = '';
    try {
      const clone = targetEl.cloneNode(true);
      const noise = clone.querySelectorAll(
        'model-thoughts, .thoughts-container, button, svg, [role="button"], [aria-hidden="true"], [class*="think" i], [class*="reason" i], [class*="thought" i], [class*="copy" i], [class*="toolbar" i], [class*="action-bar" i], [class*="citation" i]'
      );
      noise.forEach((n) => n.remove());
      cleanText = domToMarkdown(clone).replace(/\n{3,}/g, '\n\n').trim();
    } catch (_) {}

    const rawFallback = (targetEl.innerText || targetEl.textContent || '').trim();
    if (!cleanText || (cleanText.length < 30 && rawFallback.length > cleanText.length)) {
      cleanText = rawFallback;
    }
    return { cleanText, codeBlocks };
  }

  function hasBalancedJsonObject(text) {
    let depth = 0, inStr = false, esc = false, found = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (esc) { esc = false; continue; }
      if (ch === '\\' && inStr) { esc = true; continue; }
      if (ch === '"') { inStr = !inStr; continue; }
      if (inStr) continue;
      if (ch === '{') depth++;
      else if (ch === '}' && depth > 0) {
        depth--;
        if (depth === 0) found = true;
      }
    }
    return found && depth === 0;
  }

  function isThinkingStub(text, minLen = 40) {
    const s = String(text || '').trim();
    if (!s) return true;
    if (s.length >= 8 && hasBalancedJsonObject(s)) return false;
    if (s.length < minLen) return true;
    if (/^(thinking|reasoning|searching|generating|loading|analyzing|thought for \d|let me think)/i.test(s) && s.length < 220 && !s.includes('{')) {
      return true;
    }
    return false;
  }

  function isTransientErrorReply(text) {
    const s = String(text || '').trim().toLowerCase();
    if (!s || s.length > 220 || s.includes('{')) return false;
    return /i encountered an error doing what you asked|something went wrong\.? please try again|unable to process your request|there was an error generating a response|an error occurred\.? please try again/.test(s);
  }

  function detectBlockOrAuth() {
    const bootAgeMs = Date.now() - PAGE_BOOT_AT;
    const hasInput = Boolean(queryFirst('input'));
    const title = String(document.title || '').toLowerCase();

    // 1. Real CAPTCHA / Cloudflare Turnstile DOM elements (never match chat transcript text!)
    const challengeEl = document.querySelector(
      'iframe[src*="challenges.cloudflare.com"], iframe[src*="hcaptcha.com"], iframe[src*="recaptcha"], #cf-challenge-running, .cf-turnstile, #challenge-running, #challenge-stage'
    );
    if (challengeEl && isVisible(challengeEl)) {
      if (bootAgeMs > 10000) {
        return { status: 'needs_login', message: 'Human verification/challenge shown — sign in manually' };
      }
      return null;
    }

    // 2. Full-page interstitial checks ONLY when the chat input box is absent (prevents false positives from chat transcripts saying "just a moment" or "captcha"!)
    const bodyText = !hasInput
      ? (document.body && document.body.innerText ? document.body.innerText : '').slice(0, 3000).toLowerCase()
      : '';

    if (!hasInput && bootAgeMs > 10000) {
      if (/^just a moment/.test(title) || /verify you are human|performing security verification|checking if the site connection is secure|cloudflare turnstile/.test(bodyText)) {
        return { status: 'needs_login', message: 'Human verification/challenge shown — sign in manually' };
      }
      if (/sign in|log in|create account|continue with google|wechat qr login|scan qr code to log in/.test(bodyText)) {
        return { status: 'needs_login', message: 'Sign-in screen detected — please log in' };
      }
    }

    // 3. Login modals & rate-limit banners: scan ONLY dialogs/alerts/toasts (never chat message bodies!)
    const overlayEls = [...document.querySelectorAll('[role="dialog"], [role="alert"], [class*="modal" i], [class*="toast" i], [class*="banner" i]')].filter(isVisible);
    const overlayText = overlayEls.map((el) => (el.innerText || '').slice(0, 600)).join(' ').toLowerCase();

    if (/wechat qr login|sign in with sso|scan qr code to log in|log in to continue|sign in to continue/.test(overlayText)) {
      return { status: 'needs_login', message: 'Login modal popped up — please sign in' };
    }
    if (/too many requests|rate limit|message limit reached|limit exceeded|you've reached your limit/.test(overlayText) ||
        (!hasInput && /too many requests|rate limit|message limit reached|limit exceeded|you've reached your limit/.test(bodyText))) {
      return { status: 'rate_limited', message: 'Rate limit notice detected — backing off' };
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
          } catch (_) {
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
    await sleep(250 + Math.random() * 250);
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(el, text); else el.value = text;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      // Clear cleanly and insert text via real ClipboardEvent paste (fixes Quill/Angular multi-line Send button!), then execCommand fallback
      try {
        const sel = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(range);
        document.execCommand('delete', false);
      } catch (_) {
        el.textContent = '';
      }
      let pasted = false;
      try {
        const dt = new DataTransfer();
        dt.setData('text/plain', text);
        const pasteEvt = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
        el.dispatchEvent(pasteEvt);
        await sleep(150);
        if ((el.innerText || '').trim().length >= Math.min(20, text.length)) pasted = true;
      } catch (_) {}
      if (!pasted) {
        try {
          document.execCommand('insertText', false, text);
        } catch (_) {
          el.textContent = text;
        }
      }
      if (!el.innerText || el.innerText.trim().length < Math.min(20, text.length)) {
        el.textContent = text;
      }
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste', data: text.slice(0, 128) }));
    }
  }

  async function triggerSend(inputEl) {
    // Wait up to 2.5s for reactive Angular/React Send button to activate after paste
    const deadline = Date.now() + 2500;
    let sendBtn = null;
    while (Date.now() < deadline) {
      const candidate = queryFirst('send');
      if (candidate && !candidate.disabled && candidate.getAttribute('aria-disabled') !== 'true') {
        sendBtn = candidate;
        break;
      }
      await sleep(200);
    }
    if (sendBtn) {
      sendBtn.click();
      return true;
    }
    inputEl.focus();
    inputEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
    inputEl.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
    return true;
  }

  function findLatestNonEchoReply(promptSig) {
    const els = queryAllVisible('reply');
    for (let i = els.length - 1; i >= 0; i--) {
      const extracted = extractCleanReply(els[i]);
      const norm = extracted.cleanText.replace(/\s+/g, ' ').trim();
      if (!norm) continue;
      // Never grab our own prompt bubble!
      if (promptSig && norm.includes(promptSig)) continue;
      return { el: els[i], ...extracted };
    }
    // Universal fallback: catch pure syntax-highlighted JSON code cards (e.g. Grok's not-prose `{ } JSON` block!)
    try {
      const codes = [...document.querySelectorAll('main pre code, main pre, pre code')].filter(isVisible);
      for (let i = codes.length - 1; i >= 0; i--) {
        const t = (codes[i].innerText || codes[i].textContent || '').trim();
        if (!t || t.length < 60 || !t.includes('{') || !t.includes('}')) continue;
        const norm = t.replace(/\s+/g, ' ').trim();
        if (promptSig && norm.includes(promptSig)) continue;
        return { el: codes[i], cleanText: t, codeBlocks: [t] };
      }
    } catch (_) {}
    return { el: null, cleanText: '', codeBlocks: [] };
  }

  async function waitForReply(inputEl, prevCount, prevText, promptSig, taskId, turnType = 'execute', timeoutMs = 8 * 60 * 1000) {
    const start = Date.now();
    const isExplainer = turnType === 'explainer';
    let lastText = '';
    let lastBlocks = [];
    let stableSince = 0;
    let lastBeat = start;
    let retriedSend = false;

    while (Date.now() - start < timeoutMs) {
      await sleep(1500);
      const blk = detectBlockOrAuth();
      if (blk) throw new Error(`${blk.status}: ${blk.message}`);

      const elapsed = Date.now() - start;
      const generating = Boolean(queryFirst('stop'));
      const curCount = countReplies();
      const latest = findLatestNonEchoReply(promptSig);
      const curText = latest.cleanText;
      const curBlocks = latest.codeBlocks;

      // Live progress heartbeat every 60s so dashboard shows streaming progress & Worker never drops online status
      if (Date.now() - lastBeat >= 60000) {
        lastBeat = Date.now();
        const prog = curText ? `${curText.length} chars` : (generating ? 'thinking...' : 'waiting...');
        setHudStatus(`Working ${taskId} (${Math.round(elapsed / 1000)}s · ${prog})`);
        sendHeartbeat('working', `Working on ${taskId} (${prog})`);
      }

      // Auto-retry Send ONCE at 40s if SPA swallowed the first click/Enter
      if (!retriedSend && elapsed >= 40000 && !generating && curCount <= prevCount && (!curText || curText === prevText)) {
        retriedSend = true;
        setHudStatus(`Re-triggering Send for ${taskId}...`);
        await triggerSend(inputEl);
        continue;
      }

      const minLen = isExplainer ? 20 : 40;
      const hasJson = !isExplainer && (curBlocks.length > 0 || hasBalancedJsonObject(curText));
      const isNewReply = Boolean(curText) && curText !== prevText && !isThinkingStub(curText, minLen)
        && (curCount > prevCount || hasJson || curText.length >= (isExplainer ? 25 : 60));

      if (isNewReply) {
        if (curText === lastText) {
          if (!stableSince) stableSince = Date.now();
          const stableMs = Date.now() - stableSince;
          // Primary ready check when Stop button is gone; plus 25s stale-spinner escape if complete JSON stopped growing!
          const ready = !generating
            ? (isExplainer
              ? (elapsed >= 6000 && stableMs >= 4000)
              : ((hasJson && stableMs >= 4500) || (elapsed >= 22000 && stableMs >= 10000)))
            : (hasJson && stableMs >= 25000);
          if (ready) {
            return { rawReply: curText, codeBlocks: curBlocks };
          }
        } else {
          lastText = curText;
          lastBlocks = curBlocks;
          stableSince = 0;
        }
      }
    }

    if (lastText && lastText !== prevText && !isThinkingStub(lastText, isExplainer ? 20 : 40)) {
      return { rawReply: lastText, codeBlocks: lastBlocks };
    }
    throw new Error(`Timed out (${Math.round(timeoutMs / 1000)}s) waiting for assistant reply.`);
  }

  async function sendHeartbeat(status, message) {
    try {
      const domOk = Boolean(queryFirst('input'));
      await workerFetch('POST', '/api/runner/heartbeat', {
        agent: AGENT_ID,
        status,
        message,
        runner_version: RUNNER_VERSION,
        page_url: location.href.slice(0, 180),
        dom_ok: domOk,
      });
      return true;
    } catch (err) {
      setHudStatus(`Heartbeat err: ${err.message}`);
      return false;
    }
  }

  async function releaseTurn(turn, errorMsg, status = 'online') {
    try {
      await workerFetch('POST', '/api/runner/release', {
        agent: AGENT_ID,
        task_id: turn ? turn.task_id : '',
        turn_type: turn ? turn.turn_type : 'execute',
        error: String(errorMsg || 'Unknown error').slice(0, 200),
        status,
      });
    } catch (_) {}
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

    // Sticky Single-Chat Session Mode: if continuing a named session (fresh_chat === false),
    // stay right in the current chat with ZERO reloads (or hop back ONLY if another job moved tabs!).
    if (turn.session && !turn.fresh_chat && !sessionStorage.getItem('aimc_session_nav_done')) {
      const savedMap = getSessionsMap();
      const targetUrl = turn.session_url || (savedMap[turn.session] && savedMap[turn.session].url) || '';
      if (targetUrl && !isSameChatUrl(location.href, targetUrl)) {
        GM_setValue(K_PENDING, JSON.stringify({ ...turn, saved_at: Date.now() }));
        sessionStorage.setItem('aimc_session_nav_done', '1');
        setHudStatus(`Returning to ${turn.session} chat...`);
        location.href = targetUrl;
        return;
      }
    }
    sessionStorage.removeItem('aimc_session_nav_done');

    // Fresh chat rotation before sending (only when requested AND chat has existing replies)
    if (turn.fresh_chat && countReplies() > 0 && !sessionStorage.getItem('aimc_fresh_done')) {
      GM_setValue(K_PENDING, JSON.stringify({ ...turn, saved_at: Date.now() }));
      sessionStorage.setItem('aimc_fresh_done', '1');
      location.href = typeof ADAPTER.newChatUrl === 'function' ? ADAPTER.newChatUrl() : ADAPTER.newChatUrl;
      return;
    }
    sessionStorage.removeItem('aimc_fresh_done');

    try {
      // Self-repair: wait up to 25s for slow SPA input boxes (e.g., gemini.google.com Angular mount)
      const inputEl = await waitForFirst('input', 25000);
      if (!inputEl) {
        await sendHeartbeat('dom_error', 'Input box not found — auto-healing tab');
        await releaseTurn(turn, 'Input box not found — auto-healing tab', 'dom_error');
        const heals = Number(sessionStorage.getItem('aimc_heal_count') || '0');
        if (heals < 3) {
          sessionStorage.setItem('aimc_heal_count', String(heals + 1));
          setHudStatus(`Self-healing tab (${heals + 1}/3)...`);
          await sleep(1500);
          location.href = typeof ADAPTER.newChatUrl === 'function' ? ADAPTER.newChatUrl() : ADAPTER.newChatUrl;
          return;
        }
        throw new Error('Input box not found after 3 self-heal reloads.');
      }
      sessionStorage.removeItem('aimc_heal_count');

      const promptSig = String(turn.prompt || '').replace(/\s+/g, ' ').trim().slice(0, 80);
      const prevCount = countReplies();
      const prevLatest = findLatestNonEchoReply('');
      const prevText = prevLatest.cleanText;

      await setInputValue(inputEl, turn.prompt);
      await triggerSend(inputEl);

      // Sync wait timeout with Worker's job timeout so browser never hangs past lease expiry
      const waitTimeoutMs = turn.timeout_sec
        ? Math.min(7 * 60 * 1000, Math.max(90 * 1000, Number(turn.timeout_sec) * 1000))
        : 6 * 60 * 1000;
      const { rawReply, codeBlocks } = await waitForReply(inputEl, prevCount, prevText, promptSig, turn.task_id, turn.turn_type || 'execute', waitTimeoutMs);
      if (isTransientErrorReply(rawReply)) {
        throw new Error(`Transient UI error reply: ${rawReply.slice(0, 120)}`);
      }

      // Wait briefly if Gemini is still pushing /app/<chat_id> into location.href after first reply
      if (turn.session && AGENT_ID === 'gemini' && !/\/app\/[A-Za-z0-9_-]{6,}/.test(location.href)) {
        await sleep(1200);
      }
      if (turn.session) {
        saveSessionUrl(turn.session, location.href);
      }

      setHudStatus(`Submitting ${turn.task_id}...`);
      const res = await workerFetch('POST', '/api/runner/submit', {
        agent: AGENT_ID,
        turn_type: turn.turn_type,
        task_id: turn.task_id,
        raw_response: rawReply,
        code_blocks: codeBlocks,
        chat_url: location.href.slice(0, 300),
      });

      const waitSec = Number(res.cooldown_seconds || turn.cooldown_seconds || 60);
      nextPollAt = Date.now() + waitSec * 1000;
      const tag = res.format_rescued ? ' (rescued)' : '';
      setHudStatus(res.ok ? `Done ${turn.task_id}${tag} · ${waitSec}s` : `Retry: ${(res.error || 'parse err').slice(0, 60)}`);
    } catch (err) {
      const msg = String(err && err.message ? err.message : err);
      const errStatus = msg.startsWith('needs_login:') ? 'needs_login'
        : (msg.startsWith('rate_limited:') ? 'rate_limited' : 'online');
      await releaseTurn(turn, msg, errStatus);
      throw err;
    }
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
      // Resume turn after fresh-chat redirect if pending AND not stale (< 8m old)
      const pendingRaw = GM_getValue(K_PENDING, '');
      if (pendingRaw) {
        GM_setValue(K_PENDING, '');
        try {
          const pendingTurn = JSON.parse(pendingRaw);
          if (!pendingTurn.saved_at || (Date.now() - pendingTurn.saved_at) < 8 * 60 * 1000) {
            await runTurn(pendingTurn);
            return;
          }
        } catch (_) {}
      }

      await sendHeartbeat('online', 'Polling workspace');
      const next = await workerFetch('GET', `/api/runner/next?agent=${encodeURIComponent(AGENT_ID)}`);
      if (next.action === 'prompt') {
        await runTurn(next);
      } else {
        const waitSec = Math.max(10, Number(next.wait_seconds || 35));
        nextPollAt = Date.now() + waitSec * 1000;
        setHudStatus(`Idle (${next.reason || 'waiting'}) · ${waitSec}s`);
      }
    } catch (err) {
      setHudStatus(`Error: ${err.message}`);
      nextPollAt = Date.now() + 45 * 1000;
    } finally {
      busy = false;
    }
  }

  // --- Compact Floating HUD (Zero innerHTML — 100% Trusted Types CSP Safe!) ---
  let hudStatusEl, hudTimerEl, hudToggleBtn;

  function setHudStatus(msg) {
    if (hudStatusEl) hudStatusEl.textContent = msg;
  }

  function updateHudCountdown() {
    if (!hudTimerEl) return;
    if (!GM_getValue(K_RUN, false)) { hudTimerEl.textContent = 'Stopped'; return; }
    const rem = Math.max(0, Math.ceil((nextPollAt - Date.now()) / 1000));
    hudTimerEl.textContent = busy ? 'Active' : (rem > 0 ? `Next: ${rem}s` : 'Checking...');
  }

  function mountHud() {
    if (document.getElementById('aimc-hud') || !document.body) return;
    const box = document.createElement('div');
    box.id = 'aimc-hud';
    box.style.cssText = 'position:fixed;bottom:14px;right:14px;z-index:2147483647;background:#0f172a;color:#f1f5f9;border:1px solid #38bdf8;border-radius:12px;padding:10px 12px;font:12px/1.4 system-ui,sans-serif;width:268px;box-shadow:0 8px 24px rgba(0,0,0,.45);';

    const head = document.createElement('div');
    head.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;';
    const title = document.createElement('strong');
    title.style.color = '#38bdf8';
    title.textContent = `AIMC v${RUNNER_VERSION} · @${AGENT_ID}`;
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
      const ovr = prompt(`DOM Check (v${RUNNER_VERSION}) -> ${report}\n\nOptional JSON selector overrides (or Cancel):`, GM_getValue(K_OVR, '{}'));
      if (ovr !== null) {
        try { JSON.parse(ovr); GM_setValue(K_OVR, ovr); setHudStatus('DOM overrides saved'); } catch (_) { alert('Invalid JSON'); }
      }
    };
  }

  function startKeepAliveTicker(fn) {
    // Primary interval
    setInterval(fn, 4000);
    // Secondary Web Worker timer resists browser background-tab throttling where CSP permits
    try {
      const blob = new Blob(['setInterval(() => postMessage(1), 5000);'], { type: 'application/javascript' });
      const w = new Worker(URL.createObjectURL(blob));
      w.onmessage = () => fn();
    } catch (_) {}
  }

  function boot() {
    if (boot._started) return;
    boot._started = true;
    setTimeout(() => {
      mountHud();
      startKeepAliveTicker(() => {
        if (!document.getElementById('aimc-hud')) mountHud();
        tick();
      });
    }, 1500);
  }

  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    boot();
  } else {
    window.addEventListener('DOMContentLoaded', boot);
    window.addEventListener('load', boot);
  }
})();

# AI Mission Control — 5-Agent Autonomous Workspace ($0 Extra Cost)

Tie your existing flat-rate AI subscriptions (**ChatGPT GPT-6.2**, **Venice AI**, **Kimi**, **Google AI Pro / Gemini**, and **Grok**) into a single collaborative workspace that:

1. **Takes any goal from a mobile/desktop `.io` site** (`https://sroyaltyy.github.io/ai-mission-control/`) and tracks real weighted progress (`0% → 100%`).
2. **Decomposes goals into a Prerequisite DAG** — the Lead Planner breaks a goal into dependent subtasks (e.g., Prerequisite D → Tasks B & C → Task A → Final Synthesis), validated deterministically with cycle detection.
3. **Exchanges knowledge across agents** — completed prerequisite outputs, a shared **Workspace Blackboard** of verified facts, and targeted `@agent` handoff messages flow automatically from one AI to the next.
4. **Runs 24/7 with your laptop & phone closed** — powered by a free Cloudflare Worker hub + a free always-on browser host (spare home PC or Oracle Cloud Always Free VM), with gentle randomized pacing and fresh-chat rotation per turn to prevent context rot and rate limits.
5. **Streams structured results directly to Google Sheets** — every completed task, extracted data table row, and cross-agent message lands live in your Google Sheet (`Task_Progress`, `Extracted_Data`, `Goals_Log`, `Agent_Messages`).

---

## Architecture

```text
[Phone / Laptop] ──► [GitHub Pages .io Dashboard]
                             │  Bearer ADMIN_TOKEN
                             ▼
                  [Cloudflare Worker Hub (Free)]
                   • DAG Validator & Topological Scheduler
                   • Shared Blackboard & @agent Messaging
                   • KV Free-Tier Heartbeat Throttling
                             │
           ┌─────────────────┴──────────────────┐
           ▼                                    ▼
 [5 Pinned AI Browser Tabs]             [Google Sheets Sink]
  (Tampermonkey Unified Runner)          (Apps Script Web App)
  • ChatGPT  • Venice  • Kimi            • Task_Progress
  • Gemini   • Grok                      • Extracted_Data
  (Parallel DAG branches + jitter)       • Goals_Log
                                         • Agent_Messages
```

---

## Quick Setup (10 Minutes, $0)

### Step 1 — Deploy the Free Cloudflare Worker
1. Open [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Storage & Databases → KV** → Create a namespace named `MISSION_KV`.
2. Go to **Workers & Pages → Create → Create Worker** (name it `ai-mission-control`).
3. Click **Edit Code**, paste the entire contents of [`worker/dist/worker.js`](worker/dist/worker.js), and click **Deploy**.
4. Go to **Settings → Bindings** → Add KV Namespace binding:
   - Variable name: `MISSION_KV` → select your `MISSION_KV` namespace.
5. Go to **Settings → Variables and Secrets** → Add encrypted Secrets:
   - `ADMIN_TOKEN` = any strong passphrase you invent (keep it safe!).
   - `SHEETS_WEBHOOK_URL` = *(from Step 2 below)*
   - `SHEETS_WEBHOOK_SECRET` = *(same secret you put in Step 2)*

*(If you have `wrangler` installed, you can alternatively edit `worker/wrangler.toml` and run `wrangler deploy` from `worker/`.)*

### Step 2 — Connect Your Google Sheet
1. Open your pre-formatted Google Sheet: **AI Mission Control — Workspace Results** (`Task_Progress`, `Extracted_Data`, `Goals_Log`, `Agent_Messages`).
2. Click **Extensions → Apps Script**, replace `Code.gs` with [`sheets/Code.gs`](sheets/Code.gs), and save.
3. Open **Project Settings → Script Properties** → Add `WEBHOOK_SECRET` = a random secret string.
4. Click **Deploy → New deployment → Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone**
5. Copy the resulting Web App URL into your Cloudflare Worker secret `SHEETS_WEBHOOK_URL` (and put the same secret in `SHEETS_WEBHOOK_SECRET`).

### Step 3 — Connect Your `.io` Dashboard
1. Open `https://sroyaltyy.github.io/ai-mission-control/` on your phone or laptop.
2. Click **Connect Worker**, enter your Cloudflare Worker URL and `ADMIN_TOKEN`, and click **Save & Connect**.

### Step 4 — Install the Unified 5-Agent Tampermonkey Runner
1. On your always-on machine (see [`runner/24-7-free-host/SETUP_24_7.md`](runner/24-7-free-host/SETUP_24_7.md) for `$0` 24/7 setup), install Tampermonkey in Chrome.
2. Create a new userscript and paste [`runner/ai-workspace-runner.user.js`](runner/ai-workspace-runner.user.js).
3. Open tabs for `chatgpt.com`, `venice.ai/chat`, `kimi.com`, `gemini.google.com/app`, and `grok.com` (sign into whichever ones you want active).
4. Click **Config** in the bottom-right `AIMC` HUD on any tab, enter your Worker URL and `ADMIN_TOKEN`, click **Test DOM** to verify green selectors, and click **Start**.

---

## Rebuilding the Single-File Worker Bundle
If you edit any module inside `worker/src/`, regenerate `worker/dist/worker.js` with Python:
```bash
python scripts/bundle_worker.py
```

## Required living project documentation

Read and follow [PROJECT_MAP.md](PROJECT_MAP.md) for every substantive change. Keep the project's factual inventory, human-readable WHAT/WHY, dependencies, validation, artifact copies and dated commit history current. This is part of the owner's definition of done; do not publish or claim verified progress without evidence.

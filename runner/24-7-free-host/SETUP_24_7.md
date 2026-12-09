# Free 24/7 Runner Setup (Laptop & Phone Closed)

Because Tampermonkey runs inside a live browser session, your daily laptop/phone cannot execute turns when asleep. Below are the two **$0/month** ways to keep all 5 AI tabs (**ChatGPT**, **Venice**, **Kimi**, **Gemini**, **Grok**) running 24/7 safely.

---

## Option A (Best Anti-Bot Reliability): Spare Home PC / Old Laptop / Raspberry Pi ($0)

Running on your **home residential IP** dramatically reduces Cloudflare/bot verification prompts compared to datacenter cloud IPs.

1. Take an old laptop, mini-PC, or Raspberry Pi 5 plugged into power & home Wi-Fi.
2. Disable sleep mode when plugged in (Windows: *Control Panel -> Power Options -> Put the computer to sleep: Never* and *Lid close action: Do nothing*).
3. Open **Chrome**, install the **Tampermonkey** extension, and install `runner/ai-workspace-runner.user.js`.
4. Open 5 pinned tabs:
   - `https://chatgpt.com/`
   - `https://venice.ai/chat`
   - `https://www.kimi.com/`
   - `https://gemini.google.com/app`
   - `https://grok.com/`
5. Sign into each subscription once manually.
6. On any one tab, click **Config** in the bottom-right `AIMC` HUD and paste your Cloudflare Worker URL and `ADMIN_TOKEN` (shared across all 5 tabs automatically via `GM_setValue`).
7. Click **Start** on each tab you want active. You can now close your main laptop and control everything from your phone via `https://sroyaltyy.github.io/ai-mission-control/`.

> **Tip:** Disable Chrome's "Memory Saver" for those 5 domains (`chrome://settings/performance` -> *Always keep these sites active*) so Chrome never suspends background agent tabs!

---

## Option B (Zero Home Hardware): Oracle Cloud Always Free ARM VM ($0 Forever)

If you have no spare PC at home, Oracle Cloud's **Always Free** tier gives you up to **4 ARM OCPUs + 24 GB RAM** free forever — plenty for Chromium with 5 tabs.

### 1. Provision the Free VM
1. Create an Oracle Cloud Free Tier account.
2. Launch an **Ubuntu 24.04** instance with shape **`VM.Standard.A1.Flex`** (`2 OCPUs, 12 GB RAM` is plenty and stays well inside Always Free limits).

### 2. Install Docker + Tailscale (Private Remote Access)
SSH into your VM and run:
```bash
sudo apt-get update && sudo apt-get install -y docker.io docker-compose-v2 curl
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
```
Install Tailscale on your phone/laptop too (free personal plan).

### 3. Start the Persistent 24/7 Chromium Container
Copy `docker-compose.yml` from this folder onto the VM and run:
```bash
sudo docker compose up -d
```

### 4. Sign In Once (Private over Tailscale)
1. Forward port `3000` over SSH (`ssh -L 3000:127.0.0.1:3000 ubuntu@<tailscale-ip>`) and open `http://localhost:3000` in your browser.
2. Inside the remote Chromium window:
   - Install Tampermonkey from the Chrome Web Store.
   - Install `runner/ai-workspace-runner.user.js`.
   - Sign into your 5 AI tabs manually once.
   - Enter your Worker URL + `ADMIN_TOKEN` in the HUD and click **Start**.
3. Close your laptop/phone browser. The container keeps running 24/7!

### Handling Logouts or Verification Challenges
Datacenter IPs occasionally trigger login refreshes or verification screens. The runner **never attempts to bypass CAPTCHAs or bot checks** — instead it automatically pauses that agent tab, flips its status pill to red (`Needs Login`) on your `.io` dashboard, and lets the other 4 agents keep working (`auto_fallback` mode) until you sign back in via `http://localhost:3000`.

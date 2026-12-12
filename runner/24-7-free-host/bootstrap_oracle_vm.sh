#!/usr/bin/env bash
# Automated 24/7 Chromium Fleet bootstrap for Ubuntu 24.04 ARM (Oracle Always Free A1.Flex)
set -euo pipefail

echo "[1/4] Installing Docker & curl..."
sudo apt-get update -y
sudo apt-get install -y docker.io docker-compose-v2 curl python3

sudo systemctl enable --now docker
sudo usermod -aG docker "$USER" || true

echo "[2/4] Preparing ~/ai-mission workspace..."
mkdir -p "$HOME/ai-mission/chromium-profile/Desktop" "$HOME/ai-mission/scripts"

cat <<'EOF' > "$HOME/ai-mission/docker-compose.yml"
services:
  chromium-fleet:
    image: lscr.io/linuxserver/chromium:latest
    container_name: ai-mission-chromium
    security_opt:
      - seccomp:unconfined
    environment:
      - PUID=1000
      - PGID=1000
      - TZ=Asia/Hong_Kong
      - CHROME_CLI=https://chatgpt.com https://venice.ai/chat https://www.kimi.com https://gemini.google.com/app https://grok.com
    volumes:
      - ./chromium-profile:/config
    ports:
      - "127.0.0.1:3000:3000"
    shm_size: "2gb"
    restart: unless-stopped
EOF

echo "[3/4] Starting persistent 24/7 Chromium container..."
cd "$HOME/ai-mission"
sudo docker compose pull
sudo docker compose up -d

echo "[4/4] Checking container health..."
sudo docker ps --filter name=ai-mission-chromium
echo "DONE! Access privately via SSH tunnel: ssh -i ~/.ssh/aimc_oracle_ed25519 -L 3000:127.0.0.1:3000 ubuntu@<PUBLIC_IP> -> http://localhost:3000"

#!/bin/bash
# setup-tunnel.sh — OneBrain Cloudflare Tunnel Setup (Sprint 10 / M47)
# 
# Usage: ./scripts/setup-tunnel.sh <hostname> <tunnel-name>

set -e

HOSTNAME=$1
TUNNEL_NAME=$2

if [ -z "$HOSTNAME" ] || [ -z "$TUNNEL_NAME" ]; then
  echo "Usage: $0 <hostname> <tunnel-name>"
  echo "Example: $0 claude-bridge.yourdomain.com onebrain-tunnel"
  exit 1
fi

echo "--- Installing cloudflared ---"
if ! command -v cloudflared &> /dev/null; then
  curl -L --output cloudflared.deb https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb
  sudo dpkg -i cloudflared.deb
  rm cloudflared.deb
fi

echo "--- Authenticating Cloudflare ---"
cloudflared tunnel login

echo "--- Creating Tunnel: $TUNNEL_NAME ---"
TUNNEL_ID=$(cloudflared tunnel create "$TUNNEL_NAME" | grep -oE "[a-f0-9-]{36}")

echo "--- Configuring DNS for $HOSTNAME ---"
cloudflared tunnel route dns "$TUNNEL_NAME" "$HOSTNAME"

echo "--- Generating local config (.config/claude-bridge.yml) ---"
cat > .config/claude-bridge.yml <<EOF
tunnel: $TUNNEL_ID
credentials-file: ~/.cloudflared/$TUNNEL_ID.json

ingress:
  - hostname: $HOSTNAME
    service: http://localhost:4000
  - service: http_status:404
EOF

echo "--- Installing as SystemD Service ---"
sudo cloudflared --config $(pwd)/.config/claude-bridge.yml service install

echo ""
echo "✅ Cloudflare Tunnel setup complete!"
echo "Tunnel ID: $TUNNEL_ID"
echo "Hostname: $HOSTNAME"
echo "Service is now managed by systemd (cloudflared)."

#!/bin/bash
# Continue from Phase 3 onwards

RUNNER="/main/code/claude-docker-runner/claude-docker.sh"
cd /main/code/wemo

log() { echo "[$(date '+%H:%M:%S')] $1"; }

wait_for() {
  local session=$1
  while ! $RUNNER status 2>/dev/null | grep -qE "$session.*COMPLETE"; do
    sleep 10
  done
  log "$session complete"
}

# Phase 3: Server + HTML (parallel)
log "=== PHASE 3: Server + HTML ==="

$RUNNER run "Implement /workspace/server.js for the WeMo Local Control Server.

FIRST read all files in /workspace including CONTRACTS.md, persistence.js, wemo-manager.js.

Express server with:
- Static files from /public
- WebSocket on /ws
- REST API per CONTRACTS.md: GET /api/devices, POST /api/devices/:udn/state, GET /api/devices/:udn, POST /api/discover, GET /health
- Broadcast state changes to WebSocket clients
- Graceful shutdown on SIGTERM/SIGINT
- ES modules" server

wait_for server

$RUNNER run "Implement /workspace/public/index.html for the WeMo Local Control Server.

FIRST read /workspace/CONTRACTS.md and /workspace/public/style.css

Create SPA structure:
- Viewport meta, theme-color
- .connection-banner (hidden)
- .container with .header and .device-list
- template#device-template with .device-card structure
- .toast-container
- Script tag for app.js" html

wait_for html

# Phase 4: Frontend JavaScript
log "=== PHASE 4: Frontend JavaScript ==="

$RUNNER run "Implement /workspace/public/app.js for the WeMo Local Control Server.

FIRST read ALL files in /workspace including spec, CONTRACTS.md, and public/index.html.

Vanilla JS, under 15KB:
- WebSocket client with auto-reconnect (exponential backoff)
- Optimistic toggle UI (300ms min transition, 10s timeout)
- localStorage caching of device list
- Toast notifications
- Relative timestamps
- Clone template#device-template for each device
- Update connection banner on disconnect" frontend

wait_for frontend

# Phase 5: Verification
log "=== PHASE 5: Verification ==="

$RUNNER run "Verify the complete WeMo Local Control Server implementation.

Check all files in /workspace:
1. Syntax check: node --check persistence.js wemo-manager.js server.js
2. Verify imports/exports match between modules
3. Check API endpoints match CONTRACTS.md
4. Run: cd /workspace && npm install
5. Test startup: timeout 5 node server.js || true
6. Docker build: docker build -t wemo-test . || echo 'Docker build skipped'

Create /workspace/VERIFICATION.md with results." verify

wait_for verify

log "=== ALL PHASES COMPLETE ==="
$RUNNER status

echo ""
echo "Files created:"
ls -la /main/code/wemo/*.js /main/code/wemo/public/ 2>/dev/null

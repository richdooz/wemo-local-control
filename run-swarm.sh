#!/bin/bash
# WeMo Local Control Server - Swarm Build Script
# Runs all phases autonomously until completion

set -e

RUNNER="/main/code/claude-docker-runner/claude-docker.sh"
PROJECT_DIR="/main/code/wemo"

cd "$PROJECT_DIR"

log() {
  echo "[$(date '+%H:%M:%S')] $1"
}

wait_for_sessions() {
  local sessions=("$@")
  log "Waiting for sessions: ${sessions[*]}"

  while true; do
    all_done=true
    for session in "${sessions[@]}"; do
      if ! $RUNNER status 2>/dev/null | grep -qE "$session.*COMPLETE"; then
        all_done=false
        break
      fi
    done

    if $all_done; then
      log "All sessions complete: ${sessions[*]}"
      break
    fi

    sleep 10
  done
}

# Phase 1: Foundations (parallel)
log "=== PHASE 1: Foundations ==="

$RUNNER run "Implement /workspace/persistence.js for the WeMo Local Control Server.

FIRST read these files:
- /workspace/wemo-local-control-spec.md (full requirements)
- /workspace/CONTRACTS.md (interface contracts you MUST follow)

Requirements:
1. Atomic JSON file operations (write to temp file, then rename)
2. Handle missing file gracefully (return empty state on first run)
3. Handle corrupted JSON gracefully (log error, return empty state)
4. Support the DeviceStore interface from CONTRACTS.md exactly
5. Use /workspace/data/devices.json as the storage path (configurable)

Exports required (per CONTRACTS.md):
- loadDevices(): Promise<DeviceStore>
- saveDevices(store: DeviceStore): Promise<void>

Use ES modules (import/export). Add JSDoc comments." persistence &

$RUNNER run "Create the package configuration and Docker files for the WeMo Local Control Server.

FIRST read these files:
- /workspace/wemo-local-control-spec.md (full requirements)
- /workspace/CONTRACTS.md (interface contracts)

Create these files:
1. /workspace/package.json - name: wemo-local-control, type: module, dependencies: express, ws, wemo-client
2. /workspace/Dockerfile - FROM node:18-alpine, non-root user, health check
3. /workspace/docker-compose.yml - network_mode: host, volume for ./data
4. /workspace/.dockerignore
5. /workspace/data/.gitkeep" config &

wait

wait_for_sessions persistence config

# Phase 2: Backend Core + CSS (parallel)
log "=== PHASE 2: Backend Core + CSS ==="

$RUNNER run "Implement /workspace/wemo-manager.js for the WeMo Local Control Server.

FIRST read these files:
- /workspace/wemo-local-control-spec.md
- /workspace/CONTRACTS.md
- /workspace/persistence.js

Implement WemoManager class per CONTRACTS.md:
- Use wemo-client npm library
- UPnP/SSDP discovery
- State polling (30s, staggered 100ms)
- Track online/offline (3 failures = offline)
- Exponential backoff for unreachable
- EventEmitter for state/status/discovered events
- ES modules" wemo-manager &

$RUNNER run "Implement /workspace/public/style.css for the WeMo Local Control Server.

FIRST read /workspace/wemo-local-control-spec.md and /workspace/CONTRACTS.md

Mobile-first, dark theme, system fonts, under 3KB.
Implement: .device-card, .toggle-btn states (on/off/loading/transitioning/error),
animations (pulse/shake), .status-indicator, .toast, .connection-banner.
Create /workspace/public directory first." styles &

wait

wait_for_sessions wemo-manager styles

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
- ES modules" server &

$RUNNER run "Implement /workspace/public/index.html for the WeMo Local Control Server.

FIRST read /workspace/CONTRACTS.md and /workspace/public/style.css

Create SPA structure:
- Viewport meta, theme-color
- .connection-banner (hidden)
- .container with .header and .device-list
- template#device-template with .device-card structure
- .toast-container
- Script tag for app.js" html &

wait

wait_for_sessions server html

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

wait_for_sessions frontend

# Phase 5: Verification
log "=== PHASE 5: Verification ==="

$RUNNER run "Verify the complete WeMo Local Control Server implementation.

Check all files in /workspace:
1. Syntax check: node --check persistence.js wemo-manager.js server.js
2. Verify imports/exports match between modules
3. Check API endpoints match CONTRACTS.md
4. Run: cd /workspace && npm install
5. Test startup: timeout 5 node server.js || true
6. Docker build: docker build -t wemo-test .

Create /workspace/VERIFICATION.md with results." verify

wait_for_sessions verify

log "=== ALL PHASES COMPLETE ==="
$RUNNER status

echo ""
echo "Files created:"
ls -la "$PROJECT_DIR"/*.js "$PROJECT_DIR"/*.json "$PROJECT_DIR"/Dockerfile "$PROJECT_DIR"/public/ 2>/dev/null || true

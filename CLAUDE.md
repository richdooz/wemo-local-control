# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

WeMo Local Control Server - A Docker-based Node.js web application that provides local network control for WeMo smart devices via a mobile-optimized web interface. Replaces WeMo's cloud functionality with local control.

**Current Status:** Implemented and running in Docker.

## Tech Stack

- **Backend:** Node.js 18+ with Express, `wemo-client` library for UPnP/SSDP device communication
- **Frontend:** Vanilla JavaScript (no frameworks), mobile-first CSS, system fonts only
- **Container:** Docker with Alpine Linux base, `network_mode: host` required for UPnP multicast
- **Real-time:** Server-Sent Events (SSE) at `/events` (primary), WebSocket at `/ws` (legacy)

## Running the Server

```bash
# Start the container (rebuilds if needed)
docker compose up -d

# View logs
docker logs wemo-control -f

# Restart
docker compose restart

# Stop
docker compose down
```

**Auto-restart:** The container is configured with `restart: always` and Docker is enabled to start on boot (`systemctl enable docker`), so the server will automatically start when the host machine reboots.

## Development Commands

```bash
npm install                      # Install dependencies
npm start                        # Run server locally (without Docker)
docker compose build             # Rebuild container after code changes
docker compose up -d             # Start/restart container
```

## Architecture

```
/wemo-server
├── server.js           # Express server, WebSocket, API routes
├── wemo-manager.js     # Device discovery, communication, state
├── persistence.js      # JSON file atomic read/write
├── /public
│   ├── index.html      # Single-page application
│   ├── style.css       # Mobile-first, minimal CSS (<2KB critical)
│   └── app.js          # Vanilla JS (<15KB minified)
└── /data
    └── devices.json    # Persisted device list (volume mount)
```

## Key Design Constraints

- **Payload:** <50KB gzipped total
- **First paint:** <500ms
- **No frameworks:** Vanilla JS, no React/Vue/jQuery
- **No transpilation:** ES6+ targeting modern browsers only
- **No auth:** Local network trust model (V1)
- **UPnP requirement:** Docker must use `network_mode: host`

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/devices` | List all devices with states |
| POST | `/api/devices/:udn/state` | Set state `{"state": 0\|1}` |
| GET | `/api/devices/:udn` | Get single device |
| POST | `/api/discover` | Trigger discovery |
| GET | `/health` | Docker health check |
| GET | `/events` | Server-Sent Events stream (recommended) |
| WS | `/ws` | WebSocket real-time updates (legacy) |

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| PORT | 3000 | HTTP/WebSocket port |
| POLL_INTERVAL | 30 | Seconds between state polls |
| DISCOVERY_INTERVAL | 60 | Minutes between UPnP discoveries |
| DISCOVERY_TIMEOUT | 10 | Seconds for discovery |
| COMMAND_TIMEOUT | 10 | Seconds for device commands |
| LOG_LEVEL | info | debug, info, warn, error |

## Device Identification

Devices use UDN (Unique Device Name) as stable identifier across IP changes. Example: `uuid:Socket-1_0-221848K1200E4C`

## Key Implementation Notes

- **Persistence:** Atomic writes (temp file + rename), devices never auto-removed
- **Polling:** Staggered 100ms between devices, exponential backoff for unreachable
- **Real-time:** Uses SSE (Server-Sent Events) instead of WebSocket for iOS Safari compatibility
- **Graceful shutdown:** Save state on SIGTERM/SIGINT
- **Toggle UX:** Optimistic UI with 300ms minimum transition, 5s "taking longer" message, 10s hard timeout
- **Data directory:** Must be writable by container user (uid 1001). Run `chmod 777 data/` if permission errors occur

## iOS Safari Compatibility

iOS Safari has a **known bug with WebSocket** connections related to the `NSURLSession WebSocket` experimental feature (enabled by default since iOS 15). WebSocket connections break when:
- Closing and reopening the browser
- Switching apps (bfcache restore)
- Using "Add to Home Screen" standalone web apps

**Solution:** The app uses **Server-Sent Events (SSE)** instead of WebSocket for real-time updates. SSE is plain HTTP and handles iOS Safari's aggressive connection management much better.

**Fallback:** If SSE fails repeatedly, the app falls back to HTTP polling mode.

**References:**
- [WebKit Bug 245350](https://bugs.webkit.org/show_bug.cgi?id=245350)
- [Apple Developer Forums - iOS 15 WebSocket](https://developer.apple.com/forums/thread/685403)

## Browser Support

Required: iOS Safari 15+, Chrome Android 90+

## Development with Claude Docker Runner

Use swarms of Claude agents in isolated Docker containers for parallel development. The runner provides sandboxed environments with open permissions.

### First-Time Setup

```bash
# Build the base image (once)
cd /main/code/claude-docker-runner
./claude-docker.sh build
```

### Running Development Tasks

```bash
# From this project directory
cd /main/code/wemo

# Start isolated container for this project
/main/code/claude-docker-runner/claude-docker.sh start

# Run a Claude task
/main/code/claude-docker-runner/claude-docker.sh run "Implement the Express server" server-impl

# Monitor progress
/main/code/claude-docker-runner/claude-docker.sh status --watch
```

### Swarm Development (Parallel Agents)

Run multiple Claude agents simultaneously on different parts of the implementation:

```bash
# Terminal 1: Backend implementation
/main/code/claude-docker-runner/claude-docker.sh run "Implement server.js with Express and WebSocket" backend

# Terminal 2: Device manager
/main/code/claude-docker-runner/claude-docker.sh run "Implement wemo-manager.js for device discovery" wemo-mgr

# Terminal 3: Frontend
/main/code/claude-docker-runner/claude-docker.sh run "Implement public/app.js and index.html" frontend

# Monitor all sessions
/main/code/claude-docker-runner/claude-docker.sh status --watch
```

### Useful Commands

```bash
# View session logs
/main/code/claude-docker-runner/claude-docker.sh logs <session-name> -f

# View conversation history
/main/code/claude-docker-runner/claude-docker.sh agent-log <session-name> --chat --verbose

# Attach to running session
/main/code/claude-docker-runner/claude-docker.sh attach <session-name>

# Interactive shell in container
/main/code/claude-docker-runner/claude-docker.sh shell

# Stop container
/main/code/claude-docker-runner/claude-docker.sh stop
```

### Container Environment

- Project mounted at `/workspace` inside container
- Logs stored in `.claude-runner/logs/`
- Session exports in `.claude-runner/sessions/`
- Runs with `--dangerously-skip-permissions` for unrestricted file operations
- Isolated from other projects

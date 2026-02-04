# WeMo Local Control Server

## Project Overview

A lightweight Docker container running a Node.js server that provides local control for WeMo devices via a mobile-optimized web interface. This replaces WeMo's cloud functionality before it goes offline.

## Core Requirements

### Server Stack

- Node.js 18+ with Express for the web server
- `wemo-client` library for device communication (fallback: direct SOAP if issues arise)
- Docker container with Alpine base for minimal footprint
- WebSocket on same port as HTTP (upgrade at `/ws`)

### Web Interface Requirements

- Mobile-first responsive design
- Fast loading (<500ms initial render)
- Real-time device status updates via WebSocket
- Visual feedback during state changes with transition animations
- No login/authentication required (local network trust model)
- Optimized for cellular/WiFi connections

### Device Management

- Automatic discovery of WeMo devices via UPnP/SSDP
- Persistent device list survives container restarts
- Display device name, current state, and last update time
- Connection status indicator per device
- Manual refresh/rediscovery capability

## Device Identification

Each WeMo device has a unique UDN (Unique Device Name) which serves as its stable identifier across IP changes and restarts. This UDN is used in all API paths and persisted state.

Example UDN: `uuid:Socket-1_0-221848K1200E4C`

The UDN is extracted during discovery and remains constant for the lifetime of the device.

## UI/UX Specifications

### Initial Load Behavior

1. Page loads with cached device list immediately (from localStorage)
2. Devices show in "loading" state (grey placeholders)
3. Server pushes current states via WebSocket as each device responds
4. Devices transition from grey to their actual ON/OFF state
5. If no cached list exists, show "Discovering devices..." message

### Toggle Button States

Each device has a single toggle button that reflects its current state and any in-progress transitions.

**Static States:**

| State | Appearance | Interaction |
|-------|------------|-------------|
| ON | Bright/illuminated (yellow/amber glow) | Tappable |
| OFF | Dim/neutral (grey, outlined) | Tappable |
| Loading | Grey placeholder, subtle pulse | Disabled |
| Unreachable | Grey with warning icon, red accent | Tappable (retry) |

**Transition State (Optimistic UI):**

When the user taps a toggle:

1. Button immediately enters transition mode showing:
   - Left: Icon representing current state
   - Center: Animated arrow (→) or spinner
   - Right: Icon representing target state
   - Example: `[OFF] → [ON]` with pulsing/sliding animation

2. Button is disabled during transition to prevent double-tap

3. On success: Smooth animation to new static state (fade/morph)

4. On failure: Revert to original state with brief shake animation, show inline error

**Visual Representation:**

```
Idle ON:       ┌─────────────────┐
               │  ☀️  ON         │  (bright background)
               └─────────────────┘

Idle OFF:      ┌─────────────────┐
               │  ○   OFF        │  (muted background)
               └─────────────────┘

Transitioning: ┌─────────────────┐
               │  ○  →  ☀️       │  (animated arrow, muted colors)
               └─────────────────┘

Error:         ┌─────────────────┐
               │  ⚠️  OFF        │  (red accent, shake animation)
               └─────────────────┘
```

**Timing Constraints:**

- Minimum transition display: 300ms (prevents jarring flash on fast responses)
- "Taking longer than usual" message: after 5 seconds
- Hard timeout: 10 seconds → revert to original state, show error
- Success animation duration: 200ms

**Touch Interaction:**

- Entire device row is tappable (large touch target)
- Visual press feedback: slight scale down (0.98) and darken on touch
- Release triggers the action
- Disabled state shows reduced opacity (0.6)

### Device Card Layout

Each device displays as a card/row containing:

```
┌────────────────────────────────────────────┐
│  [Toggle]   Device Name                    │
│             ● Online · Updated 2s ago      │
│             Response: 45ms                 │
└────────────────────────────────────────────┘
```

1. **Toggle Button** - Visual ON/OFF indicator (left side, prominent)
2. **Device Name** - User-friendly name from WeMo configuration
3. **Connection Status** - Online (green) / Offline (red) / Connecting (yellow)
4. **Last Updated** - Relative timestamp ("2s ago", "5m ago")
5. **Response Time** - Milliseconds for last successful command

### Notifications

Toast notifications appear for:
- Device state changed successfully (auto-dismiss 2s)
- Command failed with reason (auto-dismiss 5s, tappable to dismiss)
- Device discovered or lost (auto-dismiss 3s)
- Server connection issues (persistent until resolved)

Toast behavior:
- Stack from bottom on mobile
- Maximum 3 visible, older ones fade
- Non-blocking (don't prevent interaction)
- Color-coded: success (green), error (red), info (blue)

### Error States

**Device Unreachable:**
- Device card shows warning icon and "Unreachable" badge
- Toggle still tappable (triggers retry attempt)
- Muted colors, but not hidden
- Tooltip/tap shows: "Last seen: 5 minutes ago"

**Server Disconnected:**
- Persistent banner at top: "Connection lost. Reconnecting..."
- All toggles disabled
- Automatic reconnection with exponential backoff
- Banner updates: "Reconnecting in 5s..."

**Network Banner:**
- Red background, white text
- Stays visible until connection restored
- Shows reconnection countdown

## Performance Targets

| Metric | Target |
|--------|--------|
| Initial HTML/CSS/JS payload | < 50KB gzipped |
| Time to first paint | < 500ms |
| Time to interactive | < 1 second on 3G |
| Device state update (after response) | < 100ms |
| Toggle command round-trip | < 2 seconds |
| Concurrent device support | 20+ without lag |
| Memory usage | < 50MB RSS |

## Technical Implementation

### Project Structure

```
/wemo-server
├── server.js           # Express server, WebSocket, API routes
├── wemo-manager.js     # Device discovery, communication, state
├── persistence.js      # JSON file read/write with atomic saves
├── package.json
├── Dockerfile
├── docker-compose.yml
├── .dockerignore
├── /public
│   ├── index.html      # Single-page application
│   ├── style.css       # Minimal, mobile-first CSS
│   └── app.js          # Vanilla JS, no frameworks
└── /data               # Volume mount point
    └── devices.json    # Persisted device list
```

### API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/devices` | List all devices with current states |
| `POST` | `/api/devices/:udn/state` | Set device state. Body: `{"state": 0\|1}` |
| `GET` | `/api/devices/:udn` | Get single device details |
| `POST` | `/api/discover` | Trigger immediate device discovery |
| `GET` | `/health` | Health check for Docker. Returns `{"status": "ok", "devices": 5}` |
| `WS` | `/ws` | WebSocket upgrade for real-time updates |

**Response Formats:**

```json
// GET /api/devices
{
  "devices": [
    {
      "udn": "uuid:Socket-1_0-221848K1200E4C",
      "name": "Living Room Lamp",
      "type": "Socket",
      "state": 1,
      "online": true,
      "lastSeen": "2024-01-15T10:30:00Z",
      "lastResponseMs": 45,
      "ip": "192.168.1.105",
      "port": 49153
    }
  ],
  "timestamp": "2024-01-15T10:30:05Z"
}

// POST /api/devices/:udn/state response
{
  "success": true,
  "udn": "uuid:Socket-1_0-221848K1200E4C",
  "state": 1,
  "responseMs": 52
}

// Error response
{
  "success": false,
  "error": "Device unreachable",
  "udn": "uuid:Socket-1_0-221848K1200E4C"
}
```

### WebSocket Protocol

Connection: `ws://server:3000/ws`

**Server → Client Messages:**

```json
// Device state changed
{
  "type": "state",
  "udn": "uuid:Socket-1_0-221848K1200E4C",
  "state": 1,
  "timestamp": "2024-01-15T10:30:00Z"
}

// Device online/offline status changed
{
  "type": "status",
  "udn": "uuid:Socket-1_0-221848K1200E4C",
  "online": false,
  "lastSeen": "2024-01-15T10:25:00Z"
}

// New device discovered
{
  "type": "discovered",
  "device": { /* full device object */ }
}

// Full state refresh (sent on connect)
{
  "type": "sync",
  "devices": [ /* array of all devices */ ]
}
```

**Client → Server Messages:**

```json
// Request full sync
{"type": "sync"}

// Ping (keepalive)
{"type": "ping"}
```

### Persisted Device List Format

File: `/app/data/devices.json`

```json
{
  "version": 1,
  "lastDiscovery": "2024-01-15T10:00:00Z",
  "devices": {
    "uuid:Socket-1_0-221848K1200E4C": {
      "name": "Living Room Lamp",
      "type": "Socket",
      "ip": "192.168.1.105",
      "port": 49153,
      "lastSeen": "2024-01-15T10:30:00Z",
      "lastState": 1
    }
  }
}
```

Persistence rules:
- Atomic writes (write to temp file, then rename)
- Save on: device discovered, device state change, graceful shutdown
- Load on: server startup (before discovery begins)
- Devices are never removed automatically (marked offline instead)

### State Management

**Polling Strategy:**
- Poll each device every 30 seconds for current state
- Stagger polls to avoid network congestion (100ms between devices)
- Skip polling for devices marked unreachable (use separate retry timer)

**Discovery Strategy:**
- Full discovery on startup
- Rediscover every 60 minutes (configurable)
- Manual discovery via API/UI button
- Discovery timeout: 10 seconds

**Unreachable Device Handling:**
- Mark unreachable after 3 consecutive failures
- Retry with exponential backoff: 30s, 60s, 2m, 5m, 10m (cap)
- Keep in device list indefinitely (user can manually remove in future version)
- Resume normal polling immediately on successful contact

**WebSocket Management:**
- Ping/pong every 30 seconds to detect stale connections
- Client reconnects with exponential backoff: 1s, 2s, 4s, 8s, 16s (cap)
- Server broadcasts state changes to all connected clients
- No command queuing - fail fast if disconnected

## Docker Configuration

### Dockerfile

```dockerfile
FROM node:18-alpine

LABEL maintainer="your-email@example.com"
LABEL description="WeMo Local Control Server"

WORKDIR /app

# Install dependencies first for layer caching
COPY package*.json ./
RUN npm ci --only=production && npm cache clean --force

# Copy application code
COPY server.js wemo-manager.js persistence.js ./
COPY public/ ./public/

# Create data directory
RUN mkdir -p /app/data

# Default environment
ENV NODE_ENV=production
ENV PORT=3000
ENV POLL_INTERVAL=30
ENV DISCOVERY_INTERVAL=60

EXPOSE 3000

# Health check
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:3000/health || exit 1

# Run as non-root user
RUN addgroup -g 1001 -S wemo && adduser -u 1001 -S wemo -G wemo
RUN chown -R wemo:wemo /app
USER wemo

CMD ["node", "server.js"]
```

### .dockerignore

```
node_modules
npm-debug.log
.git
.gitignore
*.md
.env
data/
```

### docker-compose.yml

```yaml
version: '3.8'

services:
  wemo-control:
    build: .
    container_name: wemo-control
    network_mode: host  # Required for UPnP/SSDP multicast discovery
    volumes:
      - ./data:/app/data  # Persistent device list
    environment:
      - PORT=3000
      - POLL_INTERVAL=30
      - DISCOVERY_INTERVAL=60
      - LOG_LEVEL=info
    restart: unless-stopped
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"
```

### Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | 3000 | HTTP/WebSocket server port |
| `POLL_INTERVAL` | 30 | Seconds between device state polls |
| `DISCOVERY_INTERVAL` | 60 | Minutes between full UPnP discoveries |
| `LOG_LEVEL` | info | Logging verbosity: debug, info, warn, error |
| `DISCOVERY_TIMEOUT` | 10 | Seconds to wait for discovery responses |
| `COMMAND_TIMEOUT` | 10 | Seconds to wait for device command response |

## Container Lifecycle

### Startup Sequence

1. Load persisted device list from `/app/data/devices.json`
2. Start HTTP/WebSocket server
3. Mark all devices as "connecting" (unknown state)
4. Begin background discovery
5. Poll each known device for current state
6. Server ready for requests

### Graceful Shutdown (SIGTERM)

1. Stop accepting new connections
2. Complete in-flight HTTP requests (max 5s)
3. Close all WebSocket connections with code 1001
4. Save current device state to JSON
5. Exit cleanly

Implementation:
```javascript
process.on('SIGTERM', gracefulShutdown);
process.on('SIGINT', gracefulShutdown);
```

## Error Handling

### Device Communication Failures

| Failure | Action |
|---------|--------|
| Timeout (>10s) | Mark attempt failed, increment failure counter |
| Connection refused | Device likely rebooting, retry in 30s |
| 3 consecutive failures | Mark device unreachable, switch to backoff |
| SOAP fault | Log error, treat as temporary failure |

### Network Issues

- Detect network unreachable via failed discovery
- Show banner in UI: "Network unreachable"
- Continue retry attempts in background
- No command queuing (prevents state confusion)

### Client Error Handling

- WebSocket disconnect: Attempt reconnect with backoff
- HTTP request fail: Show inline error, allow retry
- State conflict: Server state wins, update UI

## Mobile Optimization

### CSS Strategy

- System font stack (no downloads): `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`
- Inline critical CSS in `<head>` (< 2KB)
- CSS custom properties for theming
- No CSS frameworks

### JavaScript Strategy

- Vanilla JS only (no React, Vue, jQuery)
- Single `app.js` file, < 15KB minified
- ES6+ syntax (modern browsers only)
- No transpilation needed

### Touch Optimization

- Minimum tap target: 44×44px
- `touch-action: manipulation` to prevent zoom delay
- Debounce toggle to prevent double-tap (300ms)
- `:active` states for visual feedback

### Viewport Configuration

```html
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<meta name="theme-color" content="#1a1a2e">
```

## Security Considerations

**V1 Scope: Local Network Only**

- No authentication (local network trust model)
- HTTP only (no TLS complexity for LAN)
- Container should NOT be exposed to internet
- Bind to `0.0.0.0` only with understanding of network topology

**Recommendations:**

- Run behind reverse proxy if external access needed (future)
- Router firewall should block external access to port
- Consider basic auth environment variable for V2

## Testing Scenarios

### Functional Tests

| Scenario | Expected Behavior |
|----------|-------------------|
| Cold start (no devices.json) | Discover devices, create file, show all found |
| Warm start (cached devices) | Load cache immediately, update states in background |
| Single device offline | Show as unreachable, others work normally |
| All devices offline | Show all unreachable, discovery continues |
| Router reboot | Devices go offline, rediscover within 60s, recover |
| Container restart | Devices load from cache, states refresh quickly |
| Rapid toggling | Each command completes before next accepted |
| Multiple clients | All clients see same state, updates broadcast |
| Device IP change | Next discovery finds new IP, updates record |
| WebSocket disconnect | Client reconnects, receives full sync |

### Performance Tests

- Load page on 3G throttled connection: < 1s interactive
- Toggle device with 200ms network latency: < 2.5s round-trip
- 20 devices displayed: No scroll jank
- 5 concurrent WebSocket clients: All receive updates

### Browser Compatibility

| Browser | Status |
|---------|--------|
| iOS Safari 15+ | Required |
| Chrome (Android) 90+ | Required |
| Desktop Chrome | Nice to have |
| Desktop Firefox | Nice to have |

## Known WeMo Device Quirks

| Quirk | Mitigation |
|-------|------------|
| Slow response after router reboot | 60s grace period before marking unreachable |
| Dynamic IP addresses | Rediscovery finds new IP, UDN stays constant |
| Slow devices (3-5s response) | 10s timeout, "taking longer" message at 5s |
| UPnP requires multicast | `network_mode: host` in Docker |
| Occasional missed state change | Polling catches up within 30s |
| Device name truncation | Display full name, truncate in UI with ellipsis |

## Library Notes

**wemo-client (npm):**
- Last updated 2020, but still functional for basic on/off
- Uses SOAP over HTTP for device communication
- Handles UPnP discovery via SSDP
- Falls back gracefully on discovery timeout

**Alternatives if issues arise:**
- `node-wemo` - Similar API, different maintainer
- Direct SOAP calls - More control, more code
- Python `pywemo` - If considering language switch

## Success Metrics

| Metric | Target |
|--------|--------|
| Page load time | < 1 second |
| Command execution (end-to-end) | < 2 seconds |
| Discovery (all devices found) | < 30 seconds |
| Manual configuration required | Zero |
| Recovery after router reboot | < 2 minutes |
| Mobile usability (no zoom/pan) | 100% |
| Container uptime | 99%+ |
| Memory growth over 24h | < 10MB |

## Acceptance Criteria

- [ ] Docker container builds successfully with `docker-compose build`
- [ ] Container starts and passes health check within 30s
- [ ] Discovers WeMo devices automatically within 30 seconds of startup
- [ ] Web interface loads in < 1 second on mobile (3G throttled)
- [ ] Device states display correctly (ON/OFF/Unreachable)
- [ ] Toggle shows transition animation during command execution
- [ ] Toggle completes with < 2 second response time
- [ ] Failed toggle reverts to original state with error message
- [ ] Survives container restart without losing device list
- [ ] WebSocket reconnects automatically after disconnect
- [ ] Works on iOS Safari and Android Chrome
- [ ] No authentication required for access
- [ ] Connection errors display clearly with retry option
- [ ] Handles router reboot gracefully (rediscovers within 2 minutes)
- [ ] Multiple browser tabs/phones see synchronized state
- [ ] Console logs are informative but not excessive

## Future Enhancements (Post-V1)

- [ ] Basic authentication (optional via environment variable)
- [ ] Device grouping/rooms with batch control
- [ ] Scheduling/timers stored locally
- [ ] Energy usage tracking (for devices that support it)
- [ ] Dark/light mode toggle
- [ ] PWA installation with offline indicator
- [ ] HTTPS with auto-generated self-signed cert
- [ ] Device removal/rename from UI
- [ ] Firmware version display
- [ ] Signal strength indicator (if available from device)

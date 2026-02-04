# WeMo Local Control Server - Interface Contracts

This document defines the shared interfaces for all components of the WeMo Local Control Server. All implementations MUST conform to these contracts to ensure compatibility.

---

## 1. Device Object Schema

### 1.1 Full Device Object (API Responses, WebSocket, Frontend State)

Used in: `GET /api/devices`, WebSocket `sync` and `discovered` messages, frontend state.

```typescript
interface Device {
  udn: string;           // Unique Device Name, e.g., "uuid:Socket-1_0-221848K1200E4C"
  name: string;          // User-friendly name from WeMo config, e.g., "Living Room Lamp"
  type: string;          // Device type, e.g., "Socket", "Switch", "LightSwitch"
  state: 0 | 1 | null;   // 0=OFF, 1=ON, null=unknown (during initial load)
  online: boolean;       // true if reachable, false if unreachable
  lastSeen: string;      // ISO 8601 timestamp, e.g., "2024-01-15T10:30:00Z"
  lastResponseMs: number | null;  // Response time in ms for last successful command, null if never contacted
  ip: string;            // Current IP address, e.g., "192.168.1.105"
  port: number;          // Current port, e.g., 49153
}
```

### 1.2 Persisted Device Object (devices.json)

Stored in `/app/data/devices.json`. Does NOT include runtime fields like `online` or `lastResponseMs`.

```typescript
interface PersistedDevice {
  name: string;          // User-friendly name
  type: string;          // Device type
  ip: string;            // Last known IP address
  port: number;          // Last known port
  lastSeen: string;      // ISO 8601 timestamp
  lastState: 0 | 1 | null;  // Last known state (0=OFF, 1=ON, null=never known)
}
```

### 1.3 DeviceStore (Full Persistence File Structure)

```typescript
interface DeviceStore {
  version: 1;                                    // Schema version (always 1 for V1)
  lastDiscovery: string;                         // ISO 8601 timestamp of last discovery
  devices: { [udn: string]: PersistedDevice };   // Map of UDN to device data
}
```

**Example devices.json:**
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

---

## 2. API Contracts

All endpoints return JSON with `Content-Type: application/json`.

### 2.1 GET /api/devices

Returns all known devices with current states.

**Request:** No body or query parameters.

**Response (200 OK):**
```typescript
interface GetDevicesResponse {
  devices: Device[];     // Array of full Device objects
  timestamp: string;     // ISO 8601 timestamp of response generation
}
```

**Example:**
```json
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
```

### 2.2 POST /api/devices/:udn/state

Set the state of a device.

**URL Parameter:**
- `udn` - The device's Unique Device Name (URL-encoded if contains special chars)

**Request Body:**
```typescript
interface SetStateRequest {
  state: 0 | 1;  // 0=OFF, 1=ON
}
```

**Response (200 OK) - Success:**
```typescript
interface SetStateSuccessResponse {
  success: true;
  udn: string;
  state: 0 | 1;
  responseMs: number;  // Time in ms to complete the command
}
```

**Response (4xx/5xx) - Error:**
```typescript
interface SetStateErrorResponse {
  success: false;
  error: string;  // Human-readable error message
  udn: string;
}
```

**Error Codes:**
- `400` - Invalid request body (missing/invalid state)
- `404` - Device not found
- `408` - Device timeout (unreachable)
- `500` - Internal server error

**Examples:**
```json
// Success
{
  "success": true,
  "udn": "uuid:Socket-1_0-221848K1200E4C",
  "state": 1,
  "responseMs": 52
}

// Error
{
  "success": false,
  "error": "Device unreachable",
  "udn": "uuid:Socket-1_0-221848K1200E4C"
}
```

### 2.3 GET /api/devices/:udn

Get a single device's details.

**URL Parameter:**
- `udn` - The device's Unique Device Name

**Response (200 OK):**
```typescript
interface GetDeviceResponse {
  device: Device;  // Full Device object
}
```

**Response (404 Not Found):**
```typescript
interface DeviceNotFoundResponse {
  success: false;
  error: "Device not found";
  udn: string;
}
```

### 2.4 POST /api/discover

Trigger immediate device discovery.

**Request:** No body required.

**Response (200 OK):**
```typescript
interface DiscoverResponse {
  success: true;
  message: string;           // e.g., "Discovery started"
  discoveryId: string;       // Unique ID for this discovery run
}
```

Discovery results are pushed via WebSocket `discovered` messages, NOT returned in this response.

**Example:**
```json
{
  "success": true,
  "message": "Discovery started",
  "discoveryId": "disc-1705315800000"
}
```

### 2.5 GET /health

Docker health check endpoint.

**Response (200 OK):**
```typescript
interface HealthResponse {
  status: "ok";
  devices: number;       // Count of known devices
  uptime: number;        // Server uptime in seconds
  websockets: number;    // Number of connected WebSocket clients
}
```

**Example:**
```json
{
  "status": "ok",
  "devices": 5,
  "uptime": 3600,
  "websockets": 2
}
```

---

## 3. WebSocket Message Types

Connection URL: `ws://<host>:<port>/ws`

All messages are JSON objects with a `type` field.

### 3.1 Server -> Client Messages

#### 3.1.1 `state` - Device state changed

Sent when a device's ON/OFF state changes (via command or polling).

```typescript
interface StateMessage {
  type: "state";
  udn: string;
  state: 0 | 1;
  timestamp: string;  // ISO 8601
}
```

**Example:**
```json
{
  "type": "state",
  "udn": "uuid:Socket-1_0-221848K1200E4C",
  "state": 1,
  "timestamp": "2024-01-15T10:30:00Z"
}
```

#### 3.1.2 `status` - Device online/offline status changed

Sent when a device becomes reachable or unreachable.

```typescript
interface StatusMessage {
  type: "status";
  udn: string;
  online: boolean;
  lastSeen: string;  // ISO 8601
}
```

**Example:**
```json
{
  "type": "status",
  "udn": "uuid:Socket-1_0-221848K1200E4C",
  "online": false,
  "lastSeen": "2024-01-15T10:25:00Z"
}
```

#### 3.1.3 `discovered` - New device discovered

Sent when a previously unknown device is found during discovery.

```typescript
interface DiscoveredMessage {
  type: "discovered";
  device: Device;  // Full Device object
}
```

**Example:**
```json
{
  "type": "discovered",
  "device": {
    "udn": "uuid:Socket-1_0-221848K1200E4C",
    "name": "Living Room Lamp",
    "type": "Socket",
    "state": null,
    "online": true,
    "lastSeen": "2024-01-15T10:30:00Z",
    "lastResponseMs": null,
    "ip": "192.168.1.105",
    "port": 49153
  }
}
```

#### 3.1.4 `sync` - Full state refresh

Sent immediately after WebSocket connection established, or in response to client `sync` request.

```typescript
interface SyncMessage {
  type: "sync";
  devices: Device[];    // Array of all known devices
  timestamp: string;    // ISO 8601
}
```

**Example:**
```json
{
  "type": "sync",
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
```

#### 3.1.5 `pong` - Keepalive response

Sent in response to client `ping`.

```typescript
interface PongMessage {
  type: "pong";
}
```

### 3.2 Client -> Server Messages

#### 3.2.1 `sync` - Request full state

Request a full `sync` message from the server.

```typescript
interface ClientSyncMessage {
  type: "sync";
}
```

#### 3.2.2 `ping` - Keepalive

Client-initiated keepalive. Server responds with `pong`.

```typescript
interface ClientPingMessage {
  type: "ping";
}
```

---

## 4. persistence.js Exports

File location: `/app/persistence.js`

### 4.1 Public Interface

```javascript
/**
 * Load devices from persistent storage.
 * Creates default empty store if file doesn't exist.
 *
 * @returns {Promise<DeviceStore>} The loaded device store
 * @throws {Error} If file exists but is corrupted/unreadable
 */
async function loadDevices(): Promise<DeviceStore>

/**
 * Save devices to persistent storage.
 * Uses atomic write (temp file + rename) to prevent corruption.
 *
 * @param {DeviceStore} store - The device store to save
 * @returns {Promise<void>}
 * @throws {Error} If write fails
 */
async function saveDevices(store: DeviceStore): Promise<void>
```

### 4.2 Type Definitions (for reference)

```typescript
interface PersistedDevice {
  name: string;
  type: string;
  ip: string;
  port: number;
  lastSeen: string;
  lastState: 0 | 1 | null;
}

interface DeviceStore {
  version: 1;
  lastDiscovery: string;
  devices: { [udn: string]: PersistedDevice };
}
```

### 4.3 Default Empty Store

Returned by `loadDevices()` when no file exists:

```javascript
{
  version: 1,
  lastDiscovery: new Date().toISOString(),
  devices: {}
}
```

### 4.4 File Path

Default: `/app/data/devices.json`

Can be overridden via `DATA_PATH` environment variable (optional, undocumented).

---

## 5. wemo-manager.js Exports

File location: `/app/wemo-manager.js`

### 5.1 WemoManager Class

```javascript
const { EventEmitter } = require('events');

class WemoManager extends EventEmitter {
  /**
   * Create a new WemoManager instance.
   * Does NOT start discovery automatically.
   */
  constructor()

  /**
   * Initialize the manager with persisted device data.
   * Must be called before startDiscovery().
   *
   * @param {DeviceStore} store - Previously persisted device store
   */
  initialize(store: DeviceStore): void

  /**
   * Start device discovery.
   * Emits 'discovered' for each new device found.
   * Emits 'discoveryComplete' when finished.
   *
   * @param {number} [timeout=10000] - Discovery timeout in ms
   * @returns {Promise<void>}
   */
  async startDiscovery(timeout?: number): Promise<void>

  /**
   * Set device state.
   *
   * @param {string} udn - Device UDN
   * @param {0|1} state - Target state (0=OFF, 1=ON)
   * @returns {Promise<{state: 0|1, responseMs: number}>}
   * @throws {Error} If device not found or unreachable
   */
  async setState(udn: string, state: 0 | 1): Promise<{state: 0|1, responseMs: number}>

  /**
   * Get current state of all devices.
   *
   * @returns {Device[]} Array of full Device objects
   */
  getDevices(): Device[]

  /**
   * Get a single device by UDN.
   *
   * @param {string} udn - Device UDN
   * @returns {Device|null} Device object or null if not found
   */
  getDevice(udn: string): Device | null

  /**
   * Get data formatted for persistence.
   *
   * @returns {DeviceStore} Store object ready for saveDevices()
   */
  getStoreData(): DeviceStore

  /**
   * Start periodic polling of device states.
   *
   * @param {number} intervalSeconds - Seconds between poll cycles
   */
  startPolling(intervalSeconds: number): void

  /**
   * Stop periodic polling.
   */
  stopPolling(): void

  /**
   * Clean shutdown - stop polling, cancel pending operations.
   */
  shutdown(): void
}
```

### 5.2 Events

```javascript
// New device discovered during discovery
manager.on('discovered', (device: Device) => {})

// Device state changed (from polling or command)
manager.on('stateChange', (udn: string, state: 0 | 1) => {})

// Device online status changed
manager.on('statusChange', (udn: string, online: boolean, lastSeen: string) => {})

// Discovery cycle completed
manager.on('discoveryComplete', (deviceCount: number) => {})

// Error during operation (non-fatal)
manager.on('error', (error: Error, context?: string) => {})
```

### 5.3 Module Exports

```javascript
module.exports = { WemoManager };
```

---

## 6. CSS Class Conventions

For frontend/CSS coordination. All classes use BEM-inspired naming.

### 6.1 Device Card Classes

```css
/* Container */
.device-card                  /* Main device container */
.device-card--online          /* Modifier: device is reachable */
.device-card--offline         /* Modifier: device is unreachable */
.device-card--loading         /* Modifier: initial state loading */

/* Elements */
.device-card__toggle          /* Toggle button container */
.device-card__name            /* Device name text */
.device-card__status          /* Status line (online indicator, timestamp) */
.device-card__response-time   /* Response time display */
```

### 6.2 Toggle Button Classes

```css
/* States */
.toggle                       /* Base toggle button */
.toggle--on                   /* Modifier: device is ON */
.toggle--off                  /* Modifier: device is OFF */
.toggle--transitioning        /* Modifier: state change in progress */
.toggle--disabled             /* Modifier: button disabled */

/* Elements */
.toggle__icon                 /* Icon container */
.toggle__icon--current        /* Current state icon (during transition) */
.toggle__icon--target         /* Target state icon (during transition) */
.toggle__arrow                /* Animated arrow (during transition) */
.toggle__label                /* Text label (ON/OFF) */
```

### 6.3 Connection Status Classes

```css
.status-indicator             /* Status dot container */
.status-indicator--online     /* Green dot */
.status-indicator--offline    /* Red dot */
.status-indicator--connecting /* Yellow dot, pulsing */
```

### 6.4 Toast/Notification Classes

```css
.toast                        /* Toast container */
.toast--success               /* Green background */
.toast--error                 /* Red background */
.toast--info                  /* Blue background */
.toast__message               /* Toast text content */
.toast__dismiss               /* Dismiss button */
```

### 6.5 Banner Classes

```css
.banner                       /* Full-width banner */
.banner--error                /* Red background (connection lost) */
.banner--warning              /* Yellow background */
.banner__message              /* Banner text */
.banner__countdown            /* Reconnection countdown */
```

### 6.6 Page Structure Classes

```css
.app                          /* Root app container */
.app__header                  /* Header area */
.app__title                   /* Page title */
.app__actions                 /* Action buttons (discover, etc.) */
.app__device-list             /* Device cards container */
.app__empty-state             /* Shown when no devices */
.app__toast-container         /* Toast notification area */
```

### 6.7 Animation Classes

```css
.pulse                        /* Pulsing animation */
.shake                        /* Error shake animation */
.fade-in                      /* Fade in animation */
.fade-out                     /* Fade out animation */
```

### 6.8 Utility Classes

```css
.hidden                       /* display: none */
.visually-hidden              /* Screen reader only */
.text-muted                   /* Muted text color */
.text-error                   /* Error text color */
```

---

## 7. Environment Variables

All environment variables with defaults and descriptions.

| Variable | Type | Default | Description |
|----------|------|---------|-------------|
| `PORT` | number | `3000` | HTTP/WebSocket server port |
| `POLL_INTERVAL` | number | `30` | Seconds between device state polls |
| `DISCOVERY_INTERVAL` | number | `60` | Minutes between automatic UPnP discoveries |
| `DISCOVERY_TIMEOUT` | number | `10` | Seconds to wait for discovery responses |
| `COMMAND_TIMEOUT` | number | `10` | Seconds to wait for device command response |
| `LOG_LEVEL` | string | `info` | Logging level: `debug`, `info`, `warn`, `error` |
| `NODE_ENV` | string | `production` | Node environment |

### 7.1 Reading Environment Variables

```javascript
const config = {
  port: parseInt(process.env.PORT, 10) || 3000,
  pollInterval: parseInt(process.env.POLL_INTERVAL, 10) || 30,
  discoveryInterval: parseInt(process.env.DISCOVERY_INTERVAL, 10) || 60,
  discoveryTimeout: parseInt(process.env.DISCOVERY_TIMEOUT, 10) || 10,
  commandTimeout: parseInt(process.env.COMMAND_TIMEOUT, 10) || 10,
  logLevel: process.env.LOG_LEVEL || 'info'
};
```

---

## 8. Error Handling Conventions

### 8.1 API Error Response Format

All API errors follow this structure:

```typescript
interface ApiError {
  success: false;
  error: string;      // Human-readable message
  code?: string;      // Optional machine-readable code
  udn?: string;       // Included when error relates to specific device
}
```

### 8.2 Standard Error Messages

| Situation | Error Message |
|-----------|---------------|
| Device not found | `"Device not found"` |
| Device unreachable | `"Device unreachable"` |
| Invalid state value | `"Invalid state value. Must be 0 or 1"` |
| Missing state in body | `"Missing required field: state"` |
| Command timeout | `"Command timed out"` |
| Discovery in progress | `"Discovery already in progress"` |

### 8.3 HTTP Status Codes

| Code | Usage |
|------|-------|
| `200` | Success |
| `400` | Bad request (invalid body, missing fields) |
| `404` | Device not found |
| `408` | Request timeout (device unreachable) |
| `500` | Internal server error |
| `503` | Service unavailable (during shutdown) |

---

## 9. Timing Constants

Reference values used across components.

| Constant | Value | Usage |
|----------|-------|-------|
| `WS_PING_INTERVAL` | 30000ms | WebSocket keepalive interval |
| `POLL_STAGGER` | 100ms | Delay between polling each device |
| `MIN_TRANSITION_DISPLAY` | 300ms | Minimum time to show transition state |
| `TAKING_LONGER_THRESHOLD` | 5000ms | Show "taking longer" message |
| `COMMAND_HARD_TIMEOUT` | 10000ms | Max time for device command |
| `TOAST_AUTO_DISMISS_SUCCESS` | 2000ms | Auto-dismiss success toasts |
| `TOAST_AUTO_DISMISS_ERROR` | 5000ms | Auto-dismiss error toasts |
| `TOAST_AUTO_DISMISS_INFO` | 3000ms | Auto-dismiss info toasts |
| `RECONNECT_BACKOFF_BASE` | 1000ms | WebSocket reconnect initial delay |
| `RECONNECT_BACKOFF_MAX` | 16000ms | WebSocket reconnect max delay |
| `UNREACHABLE_BACKOFF_SEQUENCE` | [30, 60, 120, 300, 600]s | Retry backoff for unreachable devices |
| `CONSECUTIVE_FAILURES_THRESHOLD` | 3 | Failures before marking unreachable |

---

## 10. localStorage Keys (Frontend)

Keys used for client-side persistence.

| Key | Type | Description |
|-----|------|-------------|
| `wemo_devices` | JSON string | Cached device list for instant load |
| `wemo_last_sync` | ISO 8601 string | Timestamp of last successful sync |

---

## Revision History

| Version | Date | Changes |
|---------|------|---------|
| 1.0 | 2024-01-15 | Initial contract definition |

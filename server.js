/**
 * WeMo Local Control Server
 * Express server with WebSocket support for real-time device control
 * @module server
 */

import express from 'express';
import { createServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

import { WemoManager } from './wemo-manager.js';
import * as persistence from './persistence.js';

// ES module __dirname equivalent
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Configuration from environment
const config = {
  port: parseInt(process.env.PORT, 10) || 3080,
  pollInterval: parseInt(process.env.POLL_INTERVAL, 10) || 30,
  discoveryInterval: parseInt(process.env.DISCOVERY_INTERVAL, 10) || 60,
  discoveryTimeout: parseInt(process.env.DISCOVERY_TIMEOUT, 10) || 10,
  commandTimeout: parseInt(process.env.COMMAND_TIMEOUT, 10) || 10,
  logLevel: process.env.LOG_LEVEL || 'info'
};

// Timing constants
const WS_PING_INTERVAL = 30000;

// Server startup time
const startTime = Date.now();

// Initialize Express app
const app = express();
app.use(express.json());

// Add headers to help with iOS Safari WebSocket issues
app.use((req, res, next) => {
  // Try to disable bfcache (works in Chrome, not reliably in Safari)
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  next();
});

// Serve static files from /public
app.use(express.static(join(__dirname, 'public')));

// Create HTTP server
const server = createServer(app);

// Create WebSocket server on /ws path
// Disable perMessageDeflate compression - iOS Safari has issues with it
const wss = new WebSocketServer({
  server,
  path: '/ws',
  perMessageDeflate: false
});

// Log WebSocket server errors
wss.on('error', (err) => {
  console.log(`[WSS] Server error: ${err.message}`);
});

// Initialize WeMo Manager
const wemoManager = new WemoManager(persistence, {
  pollInterval: config.pollInterval,
  discoveryInterval: config.discoveryInterval,
  discoveryTimeout: config.discoveryTimeout,
  commandTimeout: config.commandTimeout,
  logLevel: config.logLevel
});

// Track WebSocket clients and ping intervals
const wsClients = new Set();
let pingInterval = null;

// Track SSE clients (more reliable on iOS Safari)
const sseClients = new Set();

/**
 * Log a message with timestamp
 * @param {'debug'|'info'|'warn'|'error'} level - Log level
 * @param {string} message - Message to log
 */
function log(level, message) {
  const levels = { debug: 0, info: 1, warn: 2, error: 3 };
  if (levels[level] >= levels[config.logLevel]) {
    console.log(`[${new Date().toISOString()}] [server] [${level.toUpperCase()}] ${message}`);
  }
}

/**
 * Broadcast a message to all connected clients (WebSocket and SSE)
 * @param {Object} message - Message object to broadcast
 */
function broadcast(message) {
  const data = JSON.stringify(message);
  // Send to WebSocket clients
  for (const client of wsClients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(data);
    }
  }
  // Send to SSE clients
  for (const res of sseClients) {
    res.write(`data: ${data}\n\n`);
  }
}

/**
 * Send a message to a single WebSocket client
 * @param {WebSocket} client - WebSocket client
 * @param {Object} message - Message object to send
 */
function sendToClient(client, message) {
  if (client.readyState === WebSocket.OPEN) {
    client.send(JSON.stringify(message));
  }
}

/**
 * Create a sync message with all devices
 * @returns {Object} Sync message
 */
function createSyncMessage() {
  return {
    type: 'sync',
    devices: wemoManager.getDevices(),
    timestamp: new Date().toISOString()
  };
}

// =============================================================================
// WebSocket Event Handlers
// =============================================================================

wss.on('connection', (ws, req) => {
  log('info', `WebSocket client connected from ${req.socket.remoteAddress}`);
  wsClients.add(ws);

  // Mark client as alive for ping/pong
  ws.isAlive = true;

  // Delay initial sync message slightly to ensure connection is stable
  // iOS Safari can disconnect if data is sent too quickly after connect
  setTimeout(() => {
    if (ws.readyState === WebSocket.OPEN) {
      sendToClient(ws, createSyncMessage());
    }
  }, 100);

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.on('message', (data) => {
    try {
      const message = JSON.parse(data.toString());
      handleClientMessage(ws, message);
    } catch (err) {
      log('warn', `Invalid WebSocket message: ${err.message}`);
    }
  });

  ws.on('close', (code, reason) => {
    const reasonStr = reason ? reason.toString() : 'none';
    log('info', `WebSocket client disconnected: code=${code} reason="${reasonStr}"`);
    wsClients.delete(ws);
  });

  ws.on('error', (err) => {
    log('error', `WebSocket error before close: ${err.message}`);
    wsClients.delete(ws);
  });
});

/**
 * Handle incoming WebSocket messages from clients
 * @param {WebSocket} ws - WebSocket client
 * @param {Object} message - Parsed message object
 */
function handleClientMessage(ws, message) {
  switch (message.type) {
    case 'sync':
      sendToClient(ws, createSyncMessage());
      break;

    case 'ping':
      sendToClient(ws, { type: 'pong' });
      break;

    default:
      log('debug', `Unknown message type: ${message.type}`);
  }
}

// Start WebSocket ping interval
function startWsPingInterval() {
  pingInterval = setInterval(() => {
    for (const ws of wsClients) {
      if (!ws.isAlive) {
        log('debug', 'Terminating inactive WebSocket client');
        ws.terminate();
        wsClients.delete(ws);
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, WS_PING_INTERVAL);
}

// =============================================================================
// WeMo Manager Event Handlers
// =============================================================================

wemoManager.on('state', (udn, state, timestamp) => {
  log('debug', `State change: ${udn} -> ${state}`);
  broadcast({
    type: 'state',
    udn,
    state,
    timestamp
  });
});

wemoManager.on('status', (udn, online, lastSeen) => {
  log('debug', `Status change: ${udn} -> ${online ? 'online' : 'offline'}`);
  broadcast({
    type: 'status',
    udn,
    online,
    lastSeen
  });
});

wemoManager.on('discovered', (device) => {
  log('info', `New device discovered: ${device.name}`);
  broadcast({
    type: 'discovered',
    device
  });
});

wemoManager.on('discoveryComplete', (deviceCount) => {
  log('info', `Discovery complete: ${deviceCount} devices known`);
});

wemoManager.on('error', (err, context) => {
  log('error', `WeMo error (${context || 'unknown'}): ${err.message}`);
});

// =============================================================================
// Server-Sent Events (SSE) Endpoint - More reliable than WebSocket on iOS Safari
// =============================================================================

app.get('/events', (req, res) => {
  log('info', `SSE client connected from ${req.ip || req.socket.remoteAddress}`);

  // Set SSE headers
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no'); // Disable nginx buffering
  res.flushHeaders();

  // Send initial sync
  const syncData = JSON.stringify({
    type: 'sync',
    devices: wemoManager.getDevices(),
    timestamp: new Date().toISOString()
  });
  res.write(`data: ${syncData}\n\n`);

  // Add to clients set
  sseClients.add(res);

  // Send keepalive every 15 seconds
  const keepalive = setInterval(() => {
    res.write(': keepalive\n\n');
  }, 15000);

  // Cleanup on close
  req.on('close', () => {
    log('info', 'SSE client disconnected');
    clearInterval(keepalive);
    sseClients.delete(res);
  });
});

// =============================================================================
// REST API Endpoints
// =============================================================================

// GET /api/devices - List all devices with states
app.get('/api/devices', (req, res) => {
  const devices = wemoManager.getDevices();
  res.json({
    devices,
    timestamp: new Date().toISOString()
  });
});

// GET /api/devices/:udn - Get single device
app.get('/api/devices/:udn', (req, res) => {
  const udn = decodeURIComponent(req.params.udn);
  const device = wemoManager.getDevice(udn);

  if (!device) {
    return res.status(404).json({
      success: false,
      error: 'Device not found',
      udn
    });
  }

  res.json({ device });
});

// POST /api/devices/:udn/state - Set device state
app.post('/api/devices/:udn/state', async (req, res) => {
  const udn = decodeURIComponent(req.params.udn);
  const { state } = req.body;

  // Validate state
  if (state === undefined || state === null) {
    return res.status(400).json({
      success: false,
      error: 'Missing required field: state',
      udn
    });
  }

  if (state !== 0 && state !== 1) {
    return res.status(400).json({
      success: false,
      error: 'Invalid state value. Must be 0 or 1',
      udn
    });
  }

  // Check if device exists
  const device = wemoManager.getDevice(udn);
  if (!device) {
    return res.status(404).json({
      success: false,
      error: 'Device not found',
      udn
    });
  }

  try {
    const result = await wemoManager.setState(udn, state);
    res.json({
      success: true,
      udn,
      state: result.state,
      responseMs: result.responseMs
    });
  } catch (err) {
    log('error', `Failed to set state for ${udn}: ${err.message}`);

    // Determine appropriate status code
    let statusCode = 500;
    let errorMessage = err.message;

    if (err.message === 'Device not found') {
      statusCode = 404;
    } else if (err.message === 'Device unreachable' || err.message === 'Command timed out') {
      statusCode = 408;
      errorMessage = err.message === 'Command timed out' ? 'Command timed out' : 'Device unreachable';
    }

    res.status(statusCode).json({
      success: false,
      error: errorMessage,
      udn
    });
  }
});

// POST /api/discover - Trigger device discovery
let discoveryInProgress = false;
let discoveryId = null;

app.post('/api/discover', async (req, res) => {
  if (discoveryInProgress) {
    return res.status(400).json({
      success: false,
      error: 'Discovery already in progress'
    });
  }

  discoveryInProgress = true;
  discoveryId = `disc-${Date.now()}`;

  res.json({
    success: true,
    message: 'Discovery started',
    discoveryId
  });

  // Run discovery in background
  try {
    await wemoManager.triggerDiscovery();
  } catch (err) {
    log('error', `Discovery failed: ${err.message}`);
  } finally {
    discoveryInProgress = false;
    discoveryId = null;
  }
});

// GET /health - Docker health check
app.get('/health', (req, res) => {
  const uptime = Math.floor((Date.now() - startTime) / 1000);
  res.json({
    status: 'ok',
    devices: wemoManager.getDevices().length,
    uptime,
    websockets: wsClients.size
  });
});

// =============================================================================
// Graceful Shutdown
// =============================================================================

let isShuttingDown = false;

async function shutdown(signal) {
  if (isShuttingDown) {
    log('warn', 'Shutdown already in progress');
    return;
  }

  isShuttingDown = true;
  log('info', `Received ${signal}, shutting down gracefully...`);

  // Stop ping interval
  if (pingInterval) {
    clearInterval(pingInterval);
    pingInterval = null;
  }

  // Close all WebSocket connections with 1001 (Going Away)
  for (const ws of wsClients) {
    ws.close(1001, 'Server shutting down');
  }
  wsClients.clear();

  // Shutdown WeMo manager (saves state)
  try {
    wemoManager.shutdown();
    log('info', 'WeMo manager shutdown complete');
  } catch (err) {
    log('error', `Error shutting down WeMo manager: ${err.message}`);
  }

  // Close HTTP server
  server.close((err) => {
    if (err) {
      log('error', `Error closing HTTP server: ${err.message}`);
      process.exit(1);
    }
    log('info', 'HTTP server closed');
    process.exit(0);
  });

  // Force exit after 10 seconds
  setTimeout(() => {
    log('warn', 'Forced shutdown after timeout');
    process.exit(1);
  }, 10000);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// =============================================================================
// Server Startup
// =============================================================================

async function start() {
  log('info', 'Starting WeMo Local Control Server...');
  log('info', `Configuration: port=${config.port}, pollInterval=${config.pollInterval}s, discoveryInterval=${config.discoveryInterval}min`);

  try {
    // Start WeMo manager (loads persisted data and begins discovery)
    await wemoManager.start();
    log('info', 'WeMo manager started');

    // Start WebSocket ping interval
    startWsPingInterval();

    // Start HTTP server on all interfaces
    server.listen(config.port, '0.0.0.0', () => {
      log('info', `Server listening on 0.0.0.0:${config.port}`);
      log('info', `Web UI: http://<your-ip>:${config.port}`);
      log('info', `WebSocket: ws://<your-ip>:${config.port}/ws`);
      log('info', `Health check: http://<your-ip>:${config.port}/health`);
    });
  } catch (err) {
    log('error', `Failed to start server: ${err.message}`);
    process.exit(1);
  }
}

start();

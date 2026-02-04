/**
 * WeMo Device Manager for WeMo Local Control Server
 * Handles device discovery, communication, state management, and polling
 * @module wemo-manager
 */

import { EventEmitter } from 'events';
import Wemo from 'wemo-client';

/**
 * @typedef {import('./persistence.js').DeviceStore} DeviceStore
 * @typedef {import('./persistence.js').PersistedDevice} PersistedDevice
 */

/**
 * @typedef {Object} Device
 * @property {string} udn - Unique Device Name
 * @property {string} name - User-friendly name
 * @property {string} type - Device type (e.g., "Socket", "Switch")
 * @property {0|1|null} state - Current state (0=OFF, 1=ON, null=unknown)
 * @property {boolean} online - Whether device is reachable
 * @property {string} lastSeen - ISO 8601 timestamp
 * @property {number|null} lastResponseMs - Last response time in ms
 * @property {string} ip - Current IP address
 * @property {number} port - Current port
 */

/**
 * @typedef {Object} WemoManagerOptions
 * @property {number} [pollInterval=30] - Seconds between device state polls
 * @property {number} [discoveryInterval=60] - Minutes between automatic discoveries
 * @property {number} [discoveryTimeout=10] - Seconds to wait for discovery responses
 * @property {number} [commandTimeout=10] - Seconds to wait for device commands
 * @property {string} [logLevel='info'] - Logging level
 */

/**
 * @typedef {Object} InternalDevice
 * @property {string} udn - Unique Device Name
 * @property {string} name - User-friendly name
 * @property {string} type - Device type
 * @property {0|1|null} state - Current state
 * @property {boolean} online - Whether device is reachable
 * @property {string} lastSeen - ISO 8601 timestamp
 * @property {number|null} lastResponseMs - Last response time in ms
 * @property {string} ip - Current IP address
 * @property {number} port - Current port
 * @property {number} consecutiveFailures - Number of consecutive failures
 * @property {number} backoffIndex - Index into backoff sequence
 * @property {object|null} wemoClient - wemo-client device instance
 */

/** Backoff sequence for unreachable devices in seconds */
const UNREACHABLE_BACKOFF_SEQUENCE = [30, 60, 120, 300, 600];

/** Number of consecutive failures before marking device unreachable */
const CONSECUTIVE_FAILURES_THRESHOLD = 3;

/** Delay between polling each device in ms */
const POLL_STAGGER_MS = 100;

/**
 * WemoManager handles device discovery, communication, and state management.
 * Extends EventEmitter to emit events for state changes, status changes, and discoveries.
 *
 * @extends EventEmitter
 * @fires WemoManager#discovered - When a new device is discovered
 * @fires WemoManager#state - When a device's ON/OFF state changes (udn, state, timestamp)
 * @fires WemoManager#status - When a device's online status changes (udn, online, lastSeen)
 * @fires WemoManager#discoveryComplete - When a discovery cycle finishes
 * @fires WemoManager#error - When a non-fatal error occurs
 */
class WemoManager extends EventEmitter {
  /**
   * Create a new WemoManager instance.
   * Does NOT start discovery or polling automatically.
   *
   * @param {Object} persistence - Persistence module with loadDevices/saveDevices
   * @param {WemoManagerOptions} [options={}] - Configuration options
   */
  constructor(persistence, options = {}) {
    super();

    this.persistence = persistence;

    // Configuration from options or environment
    this.pollInterval = options.pollInterval ??
      (parseInt(process.env.POLL_INTERVAL, 10) || 30);
    this.discoveryInterval = options.discoveryInterval ??
      (parseInt(process.env.DISCOVERY_INTERVAL, 10) || 60);
    this.discoveryTimeout = (options.discoveryTimeout ??
      (parseInt(process.env.DISCOVERY_TIMEOUT, 10) || 10)) * 1000; // Convert to ms
    this.commandTimeout = (options.commandTimeout ??
      (parseInt(process.env.COMMAND_TIMEOUT, 10) || 10)) * 1000; // Convert to ms
    this.logLevel = options.logLevel ?? process.env.LOG_LEVEL ?? 'info';

    /** @type {Map<string, InternalDevice>} Map of UDN to internal device data */
    this.devices = new Map();

    /** @type {Wemo|null} wemo-client instance */
    this.wemo = null;

    /** @type {NodeJS.Timeout|null} Polling interval timer */
    this.pollTimer = null;

    /** @type {NodeJS.Timeout|null} Discovery interval timer */
    this.discoveryTimer = null;

    /** @type {Map<string, NodeJS.Timeout>} Backoff timers for unreachable devices */
    this.backoffTimers = new Map();

    /** @type {boolean} Whether discovery is currently in progress */
    this.discoveryInProgress = false;

    /** @type {string} Timestamp of last discovery */
    this.lastDiscovery = new Date().toISOString();

    /** @type {boolean} Whether the manager has been started */
    this.started = false;

    /** @type {boolean} Whether shutdown is in progress */
    this.shuttingDown = false;
  }

  /**
   * Log a message at the specified level
   * @private
   * @param {'debug'|'info'|'warn'|'error'} level - Log level
   * @param {string} message - Message to log
   * @param {Object} [data] - Additional data to log
   */
  _log(level, message, data = null) {
    const levels = { debug: 0, info: 1, warn: 2, error: 3 };
    if (levels[level] >= levels[this.logLevel]) {
      const timestamp = new Date().toISOString();
      const prefix = `[${timestamp}] [wemo-manager] [${level.toUpperCase()}]`;
      if (data) {
        console.log(`${prefix} ${message}`, data);
      } else {
        console.log(`${prefix} ${message}`);
      }
    }
  }

  /**
   * Initialize the manager with persisted device data and start the wemo-client.
   * Must be called before starting discovery or polling.
   *
   * @param {DeviceStore} store - Previously persisted device store
   */
  initialize(store) {
    this._log('info', `Initializing with ${Object.keys(store.devices).length} persisted devices`);

    this.lastDiscovery = store.lastDiscovery;

    // Load persisted devices into internal map
    for (const [udn, persisted] of Object.entries(store.devices)) {
      this.devices.set(udn, {
        udn,
        name: persisted.name,
        type: persisted.type,
        state: persisted.lastState,
        online: false, // Start as offline, will be updated on poll/discovery
        lastSeen: persisted.lastSeen,
        lastResponseMs: null,
        ip: persisted.ip,
        port: persisted.port,
        consecutiveFailures: 0,
        backoffIndex: 0,
        wemoClient: null
      });
    }

    // Initialize wemo-client
    this.wemo = new Wemo();

    this._log('info', 'Initialization complete');
  }

  /**
   * Start the manager - begins discovery and polling.
   * Loads persisted data if not already initialized.
   *
   * @returns {Promise<void>}
   */
  async start() {
    if (this.started) {
      this._log('warn', 'Manager already started');
      return;
    }

    // Load persisted data if not initialized
    if (!this.wemo) {
      const store = await this.persistence.loadDevices();
      this.initialize(store);
    }

    this.started = true;
    this._log('info', 'Starting WemoManager');

    // Start initial discovery
    await this.triggerDiscovery();

    // Start polling for device states
    this.startPolling(this.pollInterval);

    // Set up periodic discovery
    this.discoveryTimer = setInterval(() => {
      this.triggerDiscovery().catch(err => {
        this._log('error', 'Periodic discovery failed', { error: err.message });
      });
    }, this.discoveryInterval * 60 * 1000);

    this._log('info', 'WemoManager started');
  }

  /**
   * Stop the manager - stops discovery and polling, cleans up resources.
   *
   * @returns {Promise<void>}
   */
  async stop() {
    if (!this.started) {
      this._log('warn', 'Manager not started');
      return;
    }

    this._log('info', 'Stopping WemoManager');
    this.shutdown();
    this._log('info', 'WemoManager stopped');
  }

  /**
   * Start device discovery.
   * Emits 'discovered' for each new device found.
   * Emits 'discoveryComplete' when finished.
   *
   * @returns {Promise<void>}
   */
  async triggerDiscovery() {
    if (this.discoveryInProgress) {
      this._log('warn', 'Discovery already in progress');
      return;
    }

    if (!this.wemo) {
      throw new Error('Manager not initialized');
    }

    this.discoveryInProgress = true;
    this._log('info', 'Starting device discovery');

    return new Promise((resolve) => {
      const discoveredUdns = new Set();
      let timeoutHandle;

      const onDevice = (err, deviceInfo) => {
        if (err) {
          this._log('error', 'Discovery error for device', { error: err.message });
          this.emit('error', err, 'discovery');
          return;
        }

        this._handleDiscoveredDevice(deviceInfo, discoveredUdns);
      };

      // Start discovery
      this.wemo.discover(onDevice);

      // Set timeout to end discovery
      timeoutHandle = setTimeout(() => {
        this.discoveryInProgress = false;
        this.lastDiscovery = new Date().toISOString();

        const deviceCount = this.devices.size;
        this._log('info', `Discovery complete, found ${discoveredUdns.size} devices, total known: ${deviceCount}`);

        this.emit('discoveryComplete', deviceCount);

        // Save updated device list
        this._saveDevices().catch(err => {
          this._log('error', 'Failed to save devices after discovery', { error: err.message });
        });

        resolve();
      }, this.discoveryTimeout);
    });
  }

  /**
   * Handle a discovered device from wemo-client
   * @private
   * @param {Object} deviceInfo - Device info from wemo-client
   * @param {Set<string>} discoveredUdns - Set of UDNs discovered this cycle
   */
  _handleDiscoveredDevice(deviceInfo, discoveredUdns) {
    const udn = deviceInfo.UDN || deviceInfo.udn;
    if (!udn) {
      this._log('warn', 'Discovered device without UDN', { deviceInfo });
      return;
    }

    discoveredUdns.add(udn);

    const name = deviceInfo.friendlyName || deviceInfo.name || 'Unknown Device';
    const type = deviceInfo.deviceType?.split(':').pop() || 'Unknown';
    const ip = deviceInfo.host || deviceInfo.ip;
    const port = parseInt(deviceInfo.port, 10);

    const existingDevice = this.devices.get(udn);
    const isNewDevice = !existingDevice;

    // Create wemo client for this device
    let wemoClient = null;
    try {
      wemoClient = this.wemo.client(deviceInfo);
    } catch (err) {
      this._log('error', `Failed to create client for ${name}`, { error: err.message });
    }

    const device = {
      udn,
      name,
      type,
      state: existingDevice?.state ?? null,
      online: true,
      lastSeen: new Date().toISOString(),
      lastResponseMs: existingDevice?.lastResponseMs ?? null,
      ip,
      port,
      consecutiveFailures: 0,
      backoffIndex: 0,
      wemoClient
    };

    this.devices.set(udn, device);

    // Clear any backoff timer for this device
    this._clearBackoffTimer(udn);

    if (isNewDevice) {
      this._log('info', `New device discovered: ${name} (${udn})`);
      this.emit('discovered', this._toPublicDevice(device));
    } else {
      this._log('debug', `Known device rediscovered: ${name} (${udn})`);

      // Check if IP/port changed
      if (existingDevice.ip !== ip || existingDevice.port !== port) {
        this._log('info', `Device ${name} address changed: ${existingDevice.ip}:${existingDevice.port} -> ${ip}:${port}`);
      }

      // Check if status changed to online
      if (!existingDevice.online) {
        this._log('info', `Device ${name} is back online`);
        this.emit('status', udn, true, device.lastSeen);
      }
    }

    // Subscribe to state changes if wemo-client supports it
    if (wemoClient && typeof wemoClient.on === 'function') {
      wemoClient.on('binaryState', (value) => {
        this._handleStateUpdate(udn, parseInt(value, 10));
      });

      wemoClient.on('error', (err) => {
        this._log('error', `Device ${name} error`, { error: err.message });
        this.emit('error', err, `device:${udn}`);
      });
    }

    // Get initial state
    this._pollDevice(udn).catch(err => {
      this._log('debug', `Initial poll failed for ${name}`, { error: err.message });
    });
  }

  /**
   * Handle a state update from polling or subscription
   * @private
   * @param {string} udn - Device UDN
   * @param {0|1} newState - New state value
   */
  _handleStateUpdate(udn, newState) {
    const device = this.devices.get(udn);
    if (!device) return;

    const oldState = device.state;
    if (oldState !== newState) {
      device.state = newState;
      const timestamp = new Date().toISOString();
      device.lastSeen = timestamp;
      this._log('info', `Device ${device.name} state changed: ${oldState} -> ${newState}`);
      this.emit('state', udn, newState, timestamp);

      // Save state change
      this._saveDevices().catch(err => {
        this._log('error', 'Failed to save devices after state change', { error: err.message });
      });
    }
  }

  /**
   * Poll a single device for its current state
   * @private
   * @param {string} udn - Device UDN
   * @returns {Promise<void>}
   */
  async _pollDevice(udn) {
    const device = this.devices.get(udn);
    if (!device) {
      this._log('warn', `Poll requested for unknown device: ${udn}`);
      return;
    }

    if (!device.wemoClient) {
      // Try to create client if we don't have one
      this._log('debug', `No client for ${device.name}, skipping poll`);
      return;
    }

    const startTime = Date.now();

    try {
      const state = await this._getDeviceState(device);
      const responseMs = Date.now() - startTime;

      device.lastResponseMs = responseMs;
      device.consecutiveFailures = 0;
      device.backoffIndex = 0;

      // Clear backoff timer if any
      this._clearBackoffTimer(udn);

      // Check if device was offline and is now back
      if (!device.online) {
        device.online = true;
        this._log('info', `Device ${device.name} is back online`);
        this.emit('status', udn, true, device.lastSeen);
      }

      // Handle state update
      this._handleStateUpdate(udn, state);

    } catch (err) {
      this._handlePollFailure(device, err);
    }
  }

  /**
   * Get device state using wemo-client
   * @private
   * @param {InternalDevice} device - Device to query
   * @returns {Promise<0|1>}
   */
  _getDeviceState(device) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('Command timed out'));
      }, this.commandTimeout);

      device.wemoClient.getBinaryState((err, state) => {
        clearTimeout(timeout);
        if (err) {
          reject(err);
        } else {
          resolve(parseInt(state, 10) ? 1 : 0);
        }
      });
    });
  }

  /**
   * Handle a poll failure for a device
   * @private
   * @param {InternalDevice} device - Device that failed
   * @param {Error} err - The error
   */
  _handlePollFailure(device, err) {
    device.consecutiveFailures++;
    this._log('debug', `Poll failed for ${device.name}: ${err.message} (failure ${device.consecutiveFailures})`);

    if (device.consecutiveFailures >= CONSECUTIVE_FAILURES_THRESHOLD && device.online) {
      device.online = false;
      this._log('warn', `Device ${device.name} marked offline after ${device.consecutiveFailures} failures`);
      this.emit('status', device.udn, false, device.lastSeen);

      // Start backoff retry
      this._scheduleBackoffRetry(device.udn);
    } else if (!device.online) {
      // Already offline, schedule next retry with backoff
      this._scheduleBackoffRetry(device.udn);
    }
  }

  /**
   * Schedule a backoff retry for an unreachable device
   * @private
   * @param {string} udn - Device UDN
   */
  _scheduleBackoffRetry(udn) {
    const device = this.devices.get(udn);
    if (!device || this.shuttingDown) return;

    // Clear existing timer
    this._clearBackoffTimer(udn);

    const backoffSeconds = UNREACHABLE_BACKOFF_SEQUENCE[device.backoffIndex] ||
      UNREACHABLE_BACKOFF_SEQUENCE[UNREACHABLE_BACKOFF_SEQUENCE.length - 1];

    // Advance backoff index for next time
    if (device.backoffIndex < UNREACHABLE_BACKOFF_SEQUENCE.length - 1) {
      device.backoffIndex++;
    }

    this._log('debug', `Scheduling retry for ${device.name} in ${backoffSeconds}s`);

    const timer = setTimeout(() => {
      this.backoffTimers.delete(udn);
      this._pollDevice(udn).catch(() => {
        // Error already handled in _pollDevice
      });
    }, backoffSeconds * 1000);

    this.backoffTimers.set(udn, timer);
  }

  /**
   * Clear backoff timer for a device
   * @private
   * @param {string} udn - Device UDN
   */
  _clearBackoffTimer(udn) {
    const timer = this.backoffTimers.get(udn);
    if (timer) {
      clearTimeout(timer);
      this.backoffTimers.delete(udn);
    }
  }

  /**
   * Set device state.
   *
   * @param {string} udn - Device UDN
   * @param {0|1} state - Target state (0=OFF, 1=ON)
   * @returns {Promise<{state: 0|1, responseMs: number}>}
   * @throws {Error} If device not found or unreachable
   */
  async setState(udn, state) {
    const device = this.devices.get(udn);
    if (!device) {
      throw new Error('Device not found');
    }

    if (!device.wemoClient) {
      throw new Error('Device unreachable');
    }

    const startTime = Date.now();

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('Command timed out'));
      }, this.commandTimeout);

      device.wemoClient.setBinaryState(state, (err, response) => {
        clearTimeout(timeout);
        const responseMs = Date.now() - startTime;

        if (err) {
          device.consecutiveFailures++;
          if (device.consecutiveFailures >= CONSECUTIVE_FAILURES_THRESHOLD && device.online) {
            device.online = false;
            this.emit('status', udn, false, device.lastSeen);
          }
          reject(err);
        } else {
          device.state = state;
          const timestamp = new Date().toISOString();
          device.lastSeen = timestamp;
          device.lastResponseMs = responseMs;
          device.consecutiveFailures = 0;
          device.backoffIndex = 0;

          // Clear any backoff timer
          this._clearBackoffTimer(udn);

          // Ensure device is marked online
          if (!device.online) {
            device.online = true;
            this.emit('status', udn, true, timestamp);
          }

          this.emit('state', udn, state, timestamp);

          // Save state
          this._saveDevices().catch(saveErr => {
            this._log('error', 'Failed to save devices after setState', { error: saveErr.message });
          });

          resolve({ state, responseMs });
        }
      });
    });
  }

  /**
   * Get current state of all devices.
   *
   * @returns {Device[]} Array of full Device objects
   */
  getDevices() {
    return Array.from(this.devices.values()).map(d => this._toPublicDevice(d));
  }

  /**
   * Get a single device by UDN.
   *
   * @param {string} udn - Device UDN
   * @returns {Device|null} Device object or null if not found
   */
  getDevice(udn) {
    const device = this.devices.get(udn);
    return device ? this._toPublicDevice(device) : null;
  }

  /**
   * Convert internal device to public Device object
   * @private
   * @param {InternalDevice} device - Internal device
   * @returns {Device}
   */
  _toPublicDevice(device) {
    return {
      udn: device.udn,
      name: device.name,
      type: device.type,
      state: device.state,
      online: device.online,
      lastSeen: device.lastSeen,
      lastResponseMs: device.lastResponseMs,
      ip: device.ip,
      port: device.port
    };
  }

  /**
   * Get data formatted for persistence.
   *
   * @returns {DeviceStore} Store object ready for saveDevices()
   */
  getStoreData() {
    const devices = {};

    for (const [udn, device] of this.devices.entries()) {
      devices[udn] = {
        name: device.name,
        type: device.type,
        ip: device.ip,
        port: device.port,
        lastSeen: device.lastSeen,
        lastState: device.state
      };
    }

    return {
      version: 1,
      lastDiscovery: this.lastDiscovery,
      devices
    };
  }

  /**
   * Save devices to persistence
   * @private
   * @returns {Promise<void>}
   */
  async _saveDevices() {
    if (!this.persistence) {
      this._log('warn', 'No persistence module, skipping save');
      return;
    }

    const store = this.getStoreData();
    await this.persistence.saveDevices(store);
  }

  /**
   * Start periodic polling of device states.
   *
   * @param {number} intervalSeconds - Seconds between poll cycles
   */
  startPolling(intervalSeconds) {
    if (this.pollTimer) {
      this._log('warn', 'Polling already started');
      return;
    }

    this._log('info', `Starting polling every ${intervalSeconds}s`);

    // Perform initial poll
    this._pollAllDevices();

    // Set up interval
    this.pollTimer = setInterval(() => {
      this._pollAllDevices();
    }, intervalSeconds * 1000);
  }

  /**
   * Poll all online devices with staggered timing
   * @private
   */
  async _pollAllDevices() {
    if (this.shuttingDown) return;

    const onlineDevices = Array.from(this.devices.values()).filter(d => d.online);
    this._log('debug', `Polling ${onlineDevices.length} online devices`);

    for (let i = 0; i < onlineDevices.length; i++) {
      if (this.shuttingDown) break;

      const device = onlineDevices[i];
      this._pollDevice(device.udn).catch(() => {
        // Errors handled in _pollDevice
      });

      // Stagger polls to avoid network congestion
      if (i < onlineDevices.length - 1) {
        await this._sleep(POLL_STAGGER_MS);
      }
    }
  }

  /**
   * Sleep for specified milliseconds
   * @private
   * @param {number} ms - Milliseconds to sleep
   * @returns {Promise<void>}
   */
  _sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Stop periodic polling.
   */
  stopPolling() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
      this._log('info', 'Polling stopped');
    }
  }

  /**
   * Clean shutdown - stop polling, cancel pending operations.
   */
  shutdown() {
    if (this.shuttingDown) {
      this._log('warn', 'Shutdown already in progress');
      return;
    }

    this.shuttingDown = true;
    this.started = false;
    this._log('info', 'Shutting down WemoManager');

    // Stop polling
    this.stopPolling();

    // Stop discovery timer
    if (this.discoveryTimer) {
      clearInterval(this.discoveryTimer);
      this.discoveryTimer = null;
    }

    // Clear all backoff timers
    for (const timer of this.backoffTimers.values()) {
      clearTimeout(timer);
    }
    this.backoffTimers.clear();

    // Close wemo-client connections
    for (const device of this.devices.values()) {
      if (device.wemoClient && typeof device.wemoClient.close === 'function') {
        try {
          device.wemoClient.close();
        } catch {
          // Ignore close errors
        }
      }
      device.wemoClient = null;
    }

    // Save final state
    this._saveDevices().catch(err => {
      this._log('error', 'Failed to save devices during shutdown', { error: err.message });
    });

    this._log('info', 'WemoManager shutdown complete');
  }
}

export { WemoManager };
export default WemoManager;

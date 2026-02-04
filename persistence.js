/**
 * Persistence module for WeMo Local Control Server
 * Handles atomic JSON file operations for device state storage
 * @module persistence
 */

import { promises as fs } from 'fs';
import { renameSync, mkdirSync } from 'fs';
import { dirname, join } from 'path';

import { fileURLToPath } from 'url';

// ES module __dirname equivalent
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/** @type {string} Default path for device storage */
const DEFAULT_DATA_PATH = process.env.DATA_PATH || join(__dirname, 'data', 'devices.json');

/**
 * @typedef {Object} PersistedDevice
 * @property {string} name - User-friendly name
 * @property {string} type - Device type (e.g., "Socket", "Switch")
 * @property {string} ip - Last known IP address
 * @property {number} port - Last known port
 * @property {string} lastSeen - ISO 8601 timestamp
 * @property {0|1|null} lastState - Last known state (0=OFF, 1=ON, null=never known)
 */

/**
 * @typedef {Object} DeviceStore
 * @property {1} version - Schema version (always 1 for V1)
 * @property {string} lastDiscovery - ISO 8601 timestamp of last discovery
 * @property {Object.<string, PersistedDevice>} devices - Map of UDN to device data
 */

/**
 * Creates a default empty device store
 * @returns {DeviceStore} Empty device store with current timestamp
 */
function createEmptyStore() {
  return {
    version: 1,
    lastDiscovery: new Date().toISOString(),
    devices: {}
  };
}

/**
 * Ensures the directory for the data file exists
 * @param {string} filePath - Path to the data file
 */
async function ensureDirectory(filePath) {
  const dir = dirname(filePath);
  try {
    await fs.mkdir(dir, { recursive: true });
  } catch (err) {
    // Directory may already exist, ignore EEXIST errors
    if (err.code !== 'EEXIST') {
      throw err;
    }
  }
}

/**
 * Load devices from persistent storage.
 * Creates default empty store if file doesn't exist.
 * Returns empty store if file is corrupted (logs error).
 *
 * @param {string} [filePath] - Optional path override for testing
 * @returns {Promise<DeviceStore>} The loaded device store
 */
export async function loadDevices(filePath = DEFAULT_DATA_PATH) {
  try {
    const data = await fs.readFile(filePath, 'utf8');
    const store = JSON.parse(data);

    // Validate basic structure
    if (typeof store !== 'object' || store === null) {
      throw new Error('Invalid store format: not an object');
    }

    // Ensure required fields exist with defaults if missing
    if (typeof store.version !== 'number') {
      store.version = 1;
    }
    if (typeof store.lastDiscovery !== 'string') {
      store.lastDiscovery = new Date().toISOString();
    }
    if (typeof store.devices !== 'object' || store.devices === null) {
      store.devices = {};
    }

    console.log(`[persistence] Loaded ${Object.keys(store.devices).length} devices from ${filePath}`);
    return store;
  } catch (err) {
    if (err.code === 'ENOENT') {
      // File doesn't exist - return empty store (first run)
      console.log(`[persistence] No existing data file at ${filePath}, starting fresh`);
      return createEmptyStore();
    }

    if (err instanceof SyntaxError) {
      // Corrupted JSON - log error and return empty store
      console.error(`[persistence] Corrupted JSON in ${filePath}: ${err.message}`);
      console.error('[persistence] Returning empty store due to corruption');
      return createEmptyStore();
    }

    // Other errors (permission issues, etc.) - log and return empty store
    console.error(`[persistence] Error loading ${filePath}: ${err.message}`);
    console.error('[persistence] Returning empty store due to read error');
    return createEmptyStore();
  }
}

/**
 * Save devices to persistent storage.
 * Uses atomic write (temp file + rename) to prevent corruption.
 *
 * @param {DeviceStore} store - The device store to save
 * @param {string} [filePath] - Optional path override for testing
 * @returns {Promise<void>}
 * @throws {Error} If write fails
 */
export async function saveDevices(store, filePath = DEFAULT_DATA_PATH) {
  // Ensure the directory exists
  await ensureDirectory(filePath);

  // Generate temp file path in same directory for atomic rename
  const tempPath = `${filePath}.tmp.${Date.now()}`;

  try {
    // Serialize with pretty printing for debugging
    const data = JSON.stringify(store, null, 2);

    // Write to temp file
    await fs.writeFile(tempPath, data, 'utf8');

    // Atomic rename (synchronous to ensure atomicity on POSIX)
    renameSync(tempPath, filePath);

    console.log(`[persistence] Saved ${Object.keys(store.devices).length} devices to ${filePath}`);
  } catch (err) {
    // Clean up temp file if it exists
    try {
      await fs.unlink(tempPath);
    } catch {
      // Ignore cleanup errors
    }

    console.error(`[persistence] Error saving to ${filePath}: ${err.message}`);
    throw err;
  }
}

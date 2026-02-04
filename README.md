# WeMo Local Control Server

A Docker-based Node.js server that provides local network control for WeMo smart devices via a mobile-optimized web interface.

## WeMo Cloud Shutdown - January 31, 2026

**Belkin is shutting down WeMo cloud services on January 31, 2026.** After this date, the WeMo app, Alexa integration, and Google Home integration will stop working for most WeMo devices (those released between August 2015 and November 2023).

This project keeps your WeMo devices working by controlling them locally over your network—no cloud required.

**Your options after the shutdown:**
- **This project** - Run your own local control server (what you're looking at)
- **HomeKit** - If you have Apple devices, add your WeMo devices to HomeKit *before* January 31, 2026
- **Home Assistant** - Another local control option with WeMo integration

See [Belkin's announcement](https://www.macrumors.com/2025/07/10/belkin-ending-wemo-support/) for details.

## Features

- Local network control (no cloud dependency)
- Mobile-first responsive web UI
- Real-time device state updates via Server-Sent Events
- Auto-discovery of WeMo devices via UPnP/SSDP
- Persistent device list across restarts
- Lightweight (<50KB total payload)

## Quick Start

```bash
# Clone and start
git clone https://github.com/richdooz/wemo-local-control.git
cd wemo-local-control
chmod 777 data/
docker compose up -d

# View logs
docker logs wemo-control -f
```

Access the web UI at `http://<your-server-ip>:3000`

## Requirements

- Docker with Compose
- Host network mode (required for UPnP multicast discovery)
- WeMo devices on the same local network

## Architecture

```
├── server.js           # Express server, SSE, API routes
├── wemo-manager.js     # Device discovery and communication
├── persistence.js      # Atomic JSON file storage
├── public/
│   ├── index.html      # Single-page application
│   ├── style.css       # Mobile-first CSS
│   └── app.js          # Vanilla JS frontend
└── data/
    └── devices.json    # Persisted device state
```

## API

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/devices` | List all devices |
| POST | `/api/devices/:udn/state` | Set state `{"state": 0\|1}` |
| GET | `/api/devices/:udn` | Get single device |
| POST | `/api/discover` | Trigger discovery |
| GET | `/events` | SSE stream for real-time updates |
| GET | `/health` | Health check |

## Configuration

| Variable | Default | Description |
|----------|---------|-------------|
| PORT | 3000 | Server port |
| POLL_INTERVAL | 30 | Seconds between state polls |
| DISCOVERY_INTERVAL | 60 | Minutes between discoveries |
| LOG_LEVEL | info | debug, info, warn, error |

## Why Local Control?

With Belkin killing WeMo cloud services, local control is now the only way to keep your devices working. This server:
- **Works after January 31, 2026** when Belkin's cloud shuts down
- Responds instantly (no round-trip to cloud)
- Works without internet access
- Simple web UI accessible from any device on your network

## Browser Support

iOS Safari 15+, Chrome Android 90+

## License

MIT

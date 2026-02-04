# WeMo Local Control Server

A Docker-based Node.js server that provides local network control for WeMo smart devices via a mobile-optimized web interface. Replaces WeMo's unreliable cloud functionality with fast, local control.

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

WeMo's cloud service is notoriously unreliable. This server:
- Works when Belkin's servers are down
- Responds instantly (no round-trip to cloud)
- Keeps working if Belkin discontinues cloud support
- Doesn't require internet access

## Browser Support

iOS Safari 15+, Chrome Android 90+

## License

MIT

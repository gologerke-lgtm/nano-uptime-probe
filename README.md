# nano-uptime-probe

Zero-dependency Node.js HTTP/HTTPS uptime prober, SLA latency percentile tracker (`p50`/`p95`), TLS/SSL certificate chain inspector, and live HTML status dashboard.

## Features

- **Zero external dependencies**: Built strictly on `node:http`, `node:https`, `node:tls`, and `node:util`.
- **SLA & Latency Percentiles**: Tracks uptime percentage, consecutive failure thresholds (`UP`, `DEGRADED`, `DOWN`), and `last` / `p50` / `p95` response times.
- **TLS/SSL Certificate & Chain Inspector**: Inspects full peer certificate chains, ciphers, protocol versions, and flags `SSL_EXPIRING` (< 14 days) or `SSL_EXPIRED`.
- **Live HTML Status Page (`GET /`)**: Built-in dark-mode status dashboard with auto-refresh, one-click `Run Probe Now` (`POST /check`), and inline `Inspect TLS` (`GET /tls?url=...`).

## HTTP Endpoints

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/` | Live HTML status dashboard (returns JSON if `Accept: application/json`) |
| `GET` | `/sla` | JSON SLA report (`200` when `UP`/`DEGRADED`, `503` when `DOWN`) |
| `GET` | `/tls?url=<https://...>` | Inspects TLS protocol, cipher, expiry days, and full certificate chain |
| `POST` | `/check` | Triggers an immediate probe sweep across all targets and returns JSON |

## Quick Start

```bash
# Start server + live status page on http://127.0.0.1:4000
node bin/uptime-probe.js --targets https://example.com,https://github.com --port 4000

# Run a single probe sweep and exit
node bin/uptime-probe.js --targets https://example.com --once

# Run unit and integration tests
npm test



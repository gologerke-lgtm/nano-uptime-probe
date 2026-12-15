# nano-uptime-probe

Zero-dependency Node.js HTTP/HTTPS uptime prober, SLA latency percentile tracker (`p50`/`p95`), TLS/SSL certificate chain inspector, webhook alerter, and live HTML status dashboard.

## Features

- **Zero external dependencies**: Built strictly on `node:http`, `node:https`, `node:tls`, `node:net`, `node:crypto`, and `node:util`.
- **SLA & Latency Percentiles**: Tracks uptime percentage, consecutive failure thresholds (`UP`, `DEGRADED`, `DOWN`), and `last` / `p50` / `p95` response times.
- **TLS/SSL Certificate & Chain Inspector**: Inspects full peer certificate chains, ciphers, protocol versions, and flags `SSL_EXPIRING` (< 14 days) or `SSL_EXPIRED`.
- **Webhook Alerting & Incident Timeline**: Tracks `OUTAGE` and `SSL_EXPIRING`/`SSL_EXPIRED` state transitions, records resolution durations, and dispatches JSON POST webhooks (`INCIDENT_OPENED`, `INCIDENT_RESOLVED`, `SSL_EXPIRING`, `SSL_RENEWED`).
- **Live HTML Status Page (`GET /`)**: Built-in dark-mode status dashboard with auto-refresh, incident timeline, one-click `Run Probe Now` (`POST /check`), and inline `Inspect TLS` (`GET /tls?url=...`).

## HTTP Endpoints

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/` | Live HTML status dashboard & incident timeline (returns JSON if `Accept: application/json`) |
| `GET` | `/sla` | JSON SLA report (`200` when `UP`/`DEGRADED`, `503` when `DOWN`) |
| `GET` | `/incidents` | JSON incident timeline (`OPEN`/`RESOLVED`) and webhook delivery log |
| `GET` | `/tls?url=<https://...>` | Inspects TLS protocol, cipher, expiry days, and full certificate chain |
| `POST` | `/check` | Triggers an immediate probe sweep across all targets and returns JSON |

## Quick Start

```bash
# Start server + live status page on http://127.0.0.1:4000
node bin/cli.js --targets https://example.com,https://github.com --port 4000

# Enable webhook alerts and persistent NDJSON incident storage
node bin/cli.js --targets https://example.com --webhook https://example.com --incidents-file ./data/incidents.ndjson --warn-days 14

# Run a single probe sweep and exit
node bin/cli.js --targets https://example.com --once

# Run unit and integration tests
npm test


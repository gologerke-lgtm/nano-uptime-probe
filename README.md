# nano-uptime-probe v1.0.0

Zero-dependency synthetic HTTP uptime, TLS certificate expiry, and SLA probe monitor built with native Node.js modules (`node:http`, `node:tls`, `node:util`).

## Features
- **Consecutive Failure Flap Protection**: Transitions `UP -> DEGRADED -> DOWN` only after `--fail-threshold` consecutive failures.
- **TLS Certificate Expiry Inspection**: Uses `node:tls` to report `certExpiryDays` on HTTPS targets.
- **Rolling SLA & Latency Percentiles**: Tracks `uptimePercent`, `p50`, and `p95` response latencies per target.
- **HTTP SLA API & One-Shot CLI**: Serve live JSON over `GET /sla` or run single CI/CD checks with `--once`.

## Quick Start

```bash
# One-shot check against your running nano-pulse-monitor
node bin/cli.js --once --targets http://localhost:3000/health


# Continuous SLA daemon on port 4000
node bin/cli.js --port 4000 --interval 5000 --fail-threshold 2 --targets http://localhost:3000/health

```

## Testing
```bash
npm test
```

const tls = require("node:tls");

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return Number(sorted[Math.max(0, Math.min(idx, sorted.length - 1))].toFixed(2));
}

function checkTlsExpiry(hostname, port = 443, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const socket = tls.connect(
      { host: hostname, port, servername: hostname, rejectUnauthorized: false },
      () => {
        const cert = socket.getPeerCertificate();
        socket.end();
        if (!cert || !cert.valid_to) return resolve(null);
        const days = Math.floor((Date.parse(cert.valid_to) - Date.now()) / 86_400_000);
        resolve(Number.isFinite(days) ? days : null);
      }
    );
    socket.setTimeout(timeoutMs, () => {
      socket.destroy();
      resolve(null);
    });
    socket.on("error", () => resolve(null));
  });
}

class UptimeProber {
  constructor(options = {}) {
    this.intervalMs = Number(options.intervalMs || 5000);
    this.timeoutMs = Number(options.timeoutMs || 3000);
    this.failThreshold = Number(options.failThreshold || 2);
    this.maxSamples = Number(options.maxSamples || 100);
    this.timer = null;
    this.onReport = typeof options.onReport === "function" ? options.onReport : null;

    this.targets = (options.targets || []).map((t) => {
      const obj = typeof t === "string" ? { url: t } : { ...t };
      return {
        ...obj,
        name: obj.name || null,
        method: (obj.method || "GET").toUpperCase(),
        headers: obj.headers && typeof obj.headers === "object" ? { ...obj.headers } : {},
        timeoutMs: obj.timeoutMs != null ? Number(obj.timeoutMs) : this.timeoutMs,
      };
    });

    this.state = new Map();
    for (const target of this.targets) {
      this.state.set(target.url, {
        url: target.url,
        name: target.name,
        expectStatus: target.expectStatus || null,
        totalChecks: 0,
        successfulChecks: 0,
        consecutiveFailures: 0,
        status: "PENDING",
        lastStatus: null,
        lastError: null,
        lastCheckedAt: null,
        certExpiryDays: null,
        latencies: [],
      });
    }
  }

  async checkOnce() {
    await Promise.all(
      this.targets.map(async (target) => {
        const entry = this.state.get(target.url);
        const parsed = new URL(target.url);
        const t0 = performance.now();

        try {
          const res = await fetch(target.url, {
            method: target.method,
            headers: target.headers,
            signal: AbortSignal.timeout(target.timeoutMs),
          });
          const latencyMs = Number((performance.now() - t0).toFixed(2));
          const ok = target.expectStatus
            ? res.status === Number(target.expectStatus)
            : res.ok;

          entry.totalChecks++;
          entry.lastCheckedAt = new Date().toISOString();
          entry.lastStatus = res.status;
          entry.latencies.push(latencyMs);
          if (entry.latencies.length > this.maxSamples) entry.latencies.shift();

          if (parsed.protocol === "https:" && entry.certExpiryDays === null) {
            entry.certExpiryDays = await checkTlsExpiry(
              parsed.hostname,
              Number(parsed.port || 443),
              target.timeoutMs
            );
          }

          if (ok) {
            entry.successfulChecks++;
            entry.consecutiveFailures = 0;
            entry.lastError = null;
            entry.status = "UP";
          } else {
            entry.consecutiveFailures++;
            entry.lastError = "HTTP_" + res.status;
            entry.status =
              entry.consecutiveFailures >= this.failThreshold ? "DOWN" : "DEGRADED";
          }
        } catch (err) {
          const latencyMs = Number((performance.now() - t0).toFixed(2));
          entry.totalChecks++;
          entry.lastCheckedAt = new Date().toISOString();
          entry.lastStatus = 0;
          entry.lastError = err.name || "ERR_NETWORK";
          entry.consecutiveFailures++;
          entry.latencies.push(latencyMs);
          if (entry.latencies.length > this.maxSamples) entry.latencies.shift();
          entry.status =
            entry.consecutiveFailures >= this.failThreshold ? "DOWN" : "DEGRADED";
        }
      })
    );
    const report = this.getReport();
    if (this.onReport) {
      await this.onReport(report);
    }
    return report;
  }

  start() {
    if (this.timer) return;
    this.checkOnce();
    this.timer = setInterval(() => this.checkOnce(), this.intervalMs);
    this.timer.unref();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  getReport() {
    const targets = [...this.state.values()].map((entry) => {
      const uptimePercent =
        entry.totalChecks === 0
          ? 100
          : Number(((entry.successfulChecks / entry.totalChecks) * 100).toFixed(2));
      const lastLatency = entry.latencies.length
        ? entry.latencies[entry.latencies.length - 1]
        : 0;

      return {
        url: entry.url,
        ...(entry.name ? { name: entry.name } : {}),
        status: entry.status,
        uptimePercent,
        totalChecks: entry.totalChecks,
        consecutiveFailures: entry.consecutiveFailures,
        lastStatus: entry.lastStatus,
        lastError: entry.lastError,
        lastCheckedAt: entry.lastCheckedAt,
        certExpiryDays: entry.certExpiryDays,
        latencyMs: {
          last: lastLatency,
          p50: percentile(entry.latencies, 50),
          p95: percentile(entry.latencies, 95),
        },
      };
    });

    const anyDown = targets.some((t) => t.status === "DOWN");
    const anyDegraded = targets.some((t) => t.status === "DEGRADED");
    const overallStatus = anyDown ? "DOWN" : anyDegraded ? "DEGRADED" : "UP";

    return {
      timestamp: new Date().toISOString(),
      overallStatus,
      failThreshold: this.failThreshold,
      targets,
    };
  }
}

module.exports = { UptimeProber, percentile, checkTlsExpiry };

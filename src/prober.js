const tls = require("node:tls");
const { URL } = require("node:url");
const { performance } = require("node:perf_hooks");

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(Math.ceil((p / 100) * sorted.length) - 1, sorted.length - 1);
  return Number(sorted[Math.max(0, idx)].toFixed(2));
}

function checkTlsExpiry(hostname, port = 443, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const socket = tls.connect(
      { host: hostname, port, servername: hostname, rejectUnauthorized: false },
      () => {
        const cert = socket.getPeerCertificate();
        socket.end();
        if (!cert || !cert.valid_to) return resolve(null);
        const expiryMs = Date.parse(cert.valid_to);
        if (Number.isNaN(expiryMs)) return resolve(null);
        const daysRemaining = Math.floor((expiryMs - Date.now()) / 86_400_000);
        resolve(daysRemaining);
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
    this.targets = (options.targets || []).map((t) =>
      typeof t === "string" ? { url: t } : t
    );
    this.intervalMs = Number(options.intervalMs || 5000);
    this.timeoutMs = Number(options.timeoutMs || 3000);
    this.failThreshold = Number(options.failThreshold || 2);
    this.maxSamples = Number(options.maxSamples || 100);
    this.timer = null;
    this.onReport = typeof options.onReport === "function" ? options.onReport : null;
    this.state = new Map();

    for (const target of this.targets) {
      this.state.set(target.url, {
        url: target.url,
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
            signal: AbortSignal.timeout(this.timeoutMs),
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
              this.timeoutMs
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
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }

  getReport() {
    const targets = [...this.state.values()].map((e) => {
      const sorted = [...e.latencies].sort((a, b) => a - b);
      const uptimePercent =
        e.totalChecks > 0
          ? Number(((e.successfulChecks / e.totalChecks) * 100).toFixed(2))
          : 100;
      return {
        url: e.url,
        status: e.status,
        uptimePercent,
        totalChecks: e.totalChecks,
        consecutiveFailures: e.consecutiveFailures,
        lastStatus: e.lastStatus,
        lastError: e.lastError,
        lastCheckedAt: e.lastCheckedAt,
        certExpiryDays: e.certExpiryDays,
        latencyMs: {
          last: e.latencies.length ? e.latencies[e.latencies.length - 1] : 0,
          p50: percentile(sorted, 50),
          p95: percentile(sorted, 95),
        },
      };
    });

    const anyDown = targets.some((t) => t.status === "DOWN");
    const anyDegraded = targets.some((t) => t.status === "DEGRADED");

    return {
      timestamp: new Date().toISOString(),
      overallStatus: anyDown ? "DOWN" : anyDegraded ? "DEGRADED" : "UP",
      failThreshold: this.failThreshold,
      targets,
    };
  }
}

module.exports = { UptimeProber, checkTlsExpiry };

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

class IncidentTracker {
  constructor(options = {}) {
    this.webhookUrl = options.webhookUrl || null;
    this.webhookHeaders = options.webhookHeaders || {};
    this.webhookTimeoutMs = Number(options.webhookTimeoutMs || 4000);
    this.warnDays = Number(options.warnDays ?? 14);
    this.maxIncidents = Number(options.maxIncidents || 100);
    this.storageFile = options.storageFile ? path.resolve(options.storageFile) : null;
    this.incidents = [];
    this.openOutages = new Map();
    this.openTlsAlerts = new Map();
    this.deliveries = [];

    if (this.storageFile) {
      this._loadFromDisk();
    }
  }

  _loadFromDisk() {
    if (!fs.existsSync(this.storageFile)) return;
    const raw = fs.readFileSync(this.storageFile, "utf8");
    const byId = new Map();

    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const entry = JSON.parse(trimmed);
        if (entry && entry.incident && entry.incident.id) {
          byId.set(entry.incident.id, entry.incident);
        }
      } catch {
        // Skip malformed NDJSON lines
      }
    }

    const hydrated = [...byId.values()].reverse().slice(0, this.maxIncidents);
    this.incidents = hydrated;

    for (const inc of hydrated) {
      if (inc.status === "OPEN") {
        if (inc.type === "OUTAGE") {
          this.openOutages.set(inc.url, inc);
        } else if (inc.type === "SSL_EXPIRING" || inc.type === "SSL_EXPIRED") {
          this.openTlsAlerts.set(inc.url, inc);
        }
      }
    }
  }

  _persist(event, incident) {
    if (!this.storageFile) return;
    fs.mkdirSync(path.dirname(this.storageFile), { recursive: true });
    fs.appendFileSync(this.storageFile, `${JSON.stringify({ event, incident })}\n`, "utf8");
  }

  _record(incident) {
    this.incidents.unshift(incident);
    if (this.incidents.length > this.maxIncidents) {
      this.incidents.length = this.maxIncidents;
    }
  }

  async _dispatch(event, incident) {
    if (!this.webhookUrl) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.webhookTimeoutMs);
    const entry = {
      id: crypto.randomUUID(),
      event,
      incidentId: incident.id,
      url: incident.url,
      webhookUrl: this.webhookUrl,
      sentAt: new Date().toISOString(),
      ok: false,
      status: null,
      error: null
    };

    try {
      const res = await fetch(this.webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "nano-uptime-probe/1.0",
          ...this.webhookHeaders
        },
        body: JSON.stringify({ event, incident }),
        signal: controller.signal
      });
      entry.status = res.status;
      entry.ok = res.ok;
      if (!res.ok) entry.error = `HTTP ${res.status}`;
    } catch (err) {
      entry.error = err.message || "WEBHOOK_FAILED";
    } finally {
      clearTimeout(timer);
    }

    this.deliveries.unshift(entry);
    if (this.deliveries.length > this.maxIncidents) {
      this.deliveries.length = this.maxIncidents;
    }
    return entry;
  }

  async evaluate(report) {
    const events = [];
    const now = report.timestamp || new Date().toISOString();

    for (const target of report.targets || []) {
      const existingOutage = this.openOutages.get(target.url);

      if (target.status === "DOWN" && !existingOutage) {
        const incident = {
          id: crypto.randomUUID(),
          url: target.url,
          type: "OUTAGE",
          status: "OPEN",
          startedAt: now,
          resolvedAt: null,
          durationMs: null,
          reason: target.lastError || (target.lastStatus ? `HTTP ${target.lastStatus}` : "DOWN")
        };
        this.openOutages.set(target.url, incident);
        this._record(incident);
        this._persist("INCIDENT_OPENED", incident);
        events.push({ event: "INCIDENT_OPENED", incident });
        await this._dispatch("INCIDENT_OPENED", incident);
      } else if (target.status === "UP" && existingOutage) {
        existingOutage.status = "RESOLVED";
        existingOutage.resolvedAt = now;
        existingOutage.durationMs = Math.max(0, Date.parse(now) - Date.parse(existingOutage.startedAt));
        this.openOutages.delete(target.url);
        this._persist("INCIDENT_RESOLVED", existingOutage);
        events.push({ event: "INCIDENT_RESOLVED", incident: existingOutage });
        await this._dispatch("INCIDENT_RESOLVED", existingOutage);
      }

      if (typeof target.certExpiryDays === "number") {
        const existingTls = this.openTlsAlerts.get(target.url);
        if (target.certExpiryDays < this.warnDays && !existingTls) {
          const tlsType = target.certExpiryDays < 0 ? "SSL_EXPIRED" : "SSL_EXPIRING";
          const tlsIncident = {
            id: crypto.randomUUID(),
            url: target.url,
            type: tlsType,
            status: "OPEN",
            startedAt: now,
            resolvedAt: null,
            durationMs: null,
            reason: `Certificate expires in ${target.certExpiryDays} days`
          };
          this.openTlsAlerts.set(target.url, tlsIncident);
          this._record(tlsIncident);
          this._persist(tlsType, tlsIncident);
          events.push({ event: tlsType, incident: tlsIncident });
          await this._dispatch(tlsType, tlsIncident);
        } else if (target.certExpiryDays >= this.warnDays && existingTls) {
          existingTls.status = "RESOLVED";
          existingTls.resolvedAt = now;
          existingTls.durationMs = Math.max(0, Date.parse(now) - Date.parse(existingTls.startedAt));
          this.openTlsAlerts.delete(target.url);
          this._persist("SSL_RENEWED", existingTls);
          events.push({ event: "SSL_RENEWED", incident: existingTls });
          await this._dispatch("SSL_RENEWED", existingTls);
        }
      }
    }

    return events;
  }

  getSummary() {
    return {
      openCount: this.openOutages.size + this.openTlsAlerts.size,
      totalCount: this.incidents.length,
      webhookConfigured: Boolean(this.webhookUrl),
      storageFile: this.storageFile,
      incidents: this.incidents,
      deliveries: this.deliveries
    };
  }
}

module.exports = { IncidentTracker };

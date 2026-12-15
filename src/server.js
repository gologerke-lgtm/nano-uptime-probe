const http = require("node:http");
const { UptimeProber } = require("./prober");
const { inspectTlsChain } = require("./tls-inspector");
const { renderStatusHtml } = require("./status-page");
const { IncidentTracker } = require("./incidents");

function createUptimeServer(options = {}) {
  const warnDays = options.warnDays ?? 14;
  const incidentTracker = new IncidentTracker({
    webhookUrl: options.webhookUrl || null,
    webhookHeaders: options.webhookHeaders || {},
    webhookTimeoutMs: options.webhookTimeoutMs,
    storageFile: options.storageFile || null,
    warnDays
  });

  const userOnReport = typeof options.onReport === "function" ? options.onReport : null;
  const prober = new UptimeProber({
    ...options,
    onReport: async (report) => {
      await incidentTracker.evaluate(report);
      if (userOnReport) await userOnReport(report);
    }
  });

  const server = http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url, "http://localhost");
    const pathname = parsedUrl.pathname;

    if (pathname === "/" && req.method === "GET") {
      const accept = req.headers.accept || "";
      const report = prober.getReport();
      const statusCode = report.overallStatus === "DOWN" ? 503 : 200;

      if (accept.includes("application/json")) {
        res.writeHead(statusCode, { "Content-Type": "application/json" });
        res.end(JSON.stringify(report, null, 2));
      } else {
        res.writeHead(statusCode, { "Content-Type": "text/html; charset=utf-8" });
        res.end(renderStatusHtml(report, incidentTracker.getSummary()));
      }
      return;
    }

    if (pathname === "/sla" && req.method === "GET") {
      const report = prober.getReport();
      const statusCode = report.overallStatus === "DOWN" ? 503 : 200;
      res.writeHead(statusCode, { "Content-Type": "application/json" });
      res.end(JSON.stringify(report, null, 2));
      return;
    }

    if (pathname === "/incidents" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(incidentTracker.getSummary(), null, 2));
      return;
    }

    if (pathname === "/tls" && req.method === "GET") {
      const target = parsedUrl.searchParams.get("url");
      if (!target) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Missing required query parameter: url" }));
        return;
      }
      try {
        const result = await inspectTlsChain(target, { warnDays });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(result, null, 2));
      } catch (err) {
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err.message, url: target }));
      }
      return;
    }

    if (pathname === "/check" && req.method === "POST") {
      const report = await prober.checkOnce();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(report, null, 2));
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Not Found" }));
  });

  return { prober, server, incidentTracker };
}

module.exports = {
  createUptimeServer,
  UptimeProber,
  inspectTlsChain,
  renderStatusHtml,
  IncidentTracker
};

const http = require("node:http");
const { UptimeProber } = require("./prober");

function createUptimeServer(options = {}) {
  const prober = new UptimeProber(options);

  const server = http.createServer(async (req, res) => {
    if (req.url === "/sla" || req.url === "/") {
      const report = prober.getReport();
      const statusCode = report.overallStatus === "DOWN" ? 503 : 200;
      res.writeHead(statusCode, { "Content-Type": "application/json" });
      res.end(JSON.stringify(report, null, 2));
      return;
    }

    if (req.url === "/check" && req.method === "POST") {
      const report = await prober.checkOnce();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(report, null, 2));
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Not Found" }));
  });

  return { prober, server };
}

module.exports = { createUptimeServer, UptimeProber };

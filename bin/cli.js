#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const { parseArgs } = require("node:util");
const { createUptimeServer } = require("../src/server");

const { values } = parseArgs({
  options: {
    config: { type: "string", short: "c", default: "" },
    port: { type: "string", short: "p", default: "" },
    targets: { type: "string", short: "t", default: "" },
    interval: { type: "string", short: "i", default: "" },
    timeout: { type: "string", default: "" },
    "fail-threshold": { type: "string", short: "f", default: "" },
    webhook: { type: "string", short: "w", default: "" },
    "warn-days": { type: "string", default: "" },
    "incidents-file": { type: "string", default: "" },
    once: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});

if (values.help) {
  console.log(`Usage: nano-uptime [options]

Options:
  -c, --config <path>            JSON config file (supports per-target headers/timeouts)
  -p, --port <number>            HTTP server port (default: 4000)
  -t, --targets <urls>           Comma-separated HTTP/HTTPS URLs to monitor
  -i, --interval <ms>            Probe interval in ms (default: 5000)
      --timeout <ms>             Default per-request timeout in ms (default: 3000)
  -f, --fail-threshold <count>   Consecutive failures before DOWN (default: 2)
  -w, --webhook <url>            Optional HTTP/HTTPS webhook URL for incident alerts
      --warn-days <days>         TLS certificate expiry alert threshold in days (default: 14)
      --incidents-file <path>    Optional NDJSON file path for persistent incident history
      --once                     Run a single probe sweep, print JSON, and exit
  -h, --help                     Show this help message`);
  process.exit(0);
}

let fileCfg = {};
if (values.config) {
  const cfgPath = path.resolve(values.config);
  fileCfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
}

const cliTargets = values.targets
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const targets = cliTargets.length ? cliTargets : (fileCfg.targets || []);

if (!targets.length) {
  console.error("Error: At least one target URL is required (--targets https://example.com or --config config.json)");
  process.exit(1);
}

const port = Number(values.port || fileCfg.port || 4000);
const intervalMs = Number(values.interval || fileCfg.intervalMs || 5000);
const timeoutMs = Number(values.timeout || fileCfg.timeoutMs || 3000);
const failThreshold = Number(values["fail-threshold"] || fileCfg.failThreshold || 2);
const webhookUrl = values.webhook.trim() || fileCfg.webhookUrl || null;
const webhookHeaders = fileCfg.webhookHeaders || {};
const warnDays = Number(values["warn-days"] || fileCfg.warnDays || 14);
const storageFile = values["incidents-file"].trim() || fileCfg.storageFile || null;

const { prober, server } = createUptimeServer({
  targets,
  intervalMs,
  timeoutMs,
  failThreshold,
  webhookUrl,
  webhookHeaders,
  warnDays,
  storageFile,
});

if (values.once) {
  prober.checkOnce().then((report) => {
    console.log(JSON.stringify(report, null, 2));
    process.exit(report.overallStatus === "DOWN" ? 1 : 0);
  });
} else {
  prober.start();
  server.listen(port, () => {
    console.log(`nano-uptime-probe listening on http://127.0.0.1:${port} (targets: ${targets.length})`);
  });
}

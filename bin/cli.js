#!/usr/bin/env node
const { parseArgs } = require("node:util");
const { createUptimeServer } = require("../src/server");

const { values } = parseArgs({
  options: {
    port: { type: "string", short: "p", default: "4000" },
    targets: { type: "string", short: "t", default: "" },
    interval: { type: "string", short: "i", default: "5000" },
    "fail-threshold": { type: "string", short: "f", default: "2" },
    once: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});

if (values.help) {
  console.log(`Usage: nano-uptime [options]

Options:
  -p, --port <number>            HTTP SLA server port (default: 4000)
  -t, --targets <urls>           Comma-separated HTTP/HTTPS URLs to monitor
  -i, --interval <ms>            Probe interval in ms (default: 5000)
  -f, --fail-threshold <count>   Consecutive failures before DOWN (default: 2)
      --once                     Run a single probe sweep, print JSON, and exit
  -h, --help                     Show this help message`);
  process.exit(0);
}

const targets = values.targets
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

if (!targets.length) {
  console.error("Error: At least one target URL is required (--targets https://example.com)");
  process.exit(1);
}

const { prober, server } = createUptimeServer({
  targets,
  intervalMs: Number(values.interval),
  failThreshold: Number(values["fail-threshold"]),
});

if (values.once) {
  prober.checkOnce().then((report) => {
    console.log(JSON.stringify(report, null, 2));
    process.exit(report.overallStatus === "DOWN" ? 1 : 0);
  });
} else {
  const port = Number(values.port);
  prober.start();
  server.listen(port, () => {
    console.log(`nano-uptime-probe listening on http://127.0.0.1:${port}/sla (targets: ${targets.length})`);
  });
}

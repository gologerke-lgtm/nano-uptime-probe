const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const execFileAsync = promisify(execFile);
const { UptimeProber } = require("../src/prober");

test("UptimeProber sends per-target custom headers, methods, and honors per-target timeoutMs", async () => {
  const srv = http.createServer((req, res) => {
    if (req.url === "/auth") {
      if (req.headers.authorization === "Bearer secret-token" && req.headers["x-probe-id"] === "edge-1") {
        res.writeHead(200);
        res.end("authorized");
      } else {
        res.writeHead(401);
        res.end("unauthorized");
      }
      return;
    }

    if (req.url === "/slow") {
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200);
          res.end("too late");
        }
      }, 250);
      return;
    }

    res.writeHead(404);
    res.end("not found");
  });

  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const baseUrl = `http://127.0.0.1:${srv.address().port}`;

  try {
    const prober = new UptimeProber({
      timeoutMs: 2000,
      failThreshold: 1,
      targets: [
        {
          name: "Authenticated API",
          url: `${baseUrl}/auth`,
          headers: {
            Authorization: "Bearer secret-token",
            "X-Probe-Id": "edge-1"
          }
        },
        {
          name: "Strict Timeout Endpoint",
          url: `${baseUrl}/slow`,
          timeoutMs: 60
        }
      ]
    });

    const report = await prober.checkOnce();
    const authTarget = report.targets.find((t) => t.url === `${baseUrl}/auth`);
    const slowTarget = report.targets.find((t) => t.url === `${baseUrl}/slow`);

    assert.equal(authTarget.name, "Authenticated API");
    assert.equal(authTarget.status, "UP");
    assert.equal(authTarget.lastStatus, 200);

    assert.equal(slowTarget.name, "Strict Timeout Endpoint");
    assert.equal(slowTarget.status, "DOWN");
    assert.match(slowTarget.lastError, /TimeoutError|AbortError/);
  } finally {
    srv.close();
  }
});

test("CLI --config loads per-target headers and options from JSON file", async () => {
  const srv = http.createServer((req, res) => {
    if (req.headers["x-api-key"] === "cfg-key-99" && req.method === "HEAD") {
      res.writeHead(204);
      res.end();
    } else {
      res.writeHead(403);
      res.end();
    }
  });

  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const baseUrl = `http://127.0.0.1:${srv.address().port}`;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nano-cfg-"));
  const cfgPath = path.join(tmpDir, "probe.config.json");

  fs.writeFileSync(
    cfgPath,
    JSON.stringify({
      failThreshold: 1,
      targets: [
        {
          name: "Head Healthcheck",
          url: `${baseUrl}/health`,
          method: "HEAD",
          expectStatus: 204,
          headers: { "X-Api-Key": "cfg-key-99" }
        }
      ]
    }, null, 2)
  );

  try {
    const { stdout: out } = await execFileAsync(process.execPath, [
      path.resolve("bin/cli.js"),
      "--config",
      cfgPath,
      "--once"
    ], { encoding: "utf8" });

    const report = JSON.parse(out);
    assert.equal(report.overallStatus, "UP");
    assert.equal(report.targets[0].name, "Head Healthcheck");
    assert.equal(report.targets[0].lastStatus, 204);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    srv.close();
  }
});

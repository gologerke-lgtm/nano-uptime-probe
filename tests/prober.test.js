const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const execFileAsync = promisify(execFile);
const { createUptimeServer } = require("../src/server");

test("UptimeProber enforces consecutive failThreshold before marking DOWN", async () => {
  let failMode = false;
  const upstream = http.createServer((req, res) => {
    res.writeHead(failMode ? 503 : 200);
    res.end(failMode ? "err" : "ok");
  });
  await new Promise((r) => upstream.listen(0, r));
  const upPort = upstream.address().port;
  const targetUrl = "http://127.0.0.1:" + upPort + "/ping";

  const { prober, server } = createUptimeServer({
    targets: [targetUrl],
    failThreshold: 2,
  });
  await new Promise((r) => server.listen(0, r));
  const slaPort = server.address().port;

  // 1. Healthy check -> UP (100%)
  const r1 = await prober.checkOnce();
  assert.equal(r1.overallStatus, "UP");
  assert.equal(r1.targets[0].uptimePercent, 100);

  // 2. First failure -> DEGRADED (flap protection)
  failMode = true;
  const r2 = await prober.checkOnce();
  assert.equal(r2.overallStatus, "DEGRADED");
  assert.equal(r2.targets[0].consecutiveFailures, 1);

  // 3. Second consecutive failure -> DOWN + HTTP 503 on /sla
  const r3 = await prober.checkOnce();
  assert.equal(r3.overallStatus, "DOWN");
  assert.equal(r3.targets[0].consecutiveFailures, 2);

  const slaRes = await fetch("http://127.0.0.1:" + slaPort + "/sla");
  assert.equal(slaRes.status, 503);

  // 4. Recovery -> UP
  failMode = false;
  const r4 = await prober.checkOnce();
  assert.equal(r4.overallStatus, "UP");
  assert.equal(r4.targets[0].consecutiveFailures, 0);

  await new Promise((r) => server.close(r));
  upstream.closeAllConnections(); await new Promise((r) => upstream.close(r));
});

test("CLI --once probes target and exits 0 when UP", async () => {
  const upstream = http.createServer((req, res) => {
    res.writeHead(200);
    res.end("healthy");
  });
  await new Promise((r) => upstream.listen(0, r));
  const upPort = upstream.address().port;

  const { stdout: out } = await execFileAsync(process.execPath, ["bin/cli.js", "--once", "--targets", "http://127.0.0.1:" + upPort + "/"], { encoding: "utf8" });
  const parsed = JSON.parse(out);
  assert.equal(parsed.overallStatus, "UP");
  assert.equal(parsed.targets.length, 1);

  upstream.closeAllConnections(); await new Promise((r) => upstream.close(r));
});

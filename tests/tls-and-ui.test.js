const test = require("node:test");
const assert = require("node:assert/strict");
const https = require("node:https");
const { execFileSync } = require("node:child_process");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");
const { createUptimeServer, inspectTlsChain } = require("../src/server");

function generateSelfSignedCert(days = 30) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nano-tls-"));
  const keyPath = path.join(tmpDir, "key.pem");
  const certPath = path.join(tmpDir, "cert.pem");
  execFileSync("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes",
    "-keyout", keyPath, "-out", certPath,
    "-days", String(days),
    "-subj", "/CN=localhost"
  ], { stdio: "ignore" });
  const key = fs.readFileSync(keyPath, "utf8");
  const cert = fs.readFileSync(certPath, "utf8");
  fs.rmSync(tmpDir, { recursive: true, force: true });
  return { key, cert };
}

test("inspectTlsChain inspects live TLS handshake and flags SSL_EXPIRING when below warnDays", async () => {
  const creds = generateSelfSignedCert(5);
  const tlsServer = https.createServer(creds, (req, res) => {
    res.writeHead(200);
    res.end("ok");
  });

  await new Promise((resolve) => tlsServer.listen(0, "127.0.0.1", resolve));
  const { port } = tlsServer.address();

  try {
    const info = await inspectTlsChain(`https://127.0.0.1:${port}`, { warnDays: 14 });
    assert.equal(info.tlsEnabled, true);
    assert.equal(info.alertStatus, "SSL_EXPIRING");
    assert.ok(info.daysRemaining >= 3 && info.daysRemaining <= 5);
    assert.equal(info.chain.length, 1);
    assert.equal(info.chain[0].subject.CN, "localhost");

    const okInfo = await inspectTlsChain(`https://127.0.0.1:${port}`, { warnDays: 2 });
    assert.equal(okInfo.alertStatus, "OK");
  } finally {
    tlsServer.close();
  }
});

test("inspectTlsChain returns NO_TLS for plain http URLs", async () => {
  const info = await inspectTlsChain("http://127.0.0.1:8080");
  assert.equal(info.tlsEnabled, false);
  assert.equal(info.alertStatus, "NO_TLS");
  assert.deepEqual(info.chain, []);
});

test("createUptimeServer serves Live HTML Status Page on GET / and JSON on GET /sla and GET /tls", async () => {
  const creds = generateSelfSignedCert(45);
  const targetServer = https.createServer(creds, (req, res) => {
    res.writeHead(200);
    res.end("healthy");
  });
  await new Promise((resolve) => targetServer.listen(0, "127.0.0.1", resolve));
  const targetPort = targetServer.address().port;
  const targetUrl = `https://127.0.0.1:${targetPort}`;

  const { server } = createUptimeServer({ targets: [targetUrl], warnDays: 14 });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers.get("content-type"), /text\/html/);
    const html = await htmlRes.text();
    assert.match(html, /nano-uptime-probe/);
    assert.match(html, /Run Probe Now/);
    assert.match(html, /Inspect TLS/);

    const slaRes = await fetch(`${baseUrl}/sla`);
    assert.equal(slaRes.status, 200);
    const sla = await slaRes.json();
    assert.equal(sla.targets[0].url, targetUrl);

    const tlsRes = await fetch(`${baseUrl}/tls?url=${encodeURIComponent(targetUrl)}`);
    assert.equal(tlsRes.status, 200);
    const tlsJson = await tlsRes.json();
    assert.equal(tlsJson.alertStatus, "OK");
    assert.equal(tlsJson.chain[0].subject.CN, "localhost");

    const badTls = await fetch(`${baseUrl}/tls`);
    assert.equal(badTls.status, 400);
  } finally {
    server.close();
    targetServer.close();
  }
});

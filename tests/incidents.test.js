const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { createUptimeServer } = require("../src/server");

test("IncidentTracker records OUTAGE and RECOVERY transitions and fires HTTP webhooks", async () => {
  let targetHealthy = true;
  const receivedWebhooks = [];

  const targetServer = http.createServer((req, res) => {
    if (targetHealthy) {
      res.writeHead(200);
      res.end("ok");
    } else {
      res.writeHead(503);
      res.end("unavailable");
    }
  });

  const webhookServer = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      receivedWebhooks.push(JSON.parse(body));
      res.writeHead(200);
      res.end("received");
    });
  });

  await new Promise((r) => targetServer.listen(0, "127.0.0.1", r));
  await new Promise((r) => webhookServer.listen(0, "127.0.0.1", r));

  const targetUrl = `http://127.0.0.1:${targetServer.address().port}`;
  const webhookUrl = `http://127.0.0.1:${webhookServer.address().port}/hook`;

  const { prober, server, incidentTracker } = createUptimeServer({
    targets: [targetUrl],
    failThreshold: 2,
    webhookUrl
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Healthy check -> no incidents
    await prober.checkOnce();
    assert.equal(incidentTracker.getSummary().openCount, 0);

    // 2. Two consecutive failures -> opens OUTAGE and fires INCIDENT_OPENED webhook
    targetHealthy = false;
    await prober.checkOnce();
    assert.equal(incidentTracker.getSummary().openCount, 0);
    await prober.checkOnce();
    assert.equal(incidentTracker.getSummary().openCount, 1);
    assert.equal(receivedWebhooks.length, 1);
    assert.equal(receivedWebhooks[0].event, "INCIDENT_OPENED");
    assert.equal(receivedWebhooks[0].incident.type, "OUTAGE");

    // 3. Recovery -> closes OUTAGE and fires INCIDENT_RESOLVED webhook
    targetHealthy = true;
    await prober.checkOnce();
    assert.equal(incidentTracker.getSummary().openCount, 0);
    assert.equal(receivedWebhooks.length, 2);
    assert.equal(receivedWebhooks[1].event, "INCIDENT_RESOLVED");
    assert.equal(receivedWebhooks[1].incident.status, "RESOLVED");

    // 4. Verify GET /incidents endpoint
    const res = await fetch(`${baseUrl}/incidents`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.totalCount, 1);
    assert.equal(data.deliveries.length, 2);
  } finally {
    server.close();
    targetServer.close();
    webhookServer.close();
  }
});

test("IncidentTracker persists incidents to NDJSON and restores open/resolved state across restarts", async () => {
  const os = require("node:os");
  const path = require("node:path");
  const fs = require("node:fs");
  const { IncidentTracker } = require("../src/server");

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nano-incidents-"));
  const storageFile = path.join(tmpDir, "incidents.ndjson");

  try {
    // Session 1: Open outage for target A and target B, then resolve target A
    const tracker1 = new IncidentTracker({ storageFile });
    await tracker1.evaluate({
      timestamp: "2026-12-15T10:00:00.000Z",
      targets: [
        { url: "https://alpha.local", status: "DOWN", lastError: "TIMEOUT" },
        { url: "https://beta.local", status: "DOWN", lastStatus: 502 }
      ]
    });
    await tracker1.evaluate({
      timestamp: "2026-12-15T10:02:00.000Z",
      targets: [
        { url: "https://alpha.local", status: "UP", lastStatus: 200 },
        { url: "https://beta.local", status: "DOWN", lastStatus: 502 }
      ]
    });

    // Session 2: Simulate process restart with same NDJSON file
    const tracker2 = new IncidentTracker({ storageFile });
    const summary = tracker2.getSummary();
    assert.equal(summary.totalCount, 2);
    assert.equal(summary.openCount, 1);

    const openIncident = summary.incidents.find((i) => i.url === "https://beta.local");
    const resolvedIncident = summary.incidents.find((i) => i.url === "https://alpha.local");
    assert.equal(openIncident.status, "OPEN");
    assert.equal(resolvedIncident.status, "RESOLVED");
    assert.equal(resolvedIncident.durationMs, 120000);

    // Session 2 recovery resolves the carried-over open outage without duplicating it
    await tracker2.evaluate({
      timestamp: "2026-12-15T10:05:00.000Z",
      targets: [
        { url: "https://beta.local", status: "UP", lastStatus: 200 }
      ]
    });
    assert.equal(tracker2.getSummary().openCount, 0);
    assert.equal(tracker2.getSummary().totalCount, 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

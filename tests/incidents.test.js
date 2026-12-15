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

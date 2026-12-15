function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderStatusHtml(report, incidentSummary = null) {
  const statusColor =
    report.overallStatus === "UP"
      ? "#10b981"
      : report.overallStatus === "DEGRADED"
        ? "#f59e0b"
        : "#ef4444";

  const rows = (report.targets || [])
    .map((t) => {
      const badgeBg =
        t.status === "UP"
          ? "#064e3b;color:#6ee7b7"
          : t.status === "DEGRADED"
            ? "#78350f;color:#fcd34d"
            : "#7f1d1d;color:#fca5a5";
      const certLabel =
        t.certExpiryDays == null
          ? "N/A"
          : t.certExpiryDays < 0
            ? `EXPIRED (${t.certExpiryDays}d)`
            : `${t.certExpiryDays}d left`;
      const certWarn =
        t.certExpiryDays != null && t.certExpiryDays < 14
          ? "color:#f87171;font-weight:600"
          : "color:#94a3b8";

      return `<tr>
        <td><strong>${escapeHtml(t.name ? `${t.name} (${t.url})` : t.url)}</strong><div class="sub">${escapeHtml(t.lastError || (t.lastStatus ? "HTTP " + t.lastStatus : "Pending"))}</div></td>
        <td><span class="badge" style="background:${badgeBg}">${escapeHtml(t.status)}</span></td>
        <td>${escapeHtml(t.uptimePercent)}% <span class="sub">(${escapeHtml(t.totalChecks)} checks)</span></td>
        <td>${escapeHtml(t.latencyMs.last)}ms <span class="sub">(p50: ${escapeHtml(t.latencyMs.p50)}ms / p95: ${escapeHtml(t.latencyMs.p95)}ms)</span></td>
        <td style="${certWarn}">${escapeHtml(certLabel)}</td>
        <td><button class="btn-sm" onclick="inspectTls('${escapeHtml(t.url)}')">Inspect TLS</button></td>
      </tr>`;
    })
    .join("");

  const incidents = (incidentSummary && incidentSummary.incidents) || [];
  const incidentRows = incidents.length
    ? incidents
        .slice(0, 10)
        .map((inc) => {
          const isOpen = inc.status === "OPEN";
          const pillStyle = isOpen ? "background:#7f1d1d;color:#fca5a5" : "background:#064e3b;color:#6ee7b7";
          const duration = inc.durationMs != null ? `${Math.round(inc.durationMs / 1000)}s` : "Ongoing";
          return `<tr>
            <td><span class="badge" style="${pillStyle}">${escapeHtml(inc.status)}</span> <strong>${escapeHtml(inc.type)}</strong></td>
            <td>${escapeHtml(inc.url)}</td>
            <td>${escapeHtml(inc.reason)}</td>
            <td>${escapeHtml(inc.startedAt)}</td>
            <td>${escapeHtml(duration)}</td>
          </tr>`;
        })
        .join("")
    : `<tr><td colspan="5" class="sub">No incidents recorded.</td></tr>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>nano-uptime-probe — ${escapeHtml(report.overallStatus)}</title>
<style>
  body{font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#e2e8f0;margin:0;padding:24px}
  .wrap{max-width:1040px;margin:0 auto}
  .top{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;margin-bottom:20px}
  .pill{padding:6px 14px;border-radius:999px;font-weight:700;background:${statusColor};color:#0f172a}
  button{background:#3b82f6;color:#fff;border:none;padding:9px 16px;border-radius:8px;font-weight:600;cursor:pointer}
  button:hover{background:#2563eb}
  .btn-sm{background:#1e293b;border:1px solid #334155;padding:5px 10px;font-size:12px}
  .btn-sm:hover{background:#334155}
  table{width:100%;border-collapse:collapse;background:#1e293b;border-radius:12px;overflow:hidden;margin-bottom:22px}
  th,td{padding:14px 16px;text-align:left;border-bottom:1px solid #334155}
  th{font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:#94a3b8;background:#162032}
  h2{font-size:16px;margin:0 0 10px;color:#cbd5e1}
  .sub{font-size:12px;color:#94a3b8;margin-top:3px}
  .badge{padding:3px 9px;border-radius:6px;font-size:12px;font-weight:700}
  pre{background:#020617;border:1px solid #334155;border-radius:10px;padding:14px;overflow:auto;font-size:12px;margin-top:18px;display:none}
</style>
</head>
<body>
<div class="wrap">
  <div class="top">
    <div>
      <h1 style="margin:0;font-size:22px">nano-uptime-probe</h1>
      <div class="sub">Updated ${escapeHtml(report.timestamp)} · Fail threshold: ${escapeHtml(report.failThreshold)}</div>
    </div>
    <div style="display:flex;gap:10px;align-items:center">
      <span class="pill">${escapeHtml(report.overallStatus)}</span>
      <button id="probeBtn" onclick="runProbe()">Run Probe Now</button>
    </div>
  </div>
  <table>
    <thead>
      <tr><th>Target</th><th>Status</th><th>Uptime</th><th>Latency</th><th>TLS Cert</th><th>Chain</th></tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
  <h2>Incident Timeline</h2>
  <table>
    <thead>
      <tr><th>Incident</th><th>Target</th><th>Reason</th><th>Started</th><th>Duration</th></tr>
    </thead>
    <tbody>${incidentRows}</tbody>
  </table>
  <pre id="tlsOut"></pre>
</div>
<script>
async function runProbe() {
  const btn = document.getElementById("probeBtn");
  btn.disabled = true;
  btn.textContent = "Probing...";
  await fetch("/check", { method: "POST" });
  location.reload();
}
async function inspectTls(url) {
  const out = document.getElementById("tlsOut");
  out.style.display = "block";
  out.textContent = "Inspecting TLS chain for " + url + "...";
  const res = await fetch("/tls?url=" + encodeURIComponent(url));
  const data = await res.json();
  out.textContent = JSON.stringify(data, null, 2);
}
setTimeout(() => location.reload(), 10000);
</script>
</body>
</html>`;
}

module.exports = { renderStatusHtml };

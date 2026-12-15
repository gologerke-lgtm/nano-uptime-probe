const tls = require("node:tls");
const net = require("node:net");

function inspectTlsChain(targetUrl, options = {}) {
  const timeoutMs = options.timeoutMs ?? 5000;
  const warnDays = options.warnDays ?? 14;
  const parsed = new URL(targetUrl);

  if (parsed.protocol !== "https:") {
    return Promise.resolve({
      url: targetUrl,
      tlsEnabled: false,
      alertStatus: "NO_TLS",
      chain: []
    });
  }

  const host = parsed.hostname;
  const port = Number(parsed.port || 443);
  const connectOpts = {
    host,
    port,
    rejectUnauthorized: false
  };
  if (net.isIP(host) === 0) {
    connectOpts.servername = host;
  }

  return new Promise((resolve, reject) => {
    const socket = tls.connect(connectOpts, () => {
      try {
        const protocol = socket.getProtocol();
        const cipher = socket.getCipher();
        const authorized = socket.authorized;
        const authorizationError = socket.authorizationError || null;

        const chain = [];
        const seen = new Set();
        let cert = socket.getPeerCertificate(true);

        while (cert && Object.keys(cert).length > 0) {
          const fp = cert.fingerprint256 || cert.fingerprint || JSON.stringify(cert.subject);
          if (seen.has(fp)) break;
          seen.add(fp);

          const validToMs = Date.parse(cert.valid_to);
          const daysRemaining = Number.isFinite(validToMs)
            ? Math.floor((validToMs - Date.now()) / 86_400_000)
            : null;

          chain.push({
            subject: cert.subject || {},
            issuer: cert.issuer || {},
            validFrom: cert.valid_from || null,
            validTo: cert.valid_to || null,
            daysRemaining,
            serialNumber: cert.serialNumber || null,
            fingerprint256: cert.fingerprint256 || null,
            subjectAltNames: cert.subjectaltname || null
          });

          if (!cert.issuerCertificate || cert.issuerCertificate === cert) break;
          cert = cert.issuerCertificate;
        }

        socket.end();

        const leaf = chain[0] || null;
        let alertStatus = "OK";
        if (!leaf || leaf.daysRemaining === null) {
          alertStatus = "NO_CERT";
        } else if (leaf.daysRemaining < 0) {
          alertStatus = "SSL_EXPIRED";
        } else if (leaf.daysRemaining < warnDays) {
          alertStatus = "SSL_EXPIRING";
        }

        resolve({
          url: targetUrl,
          host,
          port,
          tlsEnabled: true,
          authorized,
          authorizationError,
          protocol,
          cipher: cipher ? cipher.name : null,
          warnDays,
          alertStatus,
          daysRemaining: leaf ? leaf.daysRemaining : null,
          chain
        });
      } catch (err) {
        socket.destroy();
        reject(err);
      }
    });

    socket.setTimeout(timeoutMs, () => {
      socket.destroy();
      reject(new Error(`TLS handshake timed out after ${timeoutMs}ms`));
    });

    socket.on("error", (err) => {
      reject(err);
    });
  });
}

module.exports = { inspectTlsChain };

import fs from "node:fs";
import http from "node:http";

const KNOWN_LABELS = {
  3000: "Dev server (:3000)",
  3001: "Dev server (:3001)",
  4173: "Vite preview (:4173)",
  5001: "QuotaTracker (:5001)",
  5173: "Vite dev (:5173)",
  8000: "Local server (:8000)",
  8080: "Local server (:8080)",
};

const ALLOWED_LOCAL_IPV4_HEX = new Set(["00000000", "0100007F"]);
const ALLOWED_LOCAL_IPV6_HEX = new Set([
  "00000000000000000000000000000000",
  "00000000000000000000000001000000",
  "0000000000000000FFFF00000100007F",
]);

function parseProcNetListeners(filePath, isV6) {
  const ports = [];
  let text;
  try {
    text = fs.readFileSync(filePath, "utf8");
  } catch {
    return ports;
  }
  const lines = text.split("\n").slice(1);
  for (const line of lines) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 4) continue;
    const localAddr = cols[1];
    const state = cols[3];
    if (state !== "0A") continue; // 0A == TCP_LISTEN
    const colon = localAddr.lastIndexOf(":");
    if (colon === -1) continue;
    const ipHex = localAddr.slice(0, colon).toUpperCase();
    const port = Number.parseInt(localAddr.slice(colon + 1), 16);
    if (!Number.isInteger(port) || port <= 0 || port >= 32768) continue;

    if (isV6) {
      if (!ALLOWED_LOCAL_IPV6_HEX.has(ipHex)) continue;
    } else {
      if (!ALLOWED_LOCAL_IPV4_HEX.has(ipHex)) continue;
    }
    ports.push(port);
  }
  return ports;
}

export function listLocalListeners(excludePort = 5003) {
  const seen = new Set();
  for (const p of parseProcNetListeners("/proc/net/tcp", false)) seen.add(p);
  for (const p of parseProcNetListeners("/proc/net/tcp6", true)) seen.add(p);
  seen.delete(excludePort);

  return [...seen]
    .sort((a, b) => a - b)
    .map((port) => ({
      port,
      url: `http://127.0.0.1:${port}`,
      proxyUrl: `/api/proxy/${port}/`,
      label: KNOWN_LABELS[port] || `Localhost :${port}`,
    }));
}

function rewriteCspForFrame(csp) {
  if (typeof csp !== "string" || !csp.trim()) return csp;
  return csp.replace(/frame-ancestors\s+[^;]*/gi, "frame-ancestors 'self'");
}

function rewriteRedirectLocation(location, port) {
  if (typeof location !== "string") return location;
  const re = new RegExp(`^https?://(?:127\\.0\\.0\\.1|localhost):${port}(/.*)?$`, "i");
  const m = re.exec(location.trim());
  if (m) {
    return `/api/proxy/${port}${m[1] || "/"}`;
  }
  return location;
}

export function handleProxyRequest(req, res, portStr, restPath, excludePort = 5003) {
  const port = Number(portStr);
  if (!Number.isInteger(port) || port < 1 || port > 65535 || port === excludePort) {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    res.end("Invalid or blocked proxy target port");
    return;
  }

  const targetPath = restPath && restPath.startsWith("/") ? restPath : `/${restPath || ""}`;
  const fwdHeaders = { ...req.headers };
  if (typeof fwdHeaders.cookie === "string") {
    const kept = fwdHeaders.cookie
      .split(";")
      .map((s) => s.trim())
      .filter((s) => s && !s.startsWith("agyremote_session="));
    if (kept.length) fwdHeaders.cookie = kept.join("; ");
    else delete fwdHeaders.cookie;
  }
  fwdHeaders.host = `127.0.0.1:${port}`;
  fwdHeaders["accept-encoding"] = "identity";

  const proxyReq = http.request(
    {
      host: "127.0.0.1",
      port,
      method: req.method,
      path: targetPath,
      headers: fwdHeaders,
      timeout: 15_000,
    },
    (proxyRes) => {
      const respHeaders = {};
      for (const [k, v] of Object.entries(proxyRes.headers)) {
        const lk = k.toLowerCase();
        if (lk === "x-frame-options" || lk === "transfer-encoding" || lk === "content-length") {
          continue;
        }
        if (lk === "content-security-policy") {
          respHeaders[k] = rewriteCspForFrame(Array.isArray(v) ? v.join("; ") : v);
          continue;
        }
        if (lk === "location") {
          respHeaders[k] = rewriteRedirectLocation(String(v), port);
          continue;
        }
        respHeaders[k] = v;
      }

      const contentType = String(proxyRes.headers["content-type"] || "").toLowerCase();
      if (contentType.includes("text/html")) {
        const chunks = [];
        proxyRes.on("data", (c) => chunks.push(c));
        proxyRes.on("end", () => {
          let html = Buffer.concat(chunks).toString("utf8");
          if (!/<base\b/i.test(html)) {
            const baseTag = `<base href="/api/proxy/${port}/">`;
            if (/<head[^>]*>/i.test(html)) {
              html = html.replace(/<head([^>]*)>/i, `<head$1>${baseTag}`);
            } else {
              html = baseTag + html;
            }
          }
          const buf = Buffer.from(html, "utf8");
          respHeaders["content-length"] = String(buf.length);
          res.writeHead(proxyRes.statusCode || 200, respHeaders);
          res.end(buf);
        });
        return;
      }

      if (proxyRes.headers["content-length"]) {
        respHeaders["content-length"] = proxyRes.headers["content-length"];
      }
      res.writeHead(proxyRes.statusCode || 200, respHeaders);
      proxyRes.pipe(res);
    },
  );

  proxyReq.on("timeout", () => {
    proxyReq.destroy(new Error("Upstream request timeout"));
  });

  proxyReq.on("error", (err) => {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const payload = Buffer.from(
      JSON.stringify({ error: `Proxy target 127.0.0.1:${port} unreachable: ${err.message}` }),
      "utf8",
    );
    res.writeHead(502, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": String(payload.length),
      "Cache-Control": "no-store",
    });
    res.end(payload);
  });

  req.pipe(proxyReq);
}

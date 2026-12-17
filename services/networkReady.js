const dns = require("dns").promises;
const http = require("http");
const https = require("https");
const { execFile } = require("child_process");

function makeError(code, message, details) {
  const err = new Error(message);
  err.code = code;
  if (details) err.details = details;
  return err;
}

function execText(cmd, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs }, (error, stdout, stderr) => {
      if (error) {
        error.stdout = String(stdout || "");
        error.stderr = String(stderr || "");
        return reject(error);
      }
      resolve({ stdout: String(stdout || ""), stderr: String(stderr || "") });
    });
  });
}

async function hasDefaultRoute({ exec = execText, timeoutMs = 5000 } = {}) {
  try {
    const { stdout } = await exec("ip", ["route", "show", "default"], timeoutMs);
    if (String(stdout).trim().length > 0) return true;
  } catch (_e) {
    // fall through to route -n
  }
  try {
    const { stdout } = await exec("sh", ["-c", "route -n get default 2>/dev/null || route -n 2>/dev/null"], timeoutMs);
    const text = String(stdout);
    return /default|0\.0\.0\.0/.test(text);
  } catch (_e) {
    return false;
  }
}

async function hasIpv4Address({ exec = execText, timeoutMs = 5000 } = {}) {
  try {
    const { stdout } = await exec("ip", ["-4", "addr", "show", "scope", "global"], timeoutMs);
    // look for inet x.x.x.x/
    return /\binet\s+\d+\.\d+\.\d+\.\d+\//.test(stdout);
  } catch (_e) {
    try {
      const { stdout } = await exec("sh", ["-c", "ifconfig 2>/dev/null || ipconfig getifaddr en0 2>/dev/null || true"], timeoutMs);
      return /\binet\s+\d+\.\d+\.\d+\.\d+/.test(stdout) || /\d+\.\d+\.\d+\.\d+/.test(stdout);
    } catch (_e2) {
      return false;
    }
  }
}

async function checkDns({ lookup = dns.lookup, hostname, timeoutMs = 5000 }) {
  if (!hostname) return { ok: true, skipped: true };
  let timer;
  try {
    const result = await Promise.race([
      lookup(hostname, { all: false }),
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(makeError("DNS_TIMEOUT", `DNS lookup timed out for ${hostname}`)), timeoutMs);
      })
    ]);
    const address = result && (result.address || result);
    if (!address) throw makeError("DNS_NO_RESULT", `DNS lookup returned no address for ${hostname}`);
    return { ok: true, address };
  } catch (err) {
    if (err && (err.code === "DNS_TIMEOUT" || err.code === "DNS_NO_RESULT")) throw err;
    throw makeError("DNS_FAILED", `DNS lookup failed for ${hostname}: ${err.code || err.message}`, { cause: err.message });
  } finally {
    clearTimeout(timer);
  }
}

async function checkClock({ exec = execText, timeoutMs = 5000, maxSkewSeconds = 300, now = () => Date.now() } = {}) {
  // Prefer timedatectl if present (systemd boxes)
  try {
    const { stdout } = await exec("timedatectl", ["show", "-p", "NTPSynchronized", "--value"], timeoutMs);
    const val = String(stdout).trim().toLowerCase();
    if (val === "yes") return { ok: true, source: "timedatectl", ntpSynchronized: true };
    if (val === "no") {
      // Not synchronized; do a coarse sanity check if possible
      // fall through to year sanity
    }
  } catch (_e) {
    // no timedatectl - fall through
  }

  // Coarse sanity: clock wildly in past/future relative to build/runtime expectations is bad for TLS.
  // We can't know true time without network, but we can reject obviously wrong clocks.
  const nowMs = now();
  const year = new Date(nowMs).getUTCFullYear();
  if (year < 2024 || year > 2100) {
    throw makeError("CLOCK_SKEW", `System clock appears invalid (year ${year}); TLS/HTTPS may fail`, { year });
  }

  // If we have an HTTPS health URL we will also detect clock skew via TLS errors later.
  // Also check if clock is too far before a known minimum (this build era).
  const minMs = Date.UTC(2024, 0, 1);
  if (nowMs < minMs) {
    throw makeError("CLOCK_SKEW", "System clock is behind minimum trusted time", { now: new Date(nowMs).toISOString() });
  }

  // maxSkewSeconds is used for optional reference comparison; without reference we accept sane year.
  void maxSkewSeconds;
  return { ok: true, source: "sanity" };
}

function requestHealth(url, { timeoutMs = 10000, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const u = new URL(url);
    const mod = u.protocol === "https:" ? https : http;
    const req = mod.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || (u.protocol === "https:" ? 443 : 80),
      path: u.pathname + u.search,
      method: "GET",
      headers
    }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c) => { if (body.length < 20000) body += c; });
      res.on("end", () => {
        if (settled) return;
        settled = true;
        resolve({ statusCode: res.statusCode || 0, body, headers: res.headers });
      });
    });
    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
    req.setTimeout(timeoutMs, () => {
      req.destroy(makeError("HEALTH_TIMEOUT", `Health check timed out after ${timeoutMs}ms`));
    });
    req.end();
  });
}

function classifyHealthError(err) {
  const msg = String((err && (err.message || err.code)) || "");
  if (err && err.code === "HEALTH_TIMEOUT") return err;
  if (/certificate|cert|tls|ssl|handshake|expired|not yet valid|clock/i.test(msg)) {
    return makeError("CLOCK_SKEW", `TLS/health check failed (possible clock skew): ${msg}`, { cause: msg });
  }
  if (err && ["ENOTFOUND", "EAI_AGAIN"].includes(err.code)) {
    return makeError("DNS_FAILED", `DNS resolution failed during health check: ${err.code}`, { cause: msg });
  }
  if (err && ["EHOSTUNREACH", "ENETUNREACH", "EADDRNOTAVAIL"].includes(err.code)) {
    return makeError("NO_ROUTE", `No route to admin health endpoint: ${err.code}`, { cause: msg });
  }
  if (err && ["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EPIPE"].includes(err.code)) {
    return makeError("HEALTH_UNREACHABLE", `Admin health endpoint unreachable: ${err.code}`, { cause: msg });
  }
  return makeError("HEALTH_FAILED", `Admin health check failed: ${msg}`, { cause: msg });
}

function pickHealthUrl(config) {
  const explicit = process.env.BOX_NETWORK_HEALTH_URL;
  if (explicit) return explicit;
  const base = (config && config.admin_api_base_url) || process.env.ADMIN_API_BASE_URL || "";
  if (!base) return null;
  // admin_api_base_url is like https://host:3003/api/
  try {
    const u = new URL(base);
    // try a stable endpoint; _health may be on root of that server
    u.pathname = "/_health";
    u.search = "";
    return u.toString();
  } catch (_e) {
    return null;
  }
}

async function waitForNetworkReady(options = {}) {
  const config = options.config || require("../config/config").config();
  const timeoutMs = Number(options.timeoutMs || process.env.BOX_NETWORK_READY_TIMEOUT_MS || 60000);
  const maxSkewSeconds = Number(options.maxSkewSeconds || process.env.BOX_MAX_CLOCK_SKEW_SECONDS || 300);
  const healthUrl = options.healthUrl !== undefined ? options.healthUrl : pickHealthUrl(config);
  const healthHeaders = options.healthHeaders || {};
  if (config && config.box_device_token && !healthHeaders["x-device-token"]) {
    healthHeaders["x-device-token"] = config.box_device_token;
  }
  const exec = options.exec || execText;
  const lookup = options.lookup || dns.lookup;
  const now = options.now || (() => Date.now());
  const monoNow = options.monoNow || (() => Date.now());
  const request = options.request || requestHealth;
  const sleep = options.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const pollMs = Number(options.pollMs || 2000);
  const started = monoNow();

  let lastError = null;
  while (true) {
    try {
      const linkOk = await hasIpv4Address({ exec, timeoutMs: Math.min(5000, timeoutMs) });
      if (!linkOk) throw makeError("NO_DHCP", "No global IPv4 address assigned (DHCP/link not ready)");

      const routeOk = await hasDefaultRoute({ exec, timeoutMs: Math.min(5000, timeoutMs) });
      if (!routeOk) throw makeError("NO_ROUTE", "No default route available");

      let dnsHost = null;
      if (healthUrl) {
        try { dnsHost = new URL(healthUrl).hostname; } catch (_e) { dnsHost = null; }
      }
      if (dnsHost && !/^\d+\.\d+\.\d+\.\d+$/.test(dnsHost)) {
        await checkDns({ lookup, hostname: dnsHost, timeoutMs: Math.min(5000, timeoutMs) });
      }

      await checkClock({ exec, timeoutMs: Math.min(5000, timeoutMs), maxSkewSeconds, now });

      if (healthUrl) {
        let resp;
        const remaining = timeoutMs - (monoNow() - started);
        try {
          resp = await request(healthUrl, { timeoutMs: Math.min(10000, Math.max(1, remaining)), headers: healthHeaders });
        } catch (err) {
          throw classifyHealthError(err);
        }
        if (!resp || resp.statusCode < 200 || resp.statusCode >= 300) {
          const statusCode = resp ? resp.statusCode : 0;
          if (statusCode === 401 || statusCode === 403) {
            throw makeError("HEALTH_AUTH_FAILED", `Admin health check auth failed (${statusCode})`, { statusCode, url: healthUrl });
          }
          throw makeError("HEALTH_BAD_STATUS", `Admin health check returned ${statusCode}`, { statusCode, url: healthUrl });
        }
      }

      return { ok: true, healthUrl: healthUrl || null };
    } catch (err) {
      lastError = err;
      const elapsed = monoNow() - started;
      const remaining = timeoutMs - elapsed;
      if (remaining <= 0) {
        const code = err.code || "NETWORK_NOT_READY";
        const finalErr = makeError(
          code,
          err.message || "Network not ready",
          Object.assign({ timeoutMs, elapsedMs: elapsed, healthUrl: healthUrl || null }, err.details || {})
        );
        finalErr.cause = err;
        throw finalErr;
      }
      // For definitive non-transient failures (clock/auth/unsupported), keep retrying only until timeout
      // but preserve the specific code if timeout elapses.
      await sleep(Math.min(pollMs, remaining));
    }
  }
}

module.exports = {
  waitForNetworkReady,
  hasIpv4Address,
  hasDefaultRoute,
  checkDns,
  checkClock,
  classifyHealthError,
  makeError,
  pickHealthUrl
};

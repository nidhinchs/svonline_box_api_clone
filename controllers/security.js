let config = require("../config/config").config();
const net = require("net");
const dns = require("dns").promises;

function requireAdminKey(req, res, next) {
  if (!config.dangerous_endpoints_enabled) {
    return res.status(403).json({ status: "error", code: "403", error: "Endpoint disabled" });
  }
  const expected = config.admin_api_key;
  const provided = req.headers["x-admin-key"];
  if (!expected || !provided || String(provided) !== String(expected)) {
    return res.status(401).json({ status: "error", code: "401", error: "Unauthorized" });
  }
  return next();
}

function safeErrorMessage(error, fallback) {
  if (process.env.NODE_ENV === "development" && error?.message) return error.message;
  return fallback;
}

function isPrivateIp(ip) {
  if (net.isIP(ip) === 4) {
    const [a,b] = ip.split(".").map(Number);
    return a===10 || a===127 || a===0 || (a===169 && b===254) || (a===172 && b>=16 && b<=31) || (a===192 && b===168);
  }
  if (net.isIP(ip) === 6) {
    const n = ip.toLowerCase();
    return n === "::1" || n.startsWith("fc") || n.startsWith("fd") || n.startsWith("fe80");
  }
  return true;
}

async function isSafePublicUrl(rawUrl, allowedHosts) {
  let u;
  try { u = new URL(rawUrl); } catch { return false; }
  if (u.protocol !== "https:") return false;
  const host = u.hostname.toLowerCase();
  if (!allowedHosts.includes(host)) return false;
  if (net.isIP(host)) return !isPrivateIp(host);
  try {
    const addrs = await dns.lookup(host, { all: true, verbatim: true });
    return addrs.length > 0 && addrs.every((a) => !isPrivateIp(a.address));
  } catch {
    return false;
  }
}

const loginHits = new Map();
function loginRateLimit(req, res, next) {
  const key = `${req.ip}:${req.path}`;
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const max = 20;
  const rec = loginHits.get(key) || [];
  const fresh = rec.filter((t) => now - t < windowMs);
  if (fresh.length >= max) return res.status(429).json({ status: "error", code: "429", error: "Too many attempts" });
  fresh.push(now);
  loginHits.set(key, fresh);
  next();
}

function pick(obj, keys) {
  const out = {};
  for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k];
  return out;
}

module.exports = { requireAdminKey, safeErrorMessage, isSafePublicUrl, loginRateLimit, pick, isPrivateIp };

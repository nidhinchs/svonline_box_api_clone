const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
let config = require("../config/config").config();

const PUBLIC_PATHS = new Set([
  "/_health",
  "/api/ping",
  "/api/login",
  "/api/f_login",
  "/api/admin_login",
  "/api/change_pwd",
  "/api/f_change_pwd",
  "/api/check_device_for_reset_pwd",
  "/api/f_check_device_for_reset_pwd",
  "/api/request_password_reset",
  "/api/request_f_password_reset"
]);

function signToken(payload) {
  if (!config.jwt_secret) throw new Error("JWT_SECRET not configured");
  return jwt.sign(payload, config.jwt_secret, { expiresIn: config.jwt_expires_in || "7d" });
}

function verifyToken(token) {
  if (!config.jwt_secret) return null;
  try { return jwt.verify(token, config.jwt_secret); } catch (_e) { return null; }
}

function getToken(req) {
  const h = req.headers.authorization || "";
  if (h.startsWith("Bearer ")) return h.slice(7).trim();
  return null;
}

function isBcryptHash(value) {
  return typeof value === "string" && /^\$2[aby]\$\d{2}\$/.test(value);
}

async function hashPassword(plain) {
  return bcrypt.hash(String(plain), 12);
}

async function verifyPassword(plain, stored) {
  if (stored == null) return false;
  const s = String(stored);
  if (isBcryptHash(s)) return bcrypt.compare(String(plain), s);
  if (config.legacy_plaintext_passwords) return crypto.timingSafeEqual(Buffer.from(s), Buffer.from(String(plain)));
  return false;
}

function needsPasswordUpgrade(stored) {
  return config.legacy_plaintext_passwords && !isBcryptHash(stored);
}

function authMiddleware(req, res, next) {
  if (req.method === "OPTIONS") return next();
  if (PUBLIC_PATHS.has(req.path)) return next();

  const token = getToken(req);
  const decoded = token ? verifyToken(token) : null;
  if (decoded) {
    req.user = decoded;
    logSecurityEvent(req, "auth_ok");
    return next();
  }

  if (!config.auth_required) return next();
  logSecurityEvent(req, "auth_missing");
  return res.status(401).json({ status: "error", code: "401", error: "Authentication required" });
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!config.auth_required) return next();
    if (!req.user) {
      logSecurityEvent(req, "role_missing_user");
      return res.status(401).json({ status: "error", code: "401", error: "Authentication required" });
    }
    if (roles.includes(req.user.role)) return next();
    logSecurityEvent(req, "role_denied");
    return res.status(403).json({ status: "error", code: "403", error: "Forbidden" });
  };
}

function logSecurityEvent(req, event) {
  const safe = {
    event,
    path: req.path,
    method: req.method,
    ip: req.ip,
    role: req.user?.role,
    userId: req.user?.id,
    at: new Date().toISOString()
  };
  console.log("[security]", JSON.stringify(safe));
}

module.exports = {
  authMiddleware,
  requireRole,
  signToken,
  verifyToken,
  hashPassword,
  verifyPassword,
  needsPasswordUpgrade,
  isBcryptHash,
  logSecurityEvent,
  PUBLIC_PATHS
};

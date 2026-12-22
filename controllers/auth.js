const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
let config = require("../config/config").config();

const PUBLIC_PATHS = new Set([
  "/_health",
  "/api/ping",
  "/api/login",
  "/api/switch_device",
  "/api/f_login",
  "/api/admin_login",
  "/api/change_pwd",
  "/api/f_change_pwd",
  "/api/check_device_for_reset_pwd",
  "/api/f_check_device_for_reset_pwd",
  "/api/request_password_reset",
  "/api/request_f_password_reset",
  "/api/reset_password_with_code",
  "/api/f_reset_password_with_code",
  "/api/f_switch_device"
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

function isMd5Hash(value) {
  return typeof value === "string" && /^[a-f0-9]{32}$/i.test(value);
}

async function hashPassword(plain) {
  return bcrypt.hash(String(plain), 12);
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function md5Hex(value) {
  return crypto.createHash("md5").update(String(value)).digest("hex");
}

async function verifyPassword(plain, stored) {
  if (stored == null) return false;
  const submitted = String(plain);
  const s = String(stored);
  if (isBcryptHash(s)) return bcrypt.compare(submitted, s);
  if (config.legacy_plaintext_passwords && safeEqual(s, submitted)) return true;
  if (config.legacy_md5_passwords) {
    if (isMd5Hash(submitted) && safeEqual(s, submitted)) return true;
    if (safeEqual(s, md5Hex(submitted))) return true;
  }
  return false;
}

function needsPasswordUpgrade(stored, submitted) {
  const s = String(stored);
  if (isBcryptHash(s)) return false;
  if (
    config.legacy_md5_passwords &&
    isMd5Hash(submitted) &&
    safeEqual(s, submitted)
  ) {
    return false;
  }
  return config.legacy_plaintext_passwords || config.legacy_md5_passwords;
}

function authMiddleware(req, res, next) {
  if (req.method === "OPTIONS") return next();
  if (PUBLIC_PATHS.has(req.path)) return next();

  const token = getToken(req);
  const decoded = token ? verifyToken(token) : null;
  if (decoded) {
    // Enforce single active device for students: token must match current bound device.
    if (config.auth_required && decoded.role === "student") {
      const deviceId = decoded.device_id;
      if (!deviceId) {
        logSecurityEvent(req, "auth_device_missing");
        return res.status(401).json({ status: "error", code: "401", error_code: "DEVICE_SESSION_INVALID", error: "Session expired. Please login again." });
      }
      let common;
      try { common = require("./common"); } catch (_e) { common = null; }
      if (common && typeof common.select_first === "function") {
        return common.select_first(
          "select unique_id from student where student_id = ?",
          [decoded.id],
          function (row) {
            if (row.code == 200) {
              const current = row.result && row.result.unique_id;
              if (!current || String(current) !== String(deviceId)) {
                logSecurityEvent(req, "auth_device_revoked");
                return res.status(401).json({ status: "error", code: "401", error_code: "DEVICE_SESSION_REVOKED", error: "Your account was signed in on another device. Please login again." });
              }
              req.user = decoded;
              logSecurityEvent(req, "auth_ok");
              return next();
            }
            // Student not found / DB empty -> treat as invalid session
            logSecurityEvent(req, "auth_device_invalid");
            return res.status(401).json({ status: "error", code: "401", error_code: "DEVICE_SESSION_INVALID", error: "Session expired. Please login again." });
          }
        );
      }
      // If we cannot verify device binding, fail closed for student tokens.
      logSecurityEvent(req, "auth_device_check_unavailable");
      return res.status(401).json({ status: "error", code: "401", error_code: "DEVICE_SESSION_INVALID", error: "Session expired. Please login again." });
    }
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
  isMd5Hash,
  logSecurityEvent,
  PUBLIC_PATHS
};

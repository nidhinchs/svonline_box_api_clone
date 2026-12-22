const fs = require("fs");
let common = require("./common");
let admin_common = require("./admin_common");
const { signToken, hashPassword, verifyPassword, needsPasswordUpgrade, isMd5Hash, logSecurityEvent } = require("./auth");
let config = require("../config/config").config();
const crypto = require("crypto");

global.INSERT = "insert";
global.UPDATE = "update";
global.DELETE = "delete";

function getCurrentDateTime() {
  let moment = require("moment-timezone");
  return moment.tz(new Date(), "Asia/Kolkata").format("YYYY-MM-DD HH:mm:ss");
}

function getCurrentDate() {
  let moment = require("moment-timezone");
  return moment.tz(new Date(), "Asia/Kolkata").format("YYYY-MM-DD");
}

exports.signout = function (req, res) {
  let student_id = req.query.student_id;

  const sid = parseInt(student_id, 10);
  if (Number.isNaN(sid)) return res.status(400).json({ status: "error", code: "400", error: "Invalid student_id" });
  if (req.user?.role === "student" && Number(req.user.id) !== sid) {
    return res.status(403).json({ status: "error", code: "403", error: "Forbidden" });
  }
  let obj = {
    student_id: sid,
    log_action: "logout",
    log_date: getCurrentDateTime()
  };

  common.insert(obj, "student_log", function (call2) {
    // Clear bound device so the account can be used on a new device next login.
    // (Session is also revoked by device_id mismatch once rebound.)
    common.execute_query("update student set unique_id = NULL where student_id = ?", [sid], function () {
      res.json(call2);
    });
  });
};

exports.switch_device = function (req, res) {
  const student_username = req.body?.student_username || req.query?.student_username;
  const student_password = req.body?.student_password || req.query?.student_password;
  const unique_id = req.body?.unique_id || req.query?.unique_id;

  if (!student_username || !student_password) {
    return res.status(400).json({ status: "error", code: "400", error: "Missing credentials" });
  }
  if (!unique_id) {
    return res.status(400).json({ status: "error", code: "400", error: "Missing device id" });
  }

  common.selectAll(
    "select * from student where student_username = ?",
    [student_username],
    async function (callback) {
      if (callback.code != 200) {
        logSecurityEvent(req, "switch_device_failed");
        return res.json({ status: "error", code: "500", error: "Your username or password is incorrect." });
      }
      const found = callback.result[0];
      const ok = await verifyPassword(student_password, found.student_password);
      if (!ok) {
        logSecurityEvent(req, "switch_device_failed");
        return res.json({ status: "error", code: "500", error: "Your username or password is incorrect." });
      }
      if (needsPasswordUpgrade(found.student_password, student_password)) {
        try { common.update({ student_password: await hashPassword(student_password) }, "student_id", found.student_id, "student", () => {}); } catch (_e) {}
      }
      common.selectAll(
        "select * from student where student_username = ? and start_date <= ? and end_date >= ?",
        [student_username, getCurrentDate(), getCurrentDate()],
        function (callback1) {
          if (callback1.code != 200) {
            return res.json({ status: "error", code: "700", error: "Your subscription is ended. please contact admin." });
          }
          const student = callback1.result[0];
          common.execute_query(
            "update student set unique_id = ? where student_id = ?",
            [unique_id, student.student_id],
            function (u) {
              if (u.code != SUCCESS) {
                return res.json({ status: "error", code: "500", error: "Could not switch device. Please try again." });
              }
              let obj = {
                student_id: student.student_id,
                log_name: "device_switch",
                log_time: getCurrentDateTime(),
                created_date: getCurrentDateTime()
              };
              common.insert(obj, "student_log", function () {
                const safe = { ...callback1 };
                if (safe.result) safe.result = safe.result.map(({ student_password, f_password, ...rest }) => rest);
                try {
                  safe.token = signToken({ id: student.student_id, role: "student", username: student.student_username, device_id: unique_id });
                  safe.token_type = "Bearer";
                } catch (_e) {}
                logSecurityEvent(req, "device_switched");
                res.json(safe);
              });
            }
          );
        }
      );
    }
  );
};

exports.login = function (req, res) {
  const student_username = req.body?.student_username || req.query?.student_username;
  const student_password = req.body?.student_password || req.query?.student_password;
  const unique_id = req.body?.unique_id || req.query?.unique_id;

  if (!student_username || !student_password) {
    return res.status(400).json({ status: "error", code: "400", error: "Missing credentials" });
  }
  if (!unique_id) {
    return res.status(400).json({ status: "error", code: "400", error: "Missing device id" });
  }

  common.selectAll(
    "select * from student where student_username = ?",
    [student_username],
    async function (callback) {
      if (callback.code == 200) {
        const found = callback.result[0];
        const ok = await verifyPassword(student_password, found.student_password);
        if (!ok) { logSecurityEvent(req, "login_failed"); return res.json({ status: "error", code: "500", error: "Your username or password is incorrect." }); }
        if (needsPasswordUpgrade(found.student_password, student_password)) {
          try { common.update({ student_password: await hashPassword(student_password) }, "student_id", found.student_id, "student", () => {}); } catch (_e) {}
        }
        common.selectAll(
          "select * from student where student_username = ? and start_date <= ? and end_date >= ?",
          [student_username, getCurrentDate(), getCurrentDate()],
          function (callback1) {
            if (callback1.code == 200) {
              const student = callback1.result[0];
              const respondSafe = (cb) => {
                const safe = { ...cb };
                if (safe.result) safe.result = safe.result.map(({ student_password, f_password, ...rest }) => rest);
                try {
                  safe.token = signToken({ id: student.student_id, role: "student", username: student.student_username, device_id: unique_id });
                  safe.token_type = "Bearer";
                } catch (_e) {}
                res.json(safe);
              };
              if (!student.unique_id) {
                common.execute_query(
                  "update student set unique_id = ? where student_id = ?",
                  [unique_id, student.student_id],
                  function () {
                    let obj = {
                      student_id: student.student_id,
                      log_name: "login",
                      log_time: getCurrentDateTime(),
                      created_date: getCurrentDateTime()
                    };
                    common.insert(obj, "student_log", function () {
                      logSecurityEvent(req, "device_bound");
                      respondSafe(callback1);
                    });
                  }
                );
              } else if (student.unique_id == unique_id) {
                let obj = {
                  student_id: student.student_id,
                  log_name: "login",
                  log_time: getCurrentDateTime(),
                  created_date: getCurrentDateTime()
                };
                common.insert(obj, "student_log", function () {
                  respondSafe(callback1);
                });
              } else {
                logSecurityEvent(req, "device_mismatch");
                res.json({
                  status: "error",
                  code: "409",
                  error_code: "DEVICE_MISMATCH",
                  error: "This account is already logged in on another device. You can switch to this device."
                });
              }
            } else {
              res.json({ status: "error", code: "700", error: "Your subscription is ended. please contact admin." });
            }
          }
        );
      } else {
        res.json({ status: "error", code: "500", error: "Your username or password is incorrect." });
      }
    }
  );

};

exports.check_device_for_reset_pwd = function (req, res) {
  const { student_username, unique_id } = req.query;
  if (!student_username || !unique_id) return res.status(400).json({ status: "error", code: "400", error: "Missing parameters" });
  common.selectAll("select student_id, student_username, unique_id from student where student_username = ?", [student_username], function (callback) {
    if (!callback || callback.code != SUCCESS || !callback.result || !callback.result.length) {
      return res.json({ status: "fail", code: ERROR_EMPTY, error: "No Data Found" });
    }
    const student = callback.result[0];
    const registered = !!student.unique_id;
    const sameDevice = registered && String(student.unique_id) === String(unique_id);
    if (sameDevice) {
      return res.json({ status: "success", code: SUCCESS, result: [{ student_id: student.student_id, student_username: student.student_username }], reset_method: "device" });
    }
    return res.json({
      status: "error",
      code: registered ? "409" : "404",
      error_code: registered ? "DEVICE_MISMATCH" : "DEVICE_NOT_REGISTERED",
      can_use_center_code: true,
      error: registered
        ? "This device is not registered for this student. You can reset using center code."
        : "This account is not registered on this device. You can reset using center code."
    });
  });
};
exports.f_check_device_for_reset_pwd = function (req, res) {
  const { f_username, unique_id } = req.query;
  if (!f_username || !unique_id) return res.status(400).json({ status: "error", code: "400", error: "Missing parameters" });
  common.selectAll("select f_id, f_username, unique_id from franchise where f_username = ?", [f_username], function (callback) {
    if (!callback || callback.code != SUCCESS || !callback.result || !callback.result.length) {
      return res.json({ status: "fail", code: ERROR_EMPTY, error: "No Data Found" });
    }
    const row = callback.result[0];
    const registered = !!row.unique_id;
    const sameDevice = registered && String(row.unique_id) === String(unique_id);
    if (sameDevice) {
      return res.json({ status: "success", code: SUCCESS, result: [{ f_id: row.f_id, f_username: row.f_username }], reset_method: "device" });
    }
    return res.json({
      status: "error",
      code: registered ? "409" : "404",
      error_code: registered ? "DEVICE_MISMATCH" : "DEVICE_NOT_REGISTERED",
      can_use_center_code: true,
      error: registered
        ? "This device is not registered for this franchise account. You can reset using center code."
        : "This account is not registered on this device. You can reset using center code."
    });
  });
};

exports.change_pwd = async function (req, res) {
  const student_username = (req.query.student_username || req.body?.student_username || "").trim();
  const student_password = req.query.student_password || req.body?.student_password;
  const reset_token = (req.query.reset_token || req.body?.reset_token || "").trim();
  const reset_code = (req.query.reset_code || req.body?.reset_code || reset_token || "").trim();
  if (!student_username || !student_password) return res.status(400).json({ status: "error", code: "400", error: "Missing parameters" });
  if (!reset_code) return res.status(400).json({ status: "error", code: "400", error: "Missing reset code" });

  const consumed = await consumeResetRecord({ userType: "student", username: student_username, code: reset_code });
  if (!consumed.ok) {
    logSecurityEvent(req, "password_reset_invalid_code");
    return res.status(401).json({ status: "error", code: "401", error_code: consumed.error_code || "INVALID_RESET_CODE", error: consumed.error || "Invalid or expired reset code" });
  }

  const hashed = config.legacy_md5_passwords && isMd5Hash(student_password) ? student_password : await hashPassword(student_password);
  const updateObj = { student_password: hashed };
  common.update(updateObj, "student_username", student_username, "student", function (call1) {
    logSecurityEvent(req, "password_changed");
    res.json(call1);
  });
};
exports.f_change_pwd = async function (req, res) {
  const f_username = (req.query.f_username || req.body?.f_username || "").trim();
  const f_password = req.query.f_password || req.body?.f_password;
  const reset_token = (req.query.reset_token || req.body?.reset_token || "").trim();
  const reset_code = (req.query.reset_code || req.body?.reset_code || reset_token || "").trim();
  if (!f_username || !f_password) return res.status(400).json({ status: "error", code: "400", error: "Missing parameters" });
  if (!reset_code) return res.status(400).json({ status: "error", code: "400", error: "Missing reset code" });
  const consumed = await consumeResetRecord({ userType: "franchise", username: f_username, code: reset_code });
  if (!consumed.ok) return res.status(401).json({ status: "error", code: "401", error_code: consumed.error_code || "INVALID_RESET_CODE", error: consumed.error || "Invalid or expired reset code" });
  const hashed = config.legacy_md5_passwords && isMd5Hash(f_password) ? f_password : await hashPassword(f_password);
  common.update({ f_password: hashed }, "f_username", f_username, "franchise", function (call1) { logSecurityEvent(req, "f_password_changed"); res.json(call1); });
};

exports.f_login = function (req, res) {
  const student_username = req.body?.f_username || req.body?.student_username;
  const student_password = req.body?.f_password || req.body?.student_password;
  const unique_id = req.body?.unique_id;
  if (!student_username || !student_password) return res.status(400).json({ status: "error", code: "400", error: "Missing credentials" });

  common.selectAll(
    "select * from franchise where f_username = ?",
    [student_username],
    async function (callback1) {
      if (callback1.code == 200) {
        const row = callback1.result[0];
        const ok = await verifyPassword(student_password, row.f_password);
        if (!ok) { logSecurityEvent(req, "f_login_failed"); return res.json({ status: "error", code: "500", error: "Invalid credentials" }); }
        if (needsPasswordUpgrade(row.f_password, student_password)) {
          try { common.update({ f_password: await hashPassword(student_password) }, "f_id", row.f_id, "franchise", () => {}); } catch (_e) {}
        }
        const safe = { ...callback1, result: callback1.result.map(({ f_password, ...rest }) => rest) };
        try { safe.token = signToken({ id: row.f_id, role: "franchise", username: row.f_username, device_id: unique_id }); safe.token_type = "Bearer"; } catch (_e) {}
        if (!row.unique_id) {
          common.execute_query("update franchise set unique_id = ? where f_id = ?", [unique_id, row.f_id], function () { res.json(safe); });
        } else if (row.unique_id == unique_id) {
          res.json(safe);
        } else {
          logSecurityEvent(req, "f_device_mismatch");
          res.json({
            status: "error",
            code: "409",
            error_code: "DEVICE_MISMATCH",
            error: "This account is already logged in on another device. You can switch to this device."
          });
        }
      } else {
        res.json({ status: "error", code: "500", error: "Invalid credentials" });
      }
    }
  );
};

exports.f_switch_device = function (req, res) {
  const student_username = req.body?.f_username || req.query?.f_username;
  const student_password = req.body?.f_password || req.query?.f_password;
  const unique_id = req.body?.unique_id || req.query?.unique_id;
  if (!student_username || !student_password) return res.status(400).json({ status: "error", code: "400", error: "Missing credentials" });
  if (!unique_id) return res.status(400).json({ status: "error", code: "400", error: "Missing device id" });

  common.selectAll("select * from franchise where f_username = ?", [student_username], async function (callback) {
    if (callback.code != 200) {
      logSecurityEvent(req, "f_switch_device_failed");
      return res.json({ status: "error", code: "500", error: "Your username or password is incorrect." });
    }
    const row = callback.result[0];
    const ok = await verifyPassword(student_password, row.f_password);
    if (!ok) {
      logSecurityEvent(req, "f_switch_device_failed");
      return res.json({ status: "error", code: "500", error: "Your username or password is incorrect." });
    }
    if (needsPasswordUpgrade(row.f_password, student_password)) {
      try { common.update({ f_password: await hashPassword(student_password) }, "f_id", row.f_id, "franchise", () => {}); } catch (_e) {}
    }
    common.execute_query("update franchise set unique_id = ? where f_id = ?", [unique_id, row.f_id], function (u) {
      if (u.code != SUCCESS) return res.json({ status: "error", code: "500", error: "Could not switch device. Please try again." });
      const safe = { ...callback, result: callback.result.map(({ f_password, ...rest }) => rest) };
      try { safe.token = signToken({ id: row.f_id, role: "franchise", username: row.f_username, device_id: unique_id }); safe.token_type = "Bearer"; } catch (_e) {}
      logSecurityEvent(req, "f_device_switched");
      return res.json(safe);
    });
  });
};

const RESET_TTL_MINUTES = Number(process.env.PASSWORD_RESET_TTL_MINUTES || 15);
const RESET_MAX_ATTEMPTS = Number(process.env.PASSWORD_RESET_MAX_ATTEMPTS || 5);

function hashResetToken(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}
function generateResetCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}
function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function createResetRecord({ userType, userRefId, username, requestedBy, requestedDeviceId, codeOverride }) {
  return new Promise((resolve) => {
    const plainCode = codeOverride || generateResetCode();
    const rec = {
      user_type: userType,
      user_ref_id: userRefId || null,
      username,
      code_hash: hashResetToken(plainCode),
      expires_at: new Date(Date.now() + Math.max(1, RESET_TTL_MINUTES) * 60 * 1000),
      attempts: 0,
      max_attempts: Math.max(1, RESET_MAX_ATTEMPTS),
      requested_by: requestedBy || "self",
      requested_device_id: requestedDeviceId || null,
      created_at: getCurrentDateTime(),
    };
    common.execute_query(
      "UPDATE password_reset_codes SET used_at = NOW() WHERE user_type=? AND username=? AND used_at IS NULL",
      [userType, username],
      function () {
        common.insert(rec, "password_reset_codes", function (cb) {
          if (cb && cb.code === SUCCESS) return resolve({ ok: true, code: plainCode, expires_in_minutes: Math.max(1, RESET_TTL_MINUTES) });
          return resolve({ ok: false, error: cb && cb.error ? cb.error : "Failed to create reset code" });
        });
      }
    );
  });
}

function consumeResetRecord({ userType, username, code }) {
  return new Promise((resolve) => {
    common.select_first(
      "SELECT reset_id, code_hash, expires_at, used_at, attempts, max_attempts FROM password_reset_codes WHERE user_type=? AND username=? AND used_at IS NULL ORDER BY reset_id DESC LIMIT 1",
      [userType, username],
      function (row) {
        if (!row || row.code != SUCCESS || !row.result) return resolve({ ok: false, error_code: "INVALID_RESET_CODE", error: "Invalid or expired reset code" });
        const rec = row.result;
        if (rec.used_at) return resolve({ ok: false, error_code: "USED_RESET_CODE", error: "Reset code already used" });
        if (new Date(rec.expires_at).getTime() < Date.now()) return resolve({ ok: false, error_code: "EXPIRED_RESET_CODE", error: "Reset code expired" });
        if (Number(rec.attempts || 0) >= Number(rec.max_attempts || RESET_MAX_ATTEMPTS)) {
          return resolve({ ok: false, error_code: "TOO_MANY_ATTEMPTS", error: "Reset code attempts exceeded" });
        }
        const matches = safeEqual(rec.code_hash, hashResetToken(code));
        if (!matches) {
          common.execute_query(
            "UPDATE password_reset_codes SET attempts = attempts + 1 WHERE reset_id = ?",
            [rec.reset_id],
            function () { resolve({ ok: false, error_code: "INVALID_RESET_CODE", error: "Invalid or expired reset code" }); }
          );
          return;
        }
        common.execute_query(
          "UPDATE password_reset_codes SET used_at = NOW() WHERE reset_id = ? AND used_at IS NULL",
          [rec.reset_id],
          function (upd) {
            if (upd && upd.code === SUCCESS) return resolve({ ok: true, reset_id: rec.reset_id });
            return resolve({ ok: false, error_code: "INVALID_RESET_CODE", error: "Invalid or expired reset code" });
          }
        );
      }
    );
  });
}

exports.request_password_reset = function (req, res) {
  const username = (req.body?.student_username || req.query?.student_username || "").trim();
  const deviceId = (req.body?.unique_id || req.query?.unique_id || "").trim();
  if (!username) return res.status(400).json({ status: "error", code: "400", error: "Missing username" });
  common.select_first("select student_id, student_username, unique_id from student where student_username = ?", [username], async function (cb) {
    if (!cb || cb.code != SUCCESS || !cb.result) {
      return res.json({ status: "success", code: "200", message: "If account exists, reset code created" });
    }
    const student = cb.result;
    const sameDevice = deviceId && student.unique_id && String(student.unique_id) === String(deviceId);
    const created = await createResetRecord({
      userType: "student",
      userRefId: student.student_id,
      username,
      requestedBy: sameDevice ? "self_device" : "self",
      requestedDeviceId: deviceId || null,
    });
    if (!created.ok) {
      logSecurityEvent(req, "password_reset_create_failed");
      return res.status(500).json({ status: "error", code: "500", error: "Unable to create reset code" });
    }
    logSecurityEvent(req, "password_reset_requested");
    const response = { status: "success", code: "200", message: "Reset code created", expires_in_minutes: created.expires_in_minutes };
    if (sameDevice || process.env.NODE_ENV !== "production") response.reset_code = created.code;
    if (sameDevice || process.env.NODE_ENV !== "production") response.reset_token = created.code;
    res.json(response);
  });
};

exports.request_f_password_reset = function (req, res) {
  const username = (req.body?.f_username || req.query?.f_username || "").trim();
  const deviceId = (req.body?.unique_id || req.query?.unique_id || "").trim();
  if (!username) return res.status(400).json({ status: "error", code: "400", error: "Missing username" });
  common.select_first("select f_id, f_username, unique_id from franchise where f_username = ?", [username], async function (cb) {
    if (!cb || cb.code != SUCCESS || !cb.result) {
      return res.json({ status: "success", code: "200", message: "If account exists, reset code created" });
    }
    const row = cb.result;
    const sameDevice = deviceId && row.unique_id && String(row.unique_id) === String(deviceId);
    const created = await createResetRecord({
      userType: "franchise",
      userRefId: row.f_id,
      username,
      requestedBy: sameDevice ? "self_device" : "self",
      requestedDeviceId: deviceId || null,
    });
    if (!created.ok) return res.status(500).json({ status: "error", code: "500", error: "Unable to create reset code" });
    logSecurityEvent(req, "f_password_reset_requested");
    const response = { status: "success", code: "200", message: "Reset code created", expires_in_minutes: created.expires_in_minutes };
    if (sameDevice || process.env.NODE_ENV !== "production") { response.reset_code = created.code; response.reset_token = created.code; }
    res.json(response);
  });
};

exports.generate_franchise_reset_code = function (req, res) {
  if (!req.user) return res.status(401).json({ status: "error", code: "401", error: "Authentication required" });
  if (!["admin"].includes(req.user.role)) return res.status(403).json({ status: "error", code: "403", error: "Forbidden" });
  const username = (req.body?.f_username || req.query?.f_username || "").trim();
  const franchiseId = req.body?.f_id || req.query?.f_id;
  if (!username && !franchiseId) return res.status(400).json({ status: "error", code: "400", error: "Missing franchise identifier" });
  const q = franchiseId ? "select f_id, f_username from franchise where f_id = ?" : "select f_id, f_username from franchise where f_username = ?";
  const p = [franchiseId || username];
  common.select_first(q, p, async function (cb) {
    if (!cb || cb.code != SUCCESS || !cb.result) return res.status(404).json({ status: "error", code: "404", error: "Franchise not found" });
    const row = cb.result;
    const created = await createResetRecord({ userType: "franchise", userRefId: row.f_id, username: row.f_username, requestedBy: req.user.role, requestedDeviceId: null });
    if (!created.ok) return res.status(500).json({ status: "error", code: "500", error: "Unable to create reset code" });
    logSecurityEvent(req, "franchise_reset_code_generated");
    return res.json({ status: "success", code: "200", message: "Reset code created", reset_code: created.code, expires_in_minutes: created.expires_in_minutes, result: { f_id: row.f_id, f_username: row.f_username } });
  });
};

exports.f_reset_password_with_code = async function (req, res) {
  const f_username = (req.body?.f_username || req.query?.f_username || "").trim();
  const f_password = req.body?.f_password || req.query?.f_password;
  const reset_code = (req.body?.reset_code || req.query?.reset_code || "").trim();
  const clear_device = String(req.body?.clear_device || req.query?.clear_device || "1") === "1";
  if (!f_username || !f_password || !reset_code) return res.status(400).json({ status: "error", code: "400", error: "Missing parameters" });
  const consumed = await consumeResetRecord({ userType: "franchise", username: f_username, code: reset_code });
  if (!consumed.ok) {
    logSecurityEvent(req, "f_password_reset_invalid_code");
    return res.status(401).json({ status: "error", code: "401", error_code: consumed.error_code || "INVALID_RESET_CODE", error: consumed.error || "Invalid or expired reset code" });
  }
  const hashed = config.legacy_md5_passwords && isMd5Hash(f_password) ? f_password : await hashPassword(f_password);
  const updateObj = { f_password: hashed };
  if (clear_device) updateObj.unique_id = null;
  common.update(updateObj, "f_username", f_username, "franchise", function (call1) {
    logSecurityEvent(req, "f_password_changed_with_code");
    res.json(call1);
  });
};

exports.generate_student_reset_code = function (req, res) {
  if (!req.user) return res.status(401).json({ status: "error", code: "401", error: "Authentication required" });
  if (!["admin", "franchise"].includes(req.user.role)) return res.status(403).json({ status: "error", code: "403", error: "Forbidden" });
  const username = (req.body?.student_username || req.query?.student_username || "").trim();
  const rawId = req.body?.student_id ?? req.query?.student_id;
  const studentId = rawId !== undefined && rawId !== null && String(rawId).trim() !== "" ? String(rawId).trim() : "";
  if (!username && !studentId) return res.status(400).json({ status: "error", code: "400", error: "Missing student identifier" });

  const findStudent = (done) => {
    if (studentId) {
      return common.select_first("select student_id, student_username from student where student_id = ?", [studentId], function (cb) {
        if (cb && cb.code == SUCCESS && cb.result) return done(cb.result);
        if (username) return common.select_first("select student_id, student_username from student where student_username = ?", [username], function (cb2) {
          if (cb2 && cb2.code == SUCCESS && cb2.result) return done(cb2.result);
          return done(null);
        });
        return done(null);
      });
    }
    return common.select_first("select student_id, student_username from student where student_username = ?", [username], function (cb) {
      if (cb && cb.code == SUCCESS && cb.result) return done(cb.result);
      return done(null);
    });
  };

  findStudent(async function (student) {
    if (!student) {
      return res.status(404).json({ status: "error", code: "404", error: "Student not found" });
    }
    const created = await createResetRecord({
      userType: "student",
      userRefId: student.student_id,
      username: student.student_username,
      requestedBy: (req.user && req.user.role) || "franchise",
      requestedDeviceId: null,
    });
    if (!created.ok) return res.status(500).json({ status: "error", code: "500", error: "Unable to create reset code" });
    logSecurityEvent(req, "student_reset_code_generated");
    return res.json({
      status: "success",
      code: "200",
      message: "Reset code created",
      reset_code: created.code,
      expires_in_minutes: created.expires_in_minutes,
      result: { student_id: student.student_id, student_username: student.student_username }
    });
  });
};

exports.reset_password_with_code = async function (req, res) {
  const student_username = (req.body?.student_username || req.query?.student_username || "").trim();
  const student_password = req.body?.student_password || req.query?.student_password;
  const reset_code = (req.body?.reset_code || req.query?.reset_code || "").trim();
  const clear_device = String(req.body?.clear_device || req.query?.clear_device || "1") === "1";
  if (!student_username || !student_password || !reset_code) {
    return res.status(400).json({ status: "error", code: "400", error: "Missing parameters" });
  }
  const consumed = await consumeResetRecord({ userType: "student", username: student_username, code: reset_code });
  if (!consumed.ok) {
    logSecurityEvent(req, "password_reset_invalid_code");
    return res.status(401).json({ status: "error", code: "401", error_code: consumed.error_code || "INVALID_RESET_CODE", error: consumed.error || "Invalid or expired reset code" });
  }
  const hashed = config.legacy_md5_passwords && isMd5Hash(student_password) ? student_password : await hashPassword(student_password);
  const updateObj = { student_password: hashed };
  if (clear_device) updateObj.unique_id = null;
  common.update(updateObj, "student_username", student_username, "student", function (call1) {
    logSecurityEvent(req, "password_changed_with_code");
    res.json(call1);
  });
};

exports.check_student_status = function (req, res) {
  common.selectAll(
    "select count(*) as count from student where is_externally_added = 1",
    function (callback) {
      console.log(callback);
      res.json(callback);
    }
  );
};

exports.get_profile = async function (req, res) {
  try {
    let student_id = parseInt(req.query.student_id, 10);
    if (isNaN(student_id)) return res.json({ code: "400", status: "fail", message: "Invalid student_id parameter." });
    if (req.user?.role === "student" && Number(req.user.id) !== student_id) {
      return res.status(403).json({ status: "error", code: "403", error: "Forbidden" });
    }

    const studentData = await new Promise((resolve) =>
      common.selectAll(
        "SELECT student_id,student_name,student_phone,student_email,student_address,student_pic,student_username,start_date,end_date,is_externally_added,login_flag,unique_id,is_delete,is_active,created_by,created_date,modified_by,modified_date,ip_address FROM student WHERE student_id = ?",
        [student_id],
        resolve
      )
    );

    if (studentData.code !== SUCCESS || !studentData.result.length) {
      return res.json(studentData);
    }

    let profile = studentData.result[0];

    // 2. Fetch all dependent stats in parallel
    const [
      quizAttemptedRes,
      totalSubjectsRes,
      studentProgressRes,
      totalVideosRes,
      totalNotesRes,
      totalCoursesRes
    ] = await Promise.all([
      // Count distinct subjects attempted in quiz_result
      new Promise((res) =>
        common.select_first(
          `SELECT COUNT(DISTINCT subject_id) AS quiz_attempted FROM quiz_result WHERE student_id = ${student_id}`,
          res
        )
      ),
      // Active subjects (Used as total_quiz in UI)
      new Promise((res) =>
        common.select_first(
          `SELECT COUNT(*) AS total FROM subject WHERE is_delete = 0 AND is_active = 1`,
          res
        )
      ),
      // Progress array for videos
      new Promise((res) =>
        common.selectAll(
          `SELECT MAX(progress) AS progress FROM student_progress WHERE type = 1 AND student_id = ${student_id} GROUP BY type_id`,
          res
        )
      ),
      // Total Videos
      new Promise((res) =>
        common.select_first(
          `SELECT COUNT(*) AS total_videos FROM video WHERE is_delete = 0 AND is_active = 1`,
          res
        )
      ),
      // Total Notes
      new Promise((res) =>
        common.select_first(
          `SELECT COUNT(*) AS total_notes FROM note WHERE is_delete = 0 AND is_active = 1`,
          res
        )
      ),
      // Total Courses
      new Promise((res) =>
        common.select_first(
          `SELECT COUNT(*) AS total_courses FROM course WHERE is_delete = 0 AND is_active = 1`,
          res
        )
      )
    ]);

    // 3. Process aggregates and attach to response
    profile.quiz_attempted = quizAttemptedRes?.result?.quiz_attempted || 0;
    profile.total_quiz = totalSubjectsRes?.result?.total || 0;
    profile.total_notes = totalNotesRes?.result?.total_notes || 0;

    // NOTE: Replace this query with an enrollment table check (e.g. `student_course`)
    // if courses are student-specific in your DB design.
    profile.total_courses = totalCoursesRes?.result?.total_courses || 0;

    // Calculate video progress ratio
    let totalVideos = totalVideosRes?.result?.total_videos || 0;
    profile.total_video = totalVideos;

    if (
      totalVideos > 0 &&
      studentProgressRes.code === SUCCESS &&
      Array.isArray(studentProgressRes.result)
    ) {
      let sum = studentProgressRes.result.reduce(
        (acc, curr) => acc + (curr.progress || 0),
        0
      );
      profile.video_progress = sum / totalVideos;
    } else {
      profile.video_progress = 0;
    }

    return res.json(studentData);
  } catch (error) {
    return res.json({
      code: "500",
      status: "failed",
      message: "Internal server error",
      error: error.message
    });
  }
};

// exports.get_profile = function (req, res) {
//   let student_id = req.query.student_id;
//   var total_courses = 0;
//   var total_video = 0;
//   var total_notes = 0;

//   common.selectAll(
//     "select * from student where student_id =" + student_id,
//     function (call1) {
//       console.log(call1);
//       if (call1.code == SUCCESS) {
//         let query =
//           "SELECT count(*) as quiz_attempted from (select * from quiz_result where student_id =" +
//           student_id +
//           " group by subject_id) as c";

//         let q = `SELECT COUNT(DISTINCT subject_id) AS quiz_attempted
//         FROM quiz_result
//         WHERE student_id = ${student_id};`;

//         common.select_first(q, function (call2) {
//           if (call2.code == SUCCESS) {
//             call1.result[0]["quiz_attempted"] = call2.result.quiz_attempted;
//             common.select_first(
//               "select count(*) as total from subject where is_delete =0 and is_active =1",
//               function (call5) {
//                 if (call5.code == SUCCESS) {
//                   call1.result[0]["total_quiz"] = call5.result.total;
//                   console.log(call1);
//                   common.selectAll(
//                     "select max(progress) as progress from student_progress as p where p.type=1 and student_id =" +
//                       student_id +
//                       " group by type_id",
//                     function (call3) {
//                       common.select_first(
//                         "select count(*) as total_videos from video where is_delete=0 and is_active =1",
//                         function (call4) {
//                           if (call4.code == SUCCESS && call3.code == SUCCESS) {
//                             call1.result[0]["total_video"] =
//                               call4.result.total_videos;
//                             console.log("success");
//                             let sum = 0;
//                             call3.result.forEach((progress) => {
//                               console.log(progress);
//                               sum += progress.progress;
//                             });
//                             console.log("sum : " + sum);
//                             console.log("sum : " + call4.result.total_videos);
//                             if (call4.result.total_videos > 0) {
//                               call1.result[0]["video_progress"] =
//                                 sum / call4.result.total_videos;
//                             } else {
//                               call1.result[0]["video_progress"] = 0;
//                             }
//                             common.select_first(
//                               "select count(*) as total_notes from note where is_delete =0 and is_active = 1",
//                               function (call6) {
//                                 if (call6.code == SUCCESS) {
//                                   call1.result[0]["total_notes"] =
//                                     call6.result.total_notes;
//                                 } else {
//                                   call1.result[0]["total_notes"] = 0;
//                                 }
//                                 common.select_first(
//                                   "select count(*) as total_courses from course where is_delete =0 and is_active = 1",
//                                   function (call6) {
//                                     if (call6.code == SUCCESS) {
//                                       call1.result[0]["total_courses"] =
//                                         call6.result.total_courses;
//                                     } else {
//                                       call1.result[0]["total_courses"] = 0;
//                                     }
//                                     res.json(call1);
//                                   }
//                                 );
//                                 //res.json(call1);
//                               }
//                             );
//                           } else {
//                             console.log("fail");
//                             call1.result[0]["video_progress"] = 0;
//                             common.select_first(
//                               "select count(*) as total_notes from note where is_delete =0 and is_active = 1",
//                               function (call6) {
//                                 if (call6.code == SUCCESS) {
//                                   call1.result[0]["total_notes"] =
//                                     call6.result.total_notes;
//                                 } else {
//                                   call1.result[0]["total_notes"] = 0;
//                                 }
//                                 common.select_first(
//                                   "select count(*) as total_courses from course where is_delete =0 and is_active = 1",
//                                   function (call6) {
//                                     if (call6.code == SUCCESS) {
//                                       call1.result[0]["total_courses"] =
//                                         call6.result.total_courses;
//                                     } else {
//                                       call1.result[0]["total_courses"] = 0;
//                                     }
//                                     res.json(call1);
//                                   }
//                                 );
//                                 //res.json(call1);
//                               }
//                             );
//                           }
//                         }
//                       );
//                     }
//                   );
//                 } else {
//                   call1.result[0]["total_quiz"] = 0;
//                 }
//               }
//             );
//           } else {
//             res.json(call1);
//             console.log(call2);
//           }
//         });
//       } else {
//         res.json(call1);
//       }
//     }
//   );

/*common.select_first("select * from student where student_id = " + student_id + ";SELECT count(*) as quiz_attempted from (select * from quiz_result where student_id =" + +student_id + " group by subject_id) as c;",
        function (call2) {
            console.log(call2);
            if (call2.code == SUCCESS) {
                call1.result['quiz_attempted'] = call2.result.
            }
        });*/
// };

exports.add_student = async function (req, res) {
  let result = req.body || {};
  if (!result.student_phone || !result.student_username) {
    return res.status(400).json({ status: "error", code: "400", error: "Missing required fields" });
  }

  let obj = {
    student_name: result.student_name,
    student_phone: result.student_phone ?? null,
    student_email: result.student_email ?? null,
    student_address: result.student_address ?? null,
    student_pic: result.student_pic ?? null,
    student_username: result.student_username ?? null,
    student_password: result.student_password ? await hashPassword(result.student_password) : null,
    start_date: result.start_date ?? null,
    end_date: result.end_date ?? null,
    is_externally_added: 1,
    is_active: 1,
    is_delete: 1,
    created_by: result.f_id,
    created_date: getCurrentDateTime()
  };

  common.select_first(
    "select * from student where student_phone = ? or student_username = ?",
    [result.student_phone, result.student_username],
    function (call1) {
      if (call1.code == 200) {
        res.json({
          status: "error",
          code: "400",
          error: "Student already exist with this username or contact number."
        });
      } else {
        common.insert(obj, "student", function (callback1) {
          res.json(callback1);
        });
      }
    }
  );
};

exports.add_student_attendance = function (req, res) {
  let result = req.body;

  let obj = {
    student_id: result.student_id,
    arriving_time: getCurrentDateTime(),
    created_by: result.f_id,
    created_date: getCurrentDateTime()
  };

  common.insert(obj, "student_attendance", function (callback1) {
    console.log(callback1);
    res.json(callback1);
  });
};

exports.get_attendance_report = function (req, res) {
  let item = req.query;

  let start_date = item.start_date;
  let end_date = item.end_date;

  let query =
    "SELECT  sa.student_id,  s.student_name," +
    "DATEDIFF('" +
    end_date +
    "', '" +
    start_date +
    "') + 1 AS total_days,  " +
    "COUNT(DISTINCT CASE WHEN sa.arriving_time IS NOT NULL THEN DATE(sa.created_date) END) AS present_days, " +
    " (DATEDIFF('" +
    end_date +
    "', '" +
    start_date +
    "') + 1 - COUNT(DISTINCT CASE WHEN sa.arriving_time IS NOT NULL THEN DATE(sa.created_date) END)) AS absent_days, " +
    " (COUNT(DISTINCT CASE WHEN sa.arriving_time IS NOT NULL THEN DATE(sa.created_date) END) / (DATEDIFF('" +
    end_date +
    "', '" +
    start_date +
    "') + 1)) * 100 AS percentage " +
    "FROM  student_attendance AS sa JOIN   student AS s ON   sa.student_id = s.student_id WHERE  DATE(sa.created_date) BETWEEN '" +
    start_date +
    "' AND '" +
    end_date +
    "' GROUP BY  sa.student_id, s.student_name";
  common.selectAll(query, function (call1) {
    res.json(call1);
  });
};

exports.get_attendance_report_by_student = function (req, res) {
  let item = req.query;

  let start_date = item.start_date;
  let end_date = item.end_date;
  let student_id = item.student_id;

  let query =
    "SELECT    sa.student_id,   s.student_name,   DATE(sa.created_date) AS attendance_date,   sa.arriving_time,   sa.leaving_time " +
    "FROM " +
    "student_attendance AS sa JOIN " +
    " student  s" +
    " ON" +
    "  sa.student_id = s.student_id " +
    "WHERE " +
    "  sa.student_id = '" +
    student_id +
    "'" +
    "AND DATE(sa.created_date) BETWEEN '" +
    start_date +
    "' AND '" +
    end_date +
    "'" +
    "ORDER BY attendance_date";

  let query1 =
    "SELECT d.date AS attendance_date,s.student_id,s.student_name,sa.arriving_time FROM" +
    "(SELECT  DATE('" +
    start_date +
    "' + INTERVAL (a.a + (10 * b.a) + (100 * c.a)) DAY) AS date FROM( SELECT 0 AS a UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9) AS a        CROSS JOIN(SELECT 0 AS a UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9) AS b CROSS JOIN(                SELECT 0 AS a UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL                SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9            ) AS c    ) AS d LEFT JOIN    student AS s ON     s.student_id = '" +
    student_id +
    "' LEFT JOIN    student_attendance AS sa ON     s.student_id = sa.student_id      AND DATE(sa.created_date) = d.date WHERE     d.date BETWEEN '" +
    start_date +
    "' AND '" +
    end_date +
    "' ORDER BY     d.date;";

  common.selectAll(query1, function (call1) {
    res.json(call1);
  });
};

exports.call_reset_device = function (req, res) {
  const request = req.body;
  const studentId = parseInt(request.student_id, 10);
  if (Number.isNaN(studentId)) return res.status(400).json({ status: "error", code: "400", error: "Invalid student_id" });
  common.execute_query("update student set unique_id = NULL where student_id = ?", [studentId], function (call) {
    res.json(call);
  });
};

exports.get_student = function (req, res) {
  let query =
    "SELECT  s.*,  a.arriving_time FROM  student AS s LEFT JOIN  student_attendance AS a ON  s.student_id = a.student_id  AND DATE(a.created_date) = CURDATE();";
  common.selectAll(query, function (callback) {
    console.log(callback.code);
    res.json(callback);
  });
};

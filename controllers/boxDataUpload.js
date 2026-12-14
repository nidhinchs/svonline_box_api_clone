let local = require("./common");

const BATCH = 200;

function now() {
  return getCurrentDateTime();
}

function toInt(v) {
  const n = parseInt(v, 10);
  return Number.isNaN(n) ? 0 : n;
}

function localQuery(sql, params) {
  return new Promise((resolve) => {
    // common.selectAll returns {code,...} shape
    local.selectAll(sql, params || [], (result) => resolve(result));
  });
}

function centralQuery(sql, params) {
  return new Promise((resolve) => {
    const conn = require("../config/admin_db");
    conn.query(sql, params || [], (err, results) => {
      if (err) return resolve({ code: "400", error: err.message });
      resolve({ code: "200", result: results });
    });
  });
}

async function getState(deviceId) {
  const r = await centralQuery("select * from box_data_sync_state where device_id = ? limit 1", [deviceId]);
  if (r.code === "200" && r.result && r.result.length) return r.result[0];
  return {
    device_id: deviceId,
    last_student_id: 0,
    last_attendance_id: 0,
    last_progress_id: 0,
    last_result_id: 0,
    last_result_detail_id: 0
  };
}

async function saveState(deviceId, patch) {
  const state = Object.assign({ device_id: deviceId }, patch);
  await centralQuery(
    "insert into box_data_sync_state (device_id,last_student_id,last_attendance_id,last_progress_id,last_result_id,last_result_detail_id,last_upload_at,last_status,last_error) " +
      "values (?,?,?,?,?,?,?,?,?) " +
      "on duplicate key update last_student_id=values(last_student_id), last_attendance_id=values(last_attendance_id), last_progress_id=values(last_progress_id), last_result_id=values(last_result_id), last_result_detail_id=values(last_result_detail_id), last_upload_at=values(last_upload_at), last_status=values(last_status), last_error=values(last_error)",
    [
      deviceId,
      toInt(state.last_student_id),
      toInt(state.last_attendance_id),
      toInt(state.last_progress_id),
      toInt(state.last_result_id),
      toInt(state.last_result_detail_id),
      state.last_upload_at || now(),
      state.last_status || "success",
      state.last_error || null
    ]
  );
}

async function upsertRows(table, columns, rows, updateCols) {
  if (!rows.length) return { received: 0, upserted: 0, failed: 0 };
  let upserted = 0;
  let failed = 0;
  const allowed = new Set(columns);
  for (const row of rows) {
    const values = columns.map((c) => row[c] === undefined ? null : row[c]);
    const updates = (updateCols || columns.filter((c) => c !== "device_id" && c.indexOf("source_") !== 0))
      .map((c) => allowed.has(c) ? "`" + c + "`=values(`" + c + "`)" : (c === "synced_at" ? "`synced_at`=now()" : null))
      .filter(Boolean)
      .join(", ");
    const sql =
      "insert into ?? (" + columns.map((c) => "`" + c + "`").join(",") + ") values (" + columns.map(() => "?").join(",") + ") " +
      (updates ? "on duplicate key update " + updates : "");
    const r = await centralQuery(sql.replace("??", "`" + table + "`"), values);
    if (r.code === "200") upserted++; else failed++;
  }
  return { received: rows.length, upserted, failed };
}

async function uploadStudents(deviceId, state) {
  const r = await localQuery("select * from student where student_id > ? order by student_id asc limit ?", [toInt(state.last_student_id), BATCH]);
  if (r.code !== "200" || !r.result || !r.result.length) return { count: 0, last: toInt(state.last_student_id) };
  const rows = r.result.map((s) => ({
    device_id: deviceId,
    source_student_id: s.student_id,
    student_name: s.student_name || null,
    student_phone: s.student_phone || null,
    student_email: s.student_email || null,
    student_address: s.student_address || null,
    student_username: s.student_username || null,
    start_date: s.start_date || null,
    end_date: s.end_date || null,
    is_active: s.is_active == null ? null : s.is_active,
    is_delete: s.is_delete == null ? null : s.is_delete,
    created_date: s.created_date || null,
    modified_date: s.modified_date || null
  }));
  const summary = await upsertRows(
    "box_student_snapshot",
    ["device_id","source_student_id","student_name","student_phone","student_email","student_address","student_username","start_date","end_date","is_active","is_delete","created_date","modified_date"],
    rows,
    ["student_name","student_phone","student_email","student_address","student_username","start_date","end_date","is_active","is_delete","created_date","modified_date","synced_at"]
  );
  const last = toInt(r.result[r.result.length - 1].student_id);
  return { count: rows.length, last, summary };
}

async function uploadAttendance(deviceId, state) {
  const r = await localQuery("select * from student_attendance where attendance_id > ? order by attendance_id asc limit ?", [toInt(state.last_attendance_id), BATCH]);
  if (r.code !== "200" || !r.result || !r.result.length) return { count: 0, last: toInt(state.last_attendance_id) };
  const rows = r.result.map((a) => ({
    device_id: deviceId,
    source_attendance_id: a.attendance_id,
    source_student_id: a.student_id || null,
    arriving_time: a.arriving_time || a.attendance_time || a.created_date || a.attendance_date || null,
    created_date: a.created_date || a.attendance_date || null
  }));
  const summary = await upsertRows(
    "box_student_attendance",
    ["device_id","source_attendance_id","source_student_id","arriving_time","created_date"],
    rows,
    ["source_student_id","arriving_time","created_date","synced_at"]
  );
  return { count: rows.length, last: toInt(r.result[r.result.length - 1].attendance_id), summary };
}

async function uploadProgress(deviceId, state) {
  const r = await localQuery("select * from student_progress where progress_id > ? order by progress_id asc limit ?", [toInt(state.last_progress_id), BATCH]);
  if (r.code !== "200" || !r.result || !r.result.length) return { count: 0, last: toInt(state.last_progress_id) };
  const rows = r.result.map((p) => ({
    device_id: deviceId,
    source_progress_id: p.progress_id,
    source_student_id: p.student_id || null,
    subject_id: p.subject_id || null,
    type: p.type == null ? null : p.type,
    type_id: p.type_id == null ? null : p.type_id,
    progress: p.progress == null ? null : p.progress,
    created_date: p.created_date || null
  }));
  const summary = await upsertRows(
    "box_student_progress",
    ["device_id","source_progress_id","source_student_id","subject_id","type","type_id","progress","created_date"],
    rows,
    ["source_student_id","subject_id","type","type_id","progress","created_date","synced_at"]
  );
  return { count: rows.length, last: toInt(r.result[r.result.length - 1].progress_id), summary };
}

async function uploadResults(deviceId, state) {
  const r = await localQuery("select * from quiz_result where result_id > ? order by result_id asc limit ?", [toInt(state.last_result_id), BATCH]);
  if (r.code !== "200" || !r.result || !r.result.length) return { count: 0, last: toInt(state.last_result_id) };
  const rows = r.result.map((x) => ({
    device_id: deviceId,
    source_result_id: x.result_id,
    source_student_id: x.student_id || null,
    subject_id: x.subject_id || null,
    total_score: x.total_score == null ? null : x.total_score,
    obtained_score: x.obtained_score == null ? null : x.obtained_score,
    total_time: x.total_time || null,
    time_to_complete: x.time_to_complete || null,
    created_date: x.created_date || null
  }));
  const summary = await upsertRows(
    "box_quiz_result",
    ["device_id","source_result_id","source_student_id","subject_id","total_score","obtained_score","total_time","time_to_complete","created_date"],
    rows,
    ["source_student_id","subject_id","total_score","obtained_score","total_time","time_to_complete","created_date","synced_at"]
  );
  return { count: rows.length, last: toInt(r.result[r.result.length - 1].result_id), summary };
}

async function uploadResultDetails(deviceId, state) {
  const r = await localQuery("select * from quiz_result_detail where detail_id > ? order by detail_id asc limit ?", [toInt(state.last_result_detail_id), BATCH]);
  if (r.code !== "200" || !r.result || !r.result.length) return { count: 0, last: toInt(state.last_result_detail_id) };
  const rows = r.result.map((d) => ({
    device_id: deviceId,
    source_detail_id: d.detail_id,
    source_result_id: d.result_id || null,
    quiz_id: d.quiz_id || null,
    selected_answer: d.selected_answer || null,
    right_answer: d.right_answer || null,
    created_date: d.created_date || null
  }));
  const summary = await upsertRows(
    "box_quiz_result_detail",
    ["device_id","source_detail_id","source_result_id","quiz_id","selected_answer","right_answer","created_date"],
    rows,
    ["source_result_id","quiz_id","selected_answer","right_answer","created_date","synced_at"]
  );
  return { count: rows.length, last: toInt(r.result[r.result.length - 1].detail_id), summary };
}

let uploadInFlight = false;

function resolveDeviceId(value) {
  const raw = value === undefined || value === null || value === "" ? process.env.BOX_DEVICE_ID : value;
  if (raw === undefined || raw === null || typeof raw === "object") return null;
  const text = String(raw).trim();
  if (!text) return null;
  return text.slice(0, 150);
}

function defaultUploadDeps() {
  const { createJobStore } = require("../services/jobStore");
  const { createModeController } = require("../services/modeController");
  return {
    jobStore: createJobStore(require("../config/db")),
    modeController: createModeController(),
    logger: console
  };
}

async function shouldSkipUpload(deps) {
  const logger = (deps && deps.logger) || console;
  try {
    const active = deps && deps.jobStore ? await deps.jobStore.getActiveJob() : null;
    if (active) return { skip: true, reason: "active_job", state: active.state || null };
  } catch (error) {
    logger.error("upload guard: active job check failed:", error.message);
  }
  try {
    const status = deps && deps.modeController ? await deps.modeController.status() : { mode: "internet" };
    if (!status || status.mode !== "internet") {
      return { skip: true, reason: "mode_not_internet", mode: (status && status.mode) || "unknown" };
    }
  } catch (error) {
    logger.error("upload guard: mode check failed:", error.message);
    return { skip: true, reason: "mode_unknown" };
  }
  return { skip: false };
}

exports.shouldSkipUpload = shouldSkipUpload;

exports.uploadLocalDataToServer = async function (deviceId, callback, deps) {
  const cb = typeof callback === "function" ? callback : function () {};
  const id = resolveDeviceId(deviceId);
  if (!id) return cb({ status: "fail", code: "400", error: "Invalid device_id" });
  if (uploadInFlight) return cb({ status: "success", code: "200", message: "Upload already in progress" });
  const guard = await shouldSkipUpload(deps || defaultUploadDeps());
  if (guard.skip) {
    return cb({
      status: "success",
      code: "200",
      skipped: true,
      reason: guard.reason,
      mode: guard.mode || null,
      state: guard.state || null
    });
  }
  uploadInFlight = true;
  try {
    const state = await getState(id);
    const students = await uploadStudents(id, state);
    const attendance = await uploadAttendance(id, state);
    const progress = await uploadProgress(id, state);
    const results = await uploadResults(id, state);
    const details = await uploadResultDetails(id, state);

    const nextState = {
      last_student_id: Math.max(toInt(state.last_student_id), students.last || 0),
      last_attendance_id: Math.max(toInt(state.last_attendance_id), attendance.last || 0),
      last_progress_id: Math.max(toInt(state.last_progress_id), progress.last || 0),
      last_result_id: Math.max(toInt(state.last_result_id), results.last || 0),
      last_result_detail_id: Math.max(toInt(state.last_result_detail_id), details.last || 0),
      last_upload_at: now(),
      last_status: "success",
      last_error: null
    };
    await saveState(id, nextState);

    return cb({
      status: "success",
      code: "200",
      result: {
        device_id: id,
        students: students.summary || { received: 0 },
        attendance: attendance.summary || { received: 0 },
        progress: progress.summary || { received: 0 },
        quiz_results: results.summary || { received: 0 },
        quiz_result_details: details.summary || { received: 0 },
        cursors: nextState
      }
    });
  } catch (e) {
    await saveState(id, Object.assign({}, await getState(id), { last_upload_at: now(), last_status: "failed", last_error: String(e && e.message || e).slice(0, 500) })).catch(() => {});
    return cb({ status: "fail", code: "400", error: "Upload failed" });
  } finally {
    uploadInFlight = false;
  }
};

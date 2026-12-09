let local = require("./common");
let central = require("./admin_common");
let config = require("../config/config").config();

const BATCH = 200;

function q(db, sql, params) {
  return new Promise((resolve) => {
    db.selectAll(sql, params || [], (result) => resolve(result));
  });
}

function qFirst(db, sql, params) {
  return new Promise((resolve) => {
    db.select_first(sql, params || [], (result) => resolve(result));
  });
}

function run(db, sql, params) {
  return new Promise((resolve) => {
    db.query ? db.query(sql, params || [], (r) => resolve(r)) : db.selectAll(sql, params || [], (r) => resolve(r));
  });
}

function now() {
  return getCurrentDateTime();
}

function toInt(v) {
  const n = parseInt(v, 10);
  return Number.isNaN(n) ? 0 : n;
}

async function ensureLocalStateTable() {
  return new Promise((resolve) => {
    local.query = local.query || function () {};
    // use direct mysql through common's connection? common doesn't expose query. use selectAll with DDL via workaround not possible.
    // create table by attempting insert-friendly path; easier use local.selectAll on information_schema not needed.
    resolve();
  });
}

function localQuery(sql, params) {
  return new Promise((resolve) => {
    // common.selectAll returns {code,...} shape
    local.selectAll(sql, params || [], (result) => resolve(result));
  });
}

function localFirst(sql, params) {
  return new Promise((resolve) => {
    local.select_first(sql, params || [], (result) => resolve(result));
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

async function getState(boxId) {
  const r = await centralQuery("select * from box_data_sync_state where box_id = ? limit 1", [boxId]);
  if (r.code === "200" && r.result && r.result.length) return r.result[0];
  return {
    box_id: boxId,
    last_student_id: 0,
    last_attendance_id: 0,
    last_progress_id: 0,
    last_result_id: 0,
    last_result_detail_id: 0
  };
}

async function saveState(boxId, patch) {
  const state = Object.assign({ box_id: boxId }, patch);
  await centralQuery(
    "insert into box_data_sync_state (box_id,last_student_id,last_attendance_id,last_progress_id,last_result_id,last_result_detail_id,last_upload_at,last_status,last_error) " +
      "values (?,?,?,?,?,?,?,?,?) " +
      "on duplicate key update last_student_id=values(last_student_id), last_attendance_id=values(last_attendance_id), last_progress_id=values(last_progress_id), last_result_id=values(last_result_id), last_result_detail_id=values(last_result_detail_id), last_upload_at=values(last_upload_at), last_status=values(last_status), last_error=values(last_error)",
    [
      boxId,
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
  for (const row of rows) {
    const values = columns.map((c) => row[c] === undefined ? null : row[c]);
    const updates = (updateCols || columns.filter((c) => c !== "box_id" && c.indexOf("source_") !== 0))
      .map((c) => "`" + c + "`=values(`" + c + "`)")
      .join(", ");
    const sql =
      "insert into ?? (" + columns.map((c) => "`" + c + "`").join(",") + ") values (" + columns.map(() => "?").join(",") + ") " +
      (updates ? "on duplicate key update " + updates : "");
    const r = await centralQuery(sql.replace("??", "`" + table + "`"), values);
    if (r.code === "200") upserted++; else failed++;
  }
  return { received: rows.length, upserted, failed };
}

async function uploadStudents(boxId, state) {
  const r = await localQuery("select * from student where student_id > ? order by student_id asc limit ?", [toInt(state.last_student_id), BATCH]);
  if (r.code !== "200" || !r.result || !r.result.length) return { count: 0, last: toInt(state.last_student_id) };
  const rows = r.result.map((s) => ({
    box_id: boxId,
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
    ["box_id","source_student_id","student_name","student_phone","student_email","student_address","student_username","start_date","end_date","is_active","is_delete","created_date","modified_date"],
    rows,
    ["student_name","student_phone","student_email","student_address","student_username","start_date","end_date","is_active","is_delete","created_date","modified_date","synced_at"]
  );
  const last = toInt(r.result[r.result.length - 1].student_id);
  return { count: rows.length, last, summary };
}

async function uploadAttendance(boxId, state) {
  const r = await localQuery("select * from student_attendance where attendance_id > ? order by attendance_id asc limit ?", [toInt(state.last_attendance_id), BATCH]);
  if (r.code !== "200" || !r.result || !r.result.length) return { count: 0, last: toInt(state.last_attendance_id) };
  const rows = r.result.map((a) => ({
    box_id: boxId,
    source_attendance_id: a.attendance_id,
    source_student_id: a.student_id || null,
    arriving_time: a.arriving_time || a.attendance_time || null,
    created_date: a.created_date || a.attendance_date || null
  }));
  const summary = await upsertRows(
    "box_student_attendance",
    ["box_id","source_attendance_id","source_student_id","arriving_time","created_date"],
    rows,
    ["source_student_id","arriving_time","created_date","synced_at"]
  );
  return { count: rows.length, last: toInt(r.result[r.result.length - 1].attendance_id), summary };
}

async function uploadProgress(boxId, state) {
  const r = await localQuery("select * from student_progress where progress_id > ? order by progress_id asc limit ?", [toInt(state.last_progress_id), BATCH]);
  if (r.code !== "200" || !r.result || !r.result.length) return { count: 0, last: toInt(state.last_progress_id) };
  const rows = r.result.map((p) => ({
    box_id: boxId,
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
    ["box_id","source_progress_id","source_student_id","subject_id","type","type_id","progress","created_date"],
    rows,
    ["source_student_id","subject_id","type","type_id","progress","created_date","synced_at"]
  );
  return { count: rows.length, last: toInt(r.result[r.result.length - 1].progress_id), summary };
}

async function uploadResults(boxId, state) {
  const r = await localQuery("select * from quiz_result where result_id > ? order by result_id asc limit ?", [toInt(state.last_result_id), BATCH]);
  if (r.code !== "200" || !r.result || !r.result.length) return { count: 0, last: toInt(state.last_result_id) };
  const rows = r.result.map((x) => ({
    box_id: boxId,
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
    ["box_id","source_result_id","source_student_id","subject_id","total_score","obtained_score","total_time","time_to_complete","created_date"],
    rows,
    ["source_student_id","subject_id","total_score","obtained_score","total_time","time_to_complete","created_date","synced_at"]
  );
  return { count: rows.length, last: toInt(r.result[r.result.length - 1].result_id), summary };
}

async function uploadResultDetails(boxId, state) {
  const r = await localQuery("select * from quiz_result_detail where detail_id > ? order by detail_id asc limit ?", [toInt(state.last_result_detail_id), BATCH]);
  if (r.code !== "200" || !r.result || !r.result.length) return { count: 0, last: toInt(state.last_result_detail_id) };
  const rows = r.result.map((d) => ({
    box_id: boxId,
    source_detail_id: d.detail_id,
    source_result_id: d.result_id || null,
    quiz_id: d.quiz_id || null,
    selected_answer: d.selected_answer || null,
    right_answer: d.right_answer || null,
    created_date: d.created_date || null
  }));
  const summary = await upsertRows(
    "box_quiz_result_detail",
    ["box_id","source_detail_id","source_result_id","quiz_id","selected_answer","right_answer","created_date"],
    rows,
    ["source_result_id","quiz_id","selected_answer","right_answer","created_date","synced_at"]
  );
  return { count: rows.length, last: toInt(r.result[r.result.length - 1].detail_id), summary };
}

let uploadInFlight = false;

exports.uploadLocalDataToServer = async function (boxId, callback) {
  const cb = typeof callback === "function" ? callback : function () {};
  const id = toInt(boxId);
  if (!id) return cb({ status: "fail", code: "400", error: "Invalid box_id" });
  if (uploadInFlight) return cb({ status: "success", code: "200", message: "Upload already in progress" });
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
        box_id: id,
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

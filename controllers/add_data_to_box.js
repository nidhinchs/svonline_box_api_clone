let box_common = require("./common");
const path = require("path");

const axios = require("axios");

const course_table = "course";

const subject_table = "subject";
const video_table = "video";
const notes_table = "note";
const quiz_table = "quiz";

const { createJobStore } = require("../services/jobStore");
const { scheduleAfterResponse } = require("../services/jobScheduler");

const jobStore = createJobStore(require("../config/db"));

let video_urls = [];
let note_urls = [];
let update_id = 0;

const config = require("../config/config").config();
let baseurl = config.admin_api_base_url || "https://kashtomiseswsaumilconxole.com:3003/api/";
const MANIFEST_URL = "box/manifest?course_id=";

function adminHeaders() {
  const h = {};
  if (config.box_device_token) h["x-device-token"] = config.box_device_token;
  return h;
}

async function fetchFreshFileUrl(fileKey) {
  if (!fileKey) return null;
  try {
    const resp = await axios.get(baseurl + "box/files/url?key=" + encodeURIComponent(fileKey), { headers: adminHeaders(), timeout: 15000 });
    if (resp.data && (resp.data.code == 200 || resp.data.code == "200")) {
      const r = resp.data.result || {};
      return r.url || null;
    }
  } catch (e) { console.error("fetchFreshFileUrl failed:", e.message); }
  return null;
}
function safeKeyFromValue(v) {
  if (typeof v !== "string") return null;
  const m = v.match(/(?:^|\/)((?:images|pdfs|videos)\/[A-Za-z0-9._-]+)$/);
  return m ? m[1] : null;
}
function sqlVal(value) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return String(value);
  return "'" + String(value).replace(/'/g, "''") + "'";
}
function insertRow(table, row) {
  const cols = Object.keys(row);
  const vals = cols.map((c) => sqlVal(row[c])).join(",");
  return `INSERT INTO ${table} (${cols.join(",")}) VALUES (${vals});`;
}

function getWorker() {
  return require("./boxJobWorker").getWorker();
}

function scheduleKick(res) {
  scheduleAfterResponse(res, function () {
    getWorker().kick().catch(function (error) {
      console.error("[box-job] kick failed:", error.code || "", error.message);
    });
  });
}

exports.download_old_course = async function (req, res) {
  try {
    let active = await jobStore.getActiveJob();
    if (!active) {
      return res.status(400).json({
        code: "400",
        status: "error",
        error: "No courses are remaining to download."
      });
    }

    if (active.state !== "queued") {
      const staleMs = Number(process.env.BOX_JOB_STALE_MS || 10 * 60 * 1000);
      const requeued = await jobStore.requeueStaleJob(active.update_id, staleMs);
      if (requeued) active = requeued;
    }

    res.json({
      code: "200",
      status: "success",
      job_id: active.job_id,
      request_id: active.request_id,
      state: active.state,
      result: {
        job_id: active.job_id,
        request_id: active.request_id,
        course_id: active.course_id,
        state: active.state,
        bytes_done: active.bytes_done,
        bytes_total: active.bytes_total,
        attempts: active.attempts,
        last_error: active.last_error
      }
    });
    scheduleKick(res);
  } catch (error) {
    console.error("download_old_course failed:", error.code || error.message);
    res.status(500).json({ code: "500", status: "error", error: "Operation failed" });
  }
};

exports.download_course_with_course_id = async function (req, res) {
  const courseId = Number(req.query.course_id);
  const requestId =
    (req.query && req.query.request_id) ||
    (req.body && req.body.request_id) ||
    null;

  try {
    const result = await jobStore.enqueueJob({
      course_id: courseId,
      request_id: requestId
    });

    if (result.blocked) {
      return res.json({
        code: "600",
        status: "error",
        error:
          "There is one course downloading Request is pending. first complete it.",
        job_id: result.job.job_id,
        state: result.job.state,
        result: {
          job_id: result.job.job_id,
          request_id: result.job.request_id,
          course_id: result.job.course_id,
          state: result.job.state,
          bytes_done: result.job.bytes_done,
          bytes_total: result.job.bytes_total,
          attempts: result.job.attempts,
          last_error: result.job.last_error
        }
      });
    }

    res.json({
      code: "200",
      status: "success",
      job_id: result.job.job_id,
      request_id: result.job.request_id,
      state: result.job.state,
      result: {
        job_id: result.job.job_id,
        request_id: result.job.request_id,
        course_id: result.job.course_id,
        state: result.job.state,
        bytes_done: result.job.bytes_done,
        bytes_total: result.job.bytes_total,
        attempts: result.job.attempts,
        last_error: result.job.last_error
      }
    });
    scheduleKick(res);
  } catch (error) {
    if (error.code === "INVALID_COURSE_ID") {
      return res.status(400).json({
        code: "400",
        status: "error",
        error: "A valid course_id is required."
      });
    }
    console.error("download_course_with_course_id failed:", error.code || error.message);
    res.status(500).json({ code: "500", status: "error", error: "Operation failed" });
  }
};

// exports.get_courses = function (req, res) {
//   let query = "select * from course";

//   common.selectAll(query, function (call1) {
//     res.json(call1);
//   });
// };

exports.add_course_to_box_from_server = function (req, res) {
  // Legacy boot callers passed a callback. Keep that shape working while the
  // worker owns the actual job.
  if (typeof req === "function") {
    const callback = req;
    getWorker()
      .kick()
      .then(function (jobs) {
        callback({ code: "200", status: "success", jobs: jobs || [] });
      })
      .catch(function (error) {
        callback({ code: "400", status: "error", error: error.message });
      });
    return;
  }

  res.json({ code: "200", status: "success" });
  scheduleKick(res);
};

exports.runCourseCopy = function (job, callback) {
  let finished = false;
  function finish(result) { if (finished) return; finished = true; callback(result); }
  video_urls = [];
  note_urls = [];
  update_id = job && job.update_id;

  fetchManifest(job && job.course_id, async function (mres) {
    if (!mres || (mres.code != 200 && mres.code != "200")) {
      return finish(mres || { code: "400", status: "error", error: "Manifest fetch failed" });
    }
    const manifest = mres.result || {};
    try {
      validateManifest(manifest);
      // Build file lists + normalized local paths (no SQL file / no string splitting)
      buildQueryFromManifest(manifest);

      // C10/C12: download media before DB import; bounded concurrency + verified downloader
      await downloadMediaFiles(video_urls, update_id);
      await downloadMediaFiles(note_urls, update_id);

      // C11: transactional upserts (atomic import)
      await importManifestTransactional(manifest, db);

      // Mark legacy status row done (jobStore also marks done; this is idempotent)
      try { await update_log_status_async(); } catch (_e) {}

      finish({ code: "200", status: "success" });
    } catch (error) {
      console.error("runCourseCopy failed:", error && (error.code || error.message));
      finish({ code: "400", status: "error", error: (error && error.message) || "Course copy failed" });
    }
  });
};

function update_log_status_async() {
  return new Promise((resolve) => {
    box_common.update({ status: 1 }, "update_id", update_id, "course_update_log", function (call1) { resolve(call1); });
  });
}

function fetchManifest(courseId, callback) {
  axios.get(baseurl + MANIFEST_URL + courseId, { headers: adminHeaders(), timeout: 30000 })
    .then(function (response) {
      const data = response.data || {};
      if (data.code == 200 || data.code == "200") return callback({ code: "200", status: "success", result: data.result });
      callback({ code: "400", status: "error", error: data.error || "Manifest fetch failed" });
    })
    .catch(function (error) {
      const status = error.response && error.response.status;
      const msg = (error.response && error.response.data && error.response.data.error) || error.message;
      callback({ code: String(status || 400), status: "error", error: msg || "Manifest fetch failed" });
    });
}

function buildQueryFromManifest(manifest) {
  let query = "";
  const course = manifest.course;
  const subjects = Array.isArray(manifest.subjects) ? manifest.subjects : [];
  const videos = Array.isArray(manifest.videos) ? manifest.videos : [];
  const notes = Array.isArray(manifest.notes) ? manifest.notes : [];
  const quizzes = Array.isArray(manifest.quizzes) ? manifest.quizzes : [];
  if (course) query += insertRow("course", course) + "\n";
  subjects.forEach((subject) => {
    const row = Object.assign({}, subject);
    const fileName = path.basename(row.note_url || "");
    if (fileName && fileName !== ".") { note_urls.push({ url: row.note_url, key: safeKeyFromValue(row.note_url) }); row.note_url = `notes/${fileName}`; }
    query += insertRow(subject_table, row) + "\n";
  });
  videos.forEach((video) => {
    const row = Object.assign({}, video);
    const fileName = path.basename(row.video_path || "");
    if (fileName && fileName !== ".") { video_urls.push({ url: row.video_path, key: safeKeyFromValue(row.video_path) }); row.video_path = `videoes/${fileName}`; }
    query += insertRow(video_table, row) + "\n";
  });
  notes.forEach((note) => {
    const row = Object.assign({}, note);
    const fileName = path.basename(row.note_path || "");
    if (fileName && fileName !== ".") { note_urls.push({ url: row.note_path, key: safeKeyFromValue(row.note_path) }); row.note_path = `notes/${fileName}`; }
    query += insertRow(notes_table, row) + "\n";
  });
  quizzes.forEach((quiz) => { if (!quiz || typeof quiz !== "object") return; query += insertRow(quiz_table, quiz) + "\n"; });
  return query;
}

const downloader = require("../services/downloader");
const db = require("../config/db");

function upsertRow(conn, table, row) {
  return new Promise((resolve, reject) => {
    conn.query("INSERT INTO ?? SET ? ON DUPLICATE KEY UPDATE ?", [table, row, row], (err) => {
      if (err) return reject(err);
      resolve();
    });
  });
}

function importManifestTransactional(manifest, pool = db) {
  const course = manifest.course;
  const subjects = Array.isArray(manifest.subjects) ? manifest.subjects : [];
  const videos = Array.isArray(manifest.videos) ? manifest.videos : [];
  const notes = Array.isArray(manifest.notes) ? manifest.notes : [];
  const quizzes = Array.isArray(manifest.quizzes) ? manifest.quizzes : [];

  return new Promise((resolve, reject) => {
    pool.getConnection((err, conn) => {
      if (err) return reject(err);
      const done = (e) => {
        if (e) {
          return conn.rollback(() => { conn.release(); reject(e); });
        }
        conn.commit((commitErr) => {
          if (commitErr) return conn.rollback(() => { conn.release(); reject(commitErr); });
          conn.release();
          resolve();
        });
      };

      conn.beginTransaction(async (txErr) => {
        if (txErr) { conn.release(); return reject(txErr); }
        try {
          if (course) await upsertRow(conn, "course", course);
          for (const s of subjects) await upsertRow(conn, subject_table, s);
          for (const v of videos) await upsertRow(conn, video_table, v);
          for (const n of notes) await upsertRow(conn, notes_table, n);
          for (const q of quizzes) await upsertRow(conn, quiz_table, q);
          done();
        } catch (e) {
          done(e);
        }
      });
    });
  });
}

async function resolveDownloadUrl(entry) {
  if (entry && typeof entry === "object") {
    if (entry.key) { const fresh = await fetchFreshFileUrl(entry.key); if (fresh) return { url: fresh, key: entry.key }; }
    return { url: entry.url || null, key: entry.key || null, expectedSize: entry.expectedSize ?? null, expectedChecksum: entry.expectedChecksum ?? null };
  }
  const url = typeof entry === "string" ? entry : null;
  const key = safeKeyFromValue(url);
  if (key) { const fresh = await fetchFreshFileUrl(key); if (fresh) return { url: fresh, key }; }
  return { url, key, expectedSize: null, expectedChecksum: null };
}

function destFor(entry, folder) {
  const raw = (entry && typeof entry === "object") ? (entry.url || entry.key || "") : String(entry || "");
  let name = path.basename(String(raw).split("?")[0]);
  if (!name || name === '.' || name === '/') name = `file-${Date.now()}`;
  return path.join(folder, name);
}

function isDownloadableEntry(entry) {
  if (!entry) return false;
  if (typeof entry === "string") return entry.trim().length > 0;
  if (typeof entry === "object") return Boolean(entry.url || entry.key);
  return false;
}

async function downloadMediaFiles(entries, jobUpdateId) {
  const list = (Array.isArray(entries) ? entries : []).filter(isDownloadableEntry);
  if (list.length === 0) {
    try { if (jobUpdateId != null && typeof jobStore.updateJob === "function") await jobStore.updateJob(jobUpdateId, { bytes_done: 0, bytes_total: 0 }); } catch (_e) {}
    return { downloaded: 0, bytesDone: 0, bytesTotal: 0 };
  }

  const baseTotal = list.reduce((sum, e) => sum + (Number(e && e.expectedSize) || 0), 0);
  const concurrency = Math.max(1, Number(process.env.BOX_DOWNLOAD_CONCURRENCY || 4));
  let lastReported = 0;
  let progressWrite = Promise.resolve();
  const reportProgress = (done, total) => {
    if (jobUpdateId == null || typeof jobStore.updateJob !== "function") return;
    progressWrite = progressWrite.then(() => jobStore.updateJob(jobUpdateId, { bytes_done: done, bytes_total: total })).catch(() => {});
  };
  reportProgress(0, baseTotal);

  const files = list.map((entry) => ({
    getUrl: async () => {
      const resolved = await resolveDownloadUrl(entry);
      if (!resolved.url) {
        const err = new Error("No download URL available");
        err.code = "MISSING_URL";
        throw err;
      }
      return resolved.url;
    },
    destPath: destFor(entry, entry.folder || "./public/videos/"),
    expectedSize: entry && entry.expectedSize != null ? Number(entry.expectedSize) : null,
    expectedChecksum: entry && (entry.expectedChecksum || entry.checksum) || null,
    timeoutMs: Number(process.env.BOX_DOWNLOAD_TIMEOUT_MS || 30000),
    maxRetries: Number(process.env.BOX_DOWNLOAD_MAX_RETRIES || 3),
    backoffMs: Number(process.env.BOX_DOWNLOAD_BACKOFF_MS || 500)
  }));

  await downloader.downloadMany(files, {
    concurrency,
    stopOnError: true,
    onProgress: ({ bytesDone, bytesTotal }) => {
      const total = bytesTotal || baseTotal || 0;
      const monotonic = Math.max(lastReported, bytesDone);
      lastReported = (total > 0 && monotonic > total) ? total : monotonic;
      reportProgress(lastReported, total);
    }
  });
  await progressWrite.catch(() => {});

  const finalTotal = baseTotal || lastReported;
  return { downloaded: list.length, bytesDone: lastReported, bytesTotal: finalTotal };
}

function validateManifest(manifest) {
  if (!manifest || typeof manifest !== "object") {
    const e = new Error("Invalid manifest"); e.code = "INVALID_MANIFEST"; throw e;
  }
  if (!manifest.course || manifest.course.course_id == null) {
    const e = new Error("Manifest missing course"); e.code = "INVALID_MANIFEST"; throw e;
  }
  const arrays = ["subjects", "videos", "notes", "quizzes"];
  for (const k of arrays) {
    if (manifest[k] != null && !Array.isArray(manifest[k])) {
      const e = new Error(`Manifest ${k} must be an array`); e.code = "INVALID_MANIFEST"; throw e;
    }
  }
}

function buildQueryFromManifest(manifest) {
  // kept for compatibility with existing callers/tests; no longer written to disk
  let query = "";
  const course = manifest.course;
  const subjects = Array.isArray(manifest.subjects) ? manifest.subjects : [];
  const videos = Array.isArray(manifest.videos) ? manifest.videos : [];
  const notes = Array.isArray(manifest.notes) ? manifest.notes : [];
  const quizzes = Array.isArray(manifest.quizzes) ? manifest.quizzes : [];
  if (course) query += insertRow("course", course) + "\n";
  subjects.forEach((subject) => {
    if (!subject || typeof subject !== "object") return;
    const row = Object.assign({}, subject);
    const noteUrl = row.note_url;
    const fileName = noteUrl ? path.basename(String(noteUrl)) : "";
    if (noteUrl && fileName && fileName !== ".") {
      note_urls.push({ url: noteUrl, key: safeKeyFromValue(noteUrl), expectedSize: row.note_size ?? row.file_size ?? null, expectedChecksum: row.note_checksum ?? row.checksum ?? null, folder: "./public/notes/" });
      row.note_url = `notes/${fileName}`;
    }
    query += insertRow(subject_table, row) + "\n";
  });
  videos.forEach((video) => {
    if (!video || typeof video !== "object") return;
    const row = Object.assign({}, video);
    const videoPath = row.video_path;
    const fileName = videoPath ? path.basename(String(videoPath)) : "";
    if (videoPath && fileName && fileName !== ".") {
      video_urls.push({ url: videoPath, key: safeKeyFromValue(videoPath), expectedSize: row.video_size ?? row.file_size ?? row.size ?? null, expectedChecksum: row.video_checksum ?? row.checksum ?? null, folder: "./public/videos/" });
      row.video_path = `videoes/${fileName}`;
    }
    query += insertRow(video_table, row) + "\n";
  });
  notes.forEach((note) => {
    if (!note || typeof note !== "object") return;
    const row = Object.assign({}, note);
    const notePath = row.note_path;
    const fileName = notePath ? path.basename(String(notePath)) : "";
    if (notePath && fileName && fileName !== ".") {
      note_urls.push({ url: notePath, key: safeKeyFromValue(notePath), expectedSize: row.note_size ?? row.file_size ?? row.size ?? null, expectedChecksum: row.note_checksum ?? row.checksum ?? null, folder: "./public/notes/" });
      row.note_path = `notes/${fileName}`;
    }
    query += insertRow(notes_table, row) + "\n";
  });
  quizzes.forEach((quiz) => { if (!quiz || typeof quiz !== "object") return; query += insertRow(quiz_table, quiz) + "\n"; });
  return query;
}

function update_log_status(callback) {
  console.log("update_log_status");
  let obj = {
    status: 1
  };
  box_common.update(
    obj,
    "update_id",
    update_id,
    "course_update_log",
    function (call1) {
      callback(call1);
    }
  );
}


exports.importManifestTransactional = importManifestTransactional;
exports.downloadMediaFiles = downloadMediaFiles;
exports.validateManifest = validateManifest;
exports._destFor = destFor;

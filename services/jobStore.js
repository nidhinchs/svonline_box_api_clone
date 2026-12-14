const crypto = require("crypto");
const {
  STATES,
  ACTIVE_STATES,
  assertTransition,
  normalizeRequestId
} = require("./jobState");

const ACTIVE_STATE_LIST = Array.from(ACTIVE_STATES);
const UPDATABLE_FIELDS = new Set([
  "state",
  "status",
  "bytes_done",
  "bytes_total",
  "attempts",
  "last_error",
  "error",
  "started_at",
  "finished_at"
]);

function toNumber(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function mapRow(row) {
  if (!row) return null;
  return {
    update_id: toNumber(row.update_id),
    job_id: row.job_id || null,
    request_id: row.request_id || null,
    course_id: toNumber(row.course_id),
    status: toNumber(row.status),
    state: row.state || STATES.QUEUED,
    bytes_done: toNumber(row.bytes_done),
    bytes_total: toNumber(row.bytes_total),
    attempts: toNumber(row.attempts),
    last_error: row.last_error || null,
    started_at: row.started_at || null,
    finished_at: row.finished_at || null,
    created_date: row.created_date || null,
    updated_at: row.updated_at || null
  };
}

function createJobStore(pool, options = {}) {
  const uuid = options.uuid || (() => crypto.randomUUID());
  const table = "course_update_log";

  function query(sql, params = []) {
    return new Promise((resolve, reject) => {
      pool.query(sql, params, (error, results) => {
        if (error) return reject(error);
        resolve(results);
      });
    });
  }

  async function getByUpdateId(updateId) {
    const rows = await query(
      `SELECT * FROM \`${table}\` WHERE update_id = ? LIMIT 1`,
      [updateId]
    );
    return mapRow(rows[0]);
  }

  async function getByRequestId(requestId) {
    const normalized = normalizeRequestId(requestId);
    if (!normalized) return null;
    const rows = await query(
      `SELECT * FROM \`${table}\` WHERE request_id = ? LIMIT 1`,
      [normalized]
    );
    return mapRow(rows[0]);
  }

  async function getByJobId(jobId) {
    if (!jobId) return null;
    const rows = await query(
      `SELECT * FROM \`${table}\` WHERE job_id = ? LIMIT 1`,
      [jobId]
    );
    return mapRow(rows[0]);
  }

  async function getActiveJob() {
    const placeholders = ACTIVE_STATE_LIST.map(() => "?").join(",");
    const rows = await query(
      `SELECT * FROM \`${table}\`
       WHERE state IN (${placeholders})
       ORDER BY created_date ASC, update_id ASC
       LIMIT 1`,
      ACTIVE_STATE_LIST
    );
    return mapRow(rows[0]);
  }

  async function enqueueJob(input) {
    const courseId = Number(input && input.course_id);
    if (!Number.isInteger(courseId) || courseId <= 0) {
      const error = new Error("A valid course_id is required");
      error.code = "INVALID_COURSE_ID";
      throw error;
    }

    const requestId = normalizeRequestId(input && input.request_id);
    if (requestId) {
      const existing = await getByRequestId(requestId);
      if (existing) return { created: false, blocked: false, job: existing };
    }

    const active = await getActiveJob();
    if (active) return { created: false, blocked: true, job: active };

    const jobId = uuid();
    try {
      const result = await query(
        `INSERT INTO \`${table}\`
          (job_id, request_id, course_id, status, state, created_date, updated_at)
         VALUES (?, ?, ?, 0, ?, NOW(), NOW())`,
        [jobId, requestId, courseId, STATES.QUEUED]
      );
      const job = await getByUpdateId(result.insertId);
      return { created: true, blocked: false, job };
    } catch (error) {
      if (error && error.code === "ER_DUP_ENTRY" && requestId) {
        const existing = await getByRequestId(requestId);
        if (existing) return { created: false, blocked: false, job: existing };
      }
      throw error;
    }
  }

  async function claimNextJob() {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const rows = await query(
        `SELECT * FROM \`${table}\`
         WHERE state = ?
         ORDER BY created_date ASC, update_id ASC
         LIMIT 1`,
        [STATES.QUEUED]
      );
      const candidate = mapRow(rows[0]);
      if (!candidate) return null;

      const result = await query(
        `UPDATE \`${table}\`
         SET state = ?, status = 0, attempts = attempts + 1,
             started_at = COALESCE(started_at, NOW()), updated_at = NOW()
         WHERE update_id = ? AND state = ?`,
        [STATES.SWITCHING_TO_INTERNET, candidate.update_id, STATES.QUEUED]
      );

      if (result.affectedRows === 1) {
        return getByUpdateId(candidate.update_id);
      }
    }
    return null;
  }

  async function updateJob(updateId, fields) {
    const safeFields = {};
    Object.keys(fields || {}).forEach((key) => {
      if (UPDATABLE_FIELDS.has(key)) safeFields[key] = fields[key];
    });
    if (Object.keys(safeFields).length === 0) return getByUpdateId(updateId);

    await query(
      `UPDATE \`${table}\` SET ?, updated_at = NOW() WHERE update_id = ?`,
      [safeFields, updateId]
    );
    return getByUpdateId(updateId);
  }

  async function transition(updateId, fromState, toState, extra = {}) {
    assertTransition(fromState, toState);
    const fields = Object.assign({}, extra, { state: toState });
    const result = await query(
      `UPDATE \`${table}\` SET ?, updated_at = NOW()
       WHERE update_id = ? AND state = ?`,
      [fields, updateId, fromState]
    );
    if (result.affectedRows !== 1) {
      const error = new Error(
        `Job ${updateId} is not in state ${fromState}; cannot move to ${toState}`
      );
      error.code = "JOB_STATE_CONFLICT";
      throw error;
    }
    return getByUpdateId(updateId);
  }

  async function markDone(updateId) {
    await query(
      `UPDATE \`${table}\`
       SET state = ?, status = 1, finished_at = NOW(), last_error = NULL, updated_at = NOW()
       WHERE update_id = ?`,
      [STATES.DONE, updateId]
    );
    return getByUpdateId(updateId);
  }

  async function markFailed(updateId, message) {
    await query(
      `UPDATE \`${table}\`
       SET state = ?, status = 2, finished_at = NOW(), last_error = ?, updated_at = NOW()
       WHERE update_id = ?`,
      [STATES.FAILED, String(message || "Unknown download error").slice(0, 1000), updateId]
    );
    return getByUpdateId(updateId);
  }

  async function requeueStaleJob(updateId, staleMs = 10 * 60 * 1000) {
    const cutoff = new Date(Date.now() - Math.max(0, Number(staleMs) || 0));
    const placeholders = ACTIVE_STATE_LIST.map(() => "?").join(",");
    const result = await query(
      `UPDATE \`${table}\`
       SET state = ?, status = 0, last_error = NULL, finished_at = NULL, updated_at = NOW()
       WHERE update_id = ? AND state IN (${placeholders}) AND updated_at < ?`,
      [STATES.QUEUED, updateId, ...ACTIVE_STATE_LIST, cutoff]
    );
    if (result.affectedRows !== 1) return null;
    return getByUpdateId(updateId);
  }

  async function markCancelled(updateId, message) {
    await query(
      `UPDATE \`${table}\`
       SET state = ?, status = 3, finished_at = NOW(), last_error = ?, updated_at = NOW()
       WHERE update_id = ?`,
      [STATES.CANCELLED, String(message || "Cancelled").slice(0, 1000), updateId]
    );
    return getByUpdateId(updateId);
  }

  async function countActive() {
    const placeholders = ACTIVE_STATE_LIST.map(() => "?").join(",");
    const rows = await query(
      `SELECT COUNT(*) AS total FROM \`${table}\` WHERE state IN (${placeholders})`,
      ACTIVE_STATE_LIST
    );
    return toNumber(rows[0] && rows[0].total);
  }

  return {
    enqueueJob,
    claimNextJob,
    getByUpdateId,
    getByRequestId,
    getByJobId,
    getActiveJob,
    updateJob,
    transition,
    markDone,
    markFailed,
    markCancelled,
    requeueStaleJob,
    countActive
  };
}

module.exports = {
  createJobStore,
  mapRow
};

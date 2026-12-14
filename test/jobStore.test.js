const test = require("node:test");
const assert = require("node:assert/strict");

const { createJobStore } = require("../services/jobStore");
const { STATES } = require("../services/jobState");

function createFakePool() {
  const rows = [];
  let nextId = 1;
  return {
    rows,
    query(sql, params, callback) {
      const text = String(sql);
      const values = Array.isArray(params) ? params : [];
      if (text.includes("INSERT INTO")) {
        const row = {
          update_id: nextId++,
          job_id: values[0],
          request_id: values[1],
          course_id: values[2],
          status: 0,
          state: values[3],
          bytes_done: 0,
          bytes_total: 0,
          attempts: 0,
          last_error: null,
          started_at: null,
          finished_at: null,
          created_date: new Date(),
          updated_at: new Date()
        };
        rows.push(row);
        return callback(null, { insertId: row.update_id, affectedRows: 1 });
      }
      if (text.startsWith("UPDATE")) {
        const row = rows.find((entry) => entry.update_id === values[values.length - 1] || entry.update_id === values[1]);
        if (text.includes("AND state = ?")) {
          const guard = values[values.length - 1];
          if (!row || row.state !== guard) return callback(null, { affectedRows: 0 });
        }
        if (text.includes("SET ?")) {
          Object.assign(row, values[0]);
        } else if (text.includes("SET state = ?")) {
          row.state = values[0];
          if (text.includes("attempts = attempts + 1")) row.attempts += 1;
          if (text.includes("status = 1")) row.status = 1;
          if (text.includes("status = 2")) row.status = 2;
          if (text.includes("status = 3")) row.status = 3;
          if (text.includes("last_error = ?")) {
            row.last_error = text.includes("status = 2") || text.includes("status = 3") ? values[1] : row.last_error;
          }
        }
        return callback(null, { affectedRows: 1 });
      }
      if (text.includes("WHERE request_id = ?")) {
        return callback(null, rows.filter((row) => row.request_id === values[0]).slice(0, 1));
      }
      if (text.includes("WHERE update_id = ?")) {
        return callback(null, rows.filter((row) => row.update_id === values[0]).slice(0, 1));
      }
      if (text.includes("WHERE state IN")) {
        return callback(
          null,
          rows.filter((row) => values.includes(row.state)).sort((a, b) => a.update_id - b.update_id).slice(0, 1)
        );
      }
      if (text.includes("WHERE state = ?")) {
        return callback(null, rows.filter((row) => row.state === values[0]).slice(0, 1));
      }
      return callback(null, []);
    }
  };
}

function createStore() {
  let counter = 0;
  return createJobStore(createFakePool(), {
    uuid: () => `job-${++counter}`
  });
}

test("enqueue is idempotent for the same request_id", async () => {
  const store = createStore();
  const first = await store.enqueueJob({ course_id: 10, request_id: "req-1" });
  const second = await store.enqueueJob({ course_id: 10, request_id: "req-1" });

  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.equal(second.job.job_id, first.job.job_id);
});

test("a different request is blocked while a job is active", async () => {
  const store = createStore();
  await store.enqueueJob({ course_id: 10, request_id: "req-1" });
  const blocked = await store.enqueueJob({ course_id: 11, request_id: "req-2" });

  assert.equal(blocked.created, false);
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.job.course_id, 10);
});

test("claimNextJob moves the oldest queued job to switching", async () => {
  const store = createStore();
  const first = await store.enqueueJob({ course_id: 10, request_id: "req-1" });
  await store.enqueueJob({ course_id: 11, request_id: "req-2" });

  const claimed = await store.claimNextJob();
  assert.equal(claimed.update_id, first.job.update_id);
  assert.equal(claimed.state, STATES.SWITCHING_TO_INTERNET);
  assert.equal(claimed.attempts, 1);
});

test("invalid course ids are rejected", async () => {
  const store = createStore();
  await assert.rejects(
    () => store.enqueueJob({ course_id: 0, request_id: "req-x" }),
    (error) => error.code === "INVALID_COURSE_ID"
  );
});

test("cancelling an active job frees the slot for a new request", async () => {
  const store = createStore();
  const first = await store.enqueueJob({ course_id: 10, request_id: "req-1" });
  const blocked = await store.enqueueJob({ course_id: 11, request_id: "req-2" });
  assert.equal(blocked.blocked, true);

  const cancelled = await store.markCancelled(first.job.update_id, "operator cancelled");
  assert.equal(cancelled.state, STATES.CANCELLED);
  assert.equal(await store.countActive(), 0);

  const next = await store.enqueueJob({ course_id: 11, request_id: "req-2" });
  assert.equal(next.created, true);
  assert.equal(next.job.course_id, 11);
});

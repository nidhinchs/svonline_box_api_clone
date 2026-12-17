const test = require("node:test");
const assert = require("node:assert/strict");

const { importManifestTransactional, validateManifest, _destFor } = require("../controllers/add_data_to_box");

function createFakePool() {
  const calls = [];
  let tx = { begun: false, committed: false, rolledBack: false, released: false };
  const conn = {
    beginTransaction(cb) { tx.begun = true; cb(null); },
    query(sql, params, cb) {
      calls.push({ sql, params });
      // simulate duplicate-key upsert success
      cb(null, { affectedRows: 1 });
    },
    commit(cb) { tx.committed = true; cb(null); },
    rollback(cb) { tx.rolledBack = true; cb(null); },
    release() { tx.released = true; }
  };
  return {
    calls,
    tx,
    getConnection(cb) { cb(null, conn); }
  };
}

function createFailPool(failOnSqlIncludes) {
  const calls = [];
  let tx = { begun: false, committed: false, rolledBack: false, released: false };
  const conn = {
    beginTransaction(cb) { tx.begun = true; cb(null); },
    query(sql, params, cb) {
      calls.push({ sql, params });
      if (String(sql).includes("INSERT") && calls.filter(c => String(c.sql).includes("INSERT")).length >= failOnSqlIncludes) {
        return cb(new Error("db fail"));
      }
      cb(null, { affectedRows: 1 });
    },
    commit(cb) { tx.committed = true; cb(null); },
    rollback(cb) { tx.rolledBack = true; cb(null); },
    release() { tx.released = true; }
  };
  return { calls, tx, getConnection(cb) { cb(null, conn); } };
}

test("validateManifest rejects bad input", () => {
  assert.throws(() => validateManifest(null), /Invalid manifest/);
  assert.throws(() => validateManifest({}), /missing course/);
  assert.throws(() => validateManifest({ course: { course_id: 1 }, subjects: {} }), /subjects/);
});

test("importManifestTransactional upserts in one transaction", async () => {
  const pool = createFakePool();
  await importManifestTransactional({
    course: { course_id: 1, name: "C" },
    subjects: [{ subject_id: 2, course_id: 1 }],
    videos: [{ video_id: 3, course_id: 1 }],
    notes: [],
    quizzes: [{ quiz_id: 4, course_id: 1 }]
  }, pool);

  assert.equal(pool.tx.begun, true);
  assert.equal(pool.tx.committed, true);
  assert.equal(pool.tx.rolledBack, false);
  assert.equal(pool.tx.released, true);

  const inserts = pool.calls.filter(c => String(c.sql).includes("INSERT INTO"));
  assert.equal(inserts.length, 4);
  // all use ON DUPLICATE KEY UPDATE
  for (const c of inserts) {
    assert.match(String(c.sql), /ON DUPLICATE KEY UPDATE/);
    assert.deepEqual(c.params[1], c.params[2]); // row used for insert and update
  }
  // course first
  assert.equal(inserts[0].params[0], "course");
});

test("importManifestTransactional rolls back on error (atomic)", async () => {
  const pool = createFailPool(2); // fail on 2nd insert (subject)
  await assert.rejects(() => importManifestTransactional({
    course: { course_id: 1 },
    subjects: [{ subject_id: 2 }],
    videos: [{ video_id: 3 }]
  }, pool), /db fail/);

  assert.equal(pool.tx.begun, true);
  assert.equal(pool.tx.committed, false);
  assert.equal(pool.tx.rolledBack, true);
  assert.equal(pool.tx.released, true);
  const inserts = pool.calls.filter(c => String(c.sql).includes("INSERT"));
  assert.equal(inserts.length, 2); // stopped after failure
});

test("destFor handles null/empty paths", () => {
  const p = _destFor({ url: "https://x.com/a/b.mp4?token=1" }, "./public/videos/");
  assert.equal(p, "public/videos/b.mp4");
  const p2 = _destFor({ url: null, key: "course/1/videos/x.mp4" }, "./public/videos/");
  assert.equal(p2, "public/videos/x.mp4");
  const p3 = _destFor(null, "./public/videos/");
  assert.match(p3, /^public\/videos\/file-\d+/);
});

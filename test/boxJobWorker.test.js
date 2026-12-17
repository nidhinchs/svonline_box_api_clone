const test = require("node:test");
const assert = require("node:assert/strict");

const { createBoxJobWorker } = require("../controllers/boxJobWorker");
const { STATES, assertTransition } = require("../services/jobState");

function createFakeDeps(overrides = {}) {
  const events = [];
  let queued = [
    {
      update_id: 1,
      job_id: "job-1",
      course_id: 10,
      state: STATES.SWITCHING_TO_INTERNET,
      attempts: 1
    }
  ];
  const jobs = new Map(queued.map((job) => [job.update_id, { ...job }]));

  const jobStore = {
    async claimNextJob() {
      const job = queued.shift();
      return job || null;
    },
    async transition(updateId, from, to) {
      assertTransition(from, to);
      const job = jobs.get(updateId);
      assert.equal(job.state, from);
      job.state = to;
      events.push(`state:${to}`);
      return job;
    },
    async markDone(updateId) {
      jobs.get(updateId).state = STATES.DONE;
      events.push("done");
      return jobs.get(updateId);
    },
    async markFailed(updateId, message) {
      jobs.get(updateId).state = STATES.FAILED;
      jobs.get(updateId).last_error = message;
      events.push("failed");
      return jobs.get(updateId);
    },
    async getByUpdateId(updateId) {
      return jobs.get(updateId);
    }
  };

  const modeController = {
    async toInternet() {
      events.push("internet");
    },
    async toHotspot() {
      events.push("hotspot");
    }
  };

  return {
    events,
    jobStore,
    modeController,
    networkReady: async () => { events.push("network_ready"); return { ok: true }; },
    jobRunner: async () => {
      events.push("runner");
    },
    logger: { log() {}, error() {} },
    jobTimeoutMs: 200,
    networkReadyTimeoutMs: 200,
    ...overrides
  };
}

test("worker switches, runs, marks done, and restores hotspot", async () => {
  const deps = createFakeDeps();
  const worker = createBoxJobWorker(deps);

  await worker.kick();

  assert.deepEqual(deps.events, [
    "state:waiting_for_network",
    "internet",
    "network_ready",
    "state:downloading",
    "runner",
    "done",
    "hotspot"
  ]);
});

test("worker marks failed and restores hotspot when the runner throws", async () => {
  const deps = createFakeDeps({
    jobRunner: async () => {
      deps.events.push("runner");
      throw new Error("network down");
    }
  });
  const worker = createBoxJobWorker(deps);

  await worker.kick();

  assert.deepEqual(deps.events, [
    "state:waiting_for_network",
    "internet",
    "network_ready",
    "state:downloading",
    "runner",
    "failed",
    "hotspot"
  ]);
});

test("worker times out a hung runner and marks failed", async () => {
  const deps = createFakeDeps({
    jobRunner: () => new Promise(() => {})
  });
  const worker = createBoxJobWorker(deps);

  await worker.kick();

  assert.equal(deps.events.includes("failed"), true);
  assert.equal(deps.events.includes("hotspot"), true);
});

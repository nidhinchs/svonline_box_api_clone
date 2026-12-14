const test = require("node:test");
const assert = require("node:assert/strict");

const { shouldSkipUpload, uploadLocalDataToServer } = require("../controllers/boxDataUpload");

const quietLogger = { log() {}, error() {} };

test("upload skipped during an active job", async () => {
  const deps = {
    jobStore: {
      async getActiveJob() {
        return { state: "downloading" };
      }
    },
    modeController: {
      async status() {
        return { mode: "internet" };
      }
    },
    logger: quietLogger
  };

  const guard = await shouldSkipUpload(deps);
  assert.equal(guard.skip, true);
  assert.equal(guard.reason, "active_job");
});

test("upload skipped while not in internet mode", async () => {
  const deps = {
    jobStore: {
      async getActiveJob() {
        return null;
      }
    },
    modeController: {
      async status() {
        return { mode: "hotspot" };
      }
    },
    logger: quietLogger
  };

  const guard = await shouldSkipUpload(deps);
  assert.equal(guard.skip, true);
  assert.equal(guard.reason, "mode_not_internet");
});

test("upload proceeds after restoration (internet, no active job)", async () => {
  const deps = {
    jobStore: {
      async getActiveJob() {
        return null;
      }
    },
    modeController: {
      async status() {
        return { mode: "internet" };
      }
    },
    logger: quietLogger
  };

  const guard = await shouldSkipUpload(deps);
  assert.equal(guard.skip, false);
});

test("uploadLocalDataToServer returns skipped without touching storage during a job", async () => {
  const deps = {
    jobStore: {
      async getActiveJob() {
        return { state: "queued" };
      }
    },
    modeController: {
      async status() {
        return { mode: "internet" };
      }
    },
    logger: quietLogger
  };

  const result = await new Promise((resolve) => {
    uploadLocalDataToServer("device-1", resolve, deps);
  });

  assert.equal(result.code, "200");
  assert.equal(result.skipped, true);
  assert.equal(result.reason, "active_job");
});

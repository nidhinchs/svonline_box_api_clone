const { STATES } = require("../services/jobState");
const { createJobStore } = require("../services/jobStore");
const { createModeController } = require("../services/modeController");
const { waitForNetworkReady } = require("../services/networkReady");

let defaultDependencies = null;

function getDefaultDependencies() {
  if (defaultDependencies) return defaultDependencies;
  const pool = require("../config/db");
  defaultDependencies = {
    jobStore: createJobStore(pool),
    modeController: createModeController(),
    networkReady: waitForNetworkReady,
    jobRunner: (job) => {
      const copy = require("./add_data_to_box");
      return new Promise((resolve, reject) => {
        copy.runCourseCopy(job, (result) => {
          if (result && (result.code === "200" || result.code === 200)) return resolve(result);
          const error = new Error((result && (result.error || result.status)) || "Course copy failed");
          error.result = result;
          reject(error);
        });
      });
    },
    logger: console,
    jobTimeoutMs: Number(process.env.BOX_JOB_TIMEOUT_MS || 6 * 60 * 60 * 1000),
    networkReadyTimeoutMs: Number(process.env.BOX_NETWORK_READY_TIMEOUT_MS || 60000)
  };
  return defaultDependencies;
}

function withTimeout(promise, timeoutMs, label) {
  if (!timeoutMs || timeoutMs <= 0) return promise;
  let timer;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`${label} timed out after ${timeoutMs}ms`);
      error.code = "JOB_TIMEOUT";
      reject(error);
    }, timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function createBoxJobWorker(dependencies = {}) {
  const deps = Object.assign({}, getDefaultDependencies(), dependencies);
  const { jobStore, modeController, jobRunner, logger, jobTimeoutMs } = deps;
  let running = null;

  async function runJob(job) {
    let modeWasChanged = false;
    logger.log(`[box-job] start ${job.job_id} course=${job.course_id} attempt=${job.attempts}`);

    try {
      await jobStore.transition(
        job.update_id,
        STATES.SWITCHING_TO_INTERNET,
        STATES.WAITING_FOR_NETWORK
      );

      if (modeController && typeof modeController.toInternet === "function") {
        await modeController.toInternet();
        modeWasChanged = true;
      }

      if (typeof deps.networkReady === "function") {
        await deps.networkReady({
          timeoutMs: deps.networkReadyTimeoutMs,
          config: deps.config
        });
      }

      await jobStore.transition(
        job.update_id,
        STATES.WAITING_FOR_NETWORK,
        STATES.DOWNLOADING
      );

      await withTimeout(
        Promise.resolve().then(() => jobRunner(job)),
        jobTimeoutMs,
        `Job ${job.job_id}`
      );

      await jobStore.markDone(job.update_id);
      logger.log(`[box-job] done ${job.job_id}`);
      return jobStore.getByUpdateId(job.update_id);
    } catch (error) {
      logger.error(`[box-job] failed ${job.job_id}: ${error.code || ""} ${error.message}`);
      try {
        await jobStore.markFailed(job.update_id, error.message);
      } catch (markError) {
        logger.error(`[box-job] could not mark ${job.job_id} failed: ${markError.message}`);
      }
      return jobStore.getByUpdateId(job.update_id).catch(() => null);
    } finally {
      if (modeWasChanged && modeController && typeof modeController.toHotspot === "function") {
        try {
          await modeController.toHotspot();
        } catch (error) {
          logger.error(`[box-job] hotspot restore failed for ${job.job_id}: ${error.message}`);
        }
      }
    }
  }

  async function runNext() {
    const claimed = await jobStore.claimNextJob();
    if (!claimed) return null;
    return runJob(claimed);
  }

  async function recoverStale(staleMs = 10 * 60 * 1000) {
    const active = await jobStore.getActiveJob();
    if (!active || active.state === STATES.QUEUED) return null;
    if (typeof jobStore.requeueStaleJob !== "function") return null;
    const requeued = await jobStore.requeueStaleJob(active.update_id, staleMs);
    if (requeued) {
      logger.log(`[box-job] requeued stale job ${requeued.job_id} (${active.state})`);
    }
    return requeued;
  }

  async function kick() {
    if (running) return running;
    running = (async () => {
      const processed = [];
      let job = await runNext();
      while (job) {
        processed.push(job);
        job = await runNext();
      }
      return processed;
    })();

    try {
      return await running;
    } finally {
      running = null;
    }
  }

  return { kick, runNext, runJob, recoverStale };
}

let defaultWorker = null;

function getWorker() {
  if (!defaultWorker) defaultWorker = createBoxJobWorker();
  return defaultWorker;
}

function kick() {
  return getWorker().kick();
}

module.exports = {
  createBoxJobWorker,
  getWorker,
  kick
};

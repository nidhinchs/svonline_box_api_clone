function scheduleAfterResponse(res, task, options = {}) {
  const fallbackMs = Number(options.fallbackMs || 1000);
  let ran = false;

  function run() {
    if (ran) return;
    ran = true;
    setImmediate(task);
  }

  if (!res || typeof res.once !== "function") {
    run();
    return { cancel() {} };
  }

  res.once("finish", run);
  res.once("close", run);

  const timer = setTimeout(run, fallbackMs);
  if (typeof timer.unref === "function") timer.unref();

  return {
    cancel() {
      ran = true;
      clearTimeout(timer);
    }
  };
}

module.exports = { scheduleAfterResponse };

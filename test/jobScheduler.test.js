const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");

const { scheduleAfterResponse } = require("../services/jobScheduler");

function waitForImmediate() {
  return new Promise((resolve) => setImmediate(resolve));
}

test("the switch is scheduled only after the response finishes", async () => {
  const res = new EventEmitter();
  const order = [];

  scheduleAfterResponse(res, () => order.push("switch"));
  order.push("after-schedule");
  assert.deepEqual(order, ["after-schedule"]);

  res.emit("finish");
  await waitForImmediate();
  assert.deepEqual(order, ["after-schedule", "switch"]);
});

test("the switch runs at most once when both finish and close fire", async () => {
  const res = new EventEmitter();
  let calls = 0;

  scheduleAfterResponse(res, () => {
    calls += 1;
  });

  res.emit("finish");
  res.emit("close");
  await waitForImmediate();
  assert.equal(calls, 1);
});

test("a missing response object schedules immediately", async () => {
  let calls = 0;
  scheduleAfterResponse(null, () => {
    calls += 1;
  });
  await waitForImmediate();
  assert.equal(calls, 1);
});

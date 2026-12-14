const test = require("node:test");
const assert = require("node:assert/strict");

const {
  STATES,
  isActive,
  isTerminal,
  canTransition,
  assertTransition,
  normalizeRequestId,
  normalizeState
} = require("../services/jobState");

test("active and terminal states are classified correctly", () => {
  assert.equal(isActive(STATES.QUEUED), true);
  assert.equal(isActive(STATES.DOWNLOADING), true);
  assert.equal(isActive(STATES.DONE), false);
  assert.equal(isTerminal(STATES.DONE), true);
  assert.equal(isTerminal(STATES.FAILED), true);
  assert.equal(isTerminal(STATES.QUEUED), false);
});

test("happy-path transitions are allowed", () => {
  assert.equal(canTransition(STATES.QUEUED, STATES.SWITCHING_TO_INTERNET), true);
  assert.equal(canTransition(STATES.SWITCHING_TO_INTERNET, STATES.WAITING_FOR_NETWORK), true);
  assert.equal(canTransition(STATES.WAITING_FOR_NETWORK, STATES.DOWNLOADING), true);
  assert.equal(canTransition(STATES.DOWNLOADING, STATES.IMPORTING), true);
  assert.equal(canTransition(STATES.IMPORTING, STATES.RESTORING_HOTSPOT), true);
  assert.equal(canTransition(STATES.RESTORING_HOTSPOT, STATES.DONE), true);
});

test("failure and retry transitions are allowed", () => {
  assert.equal(canTransition(STATES.QUEUED, STATES.FAILED), true);
  assert.equal(canTransition(STATES.DOWNLOADING, STATES.FAILED), true);
  assert.equal(canTransition(STATES.FAILED, STATES.QUEUED), true);
  assert.equal(canTransition(STATES.CANCELLED, STATES.QUEUED), true);
});

test("invalid transitions throw with a stable code", () => {
  assert.equal(canTransition(STATES.DONE, STATES.DOWNLOADING), false);
  assert.equal(canTransition(STATES.DONE, STATES.FAILED), false);
  assert.throws(
    () => assertTransition(STATES.DONE, STATES.DOWNLOADING),
    (error) => error.code === "INVALID_JOB_TRANSITION"
  );
});

test("request ids are trimmed, bounded, and null-safe", () => {
  assert.equal(normalizeRequestId(undefined), null);
  assert.equal(normalizeRequestId("   "), null);
  assert.equal(normalizeRequestId("  abc  "), "abc");
  assert.equal(normalizeRequestId("x".repeat(80)).length, 64);
});

test("unknown states are rejected", () => {
  assert.equal(normalizeState("downloading"), STATES.DOWNLOADING);
  assert.equal(normalizeState("bogus"), null);
});

const STATES = Object.freeze({
  QUEUED: "queued",
  SWITCHING_TO_INTERNET: "switching_to_internet",
  WAITING_FOR_NETWORK: "waiting_for_network",
  DOWNLOADING: "downloading",
  IMPORTING: "importing",
  RESTORING_HOTSPOT: "restoring_hotspot",
  DONE: "done",
  FAILED: "failed",
  CANCELLED: "cancelled"
});

const ACTIVE_STATES = new Set([
  STATES.QUEUED,
  STATES.SWITCHING_TO_INTERNET,
  STATES.WAITING_FOR_NETWORK,
  STATES.DOWNLOADING,
  STATES.IMPORTING,
  STATES.RESTORING_HOTSPOT
]);

const TERMINAL_STATES = new Set([
  STATES.DONE,
  STATES.FAILED,
  STATES.CANCELLED
]);

const TRANSITIONS = {
  [STATES.QUEUED]: new Set([
    STATES.SWITCHING_TO_INTERNET,
    STATES.WAITING_FOR_NETWORK,
    STATES.DOWNLOADING,
    STATES.FAILED,
    STATES.CANCELLED
  ]),
  [STATES.SWITCHING_TO_INTERNET]: new Set([
    STATES.WAITING_FOR_NETWORK,
    STATES.DOWNLOADING,
    STATES.FAILED,
    STATES.CANCELLED
  ]),
  [STATES.WAITING_FOR_NETWORK]: new Set([
    STATES.DOWNLOADING,
    STATES.FAILED,
    STATES.CANCELLED
  ]),
  [STATES.DOWNLOADING]: new Set([
    STATES.IMPORTING,
    STATES.RESTORING_HOTSPOT,
    STATES.FAILED,
    STATES.CANCELLED
  ]),
  [STATES.IMPORTING]: new Set([
    STATES.RESTORING_HOTSPOT,
    STATES.FAILED,
    STATES.CANCELLED
  ]),
  [STATES.RESTORING_HOTSPOT]: new Set([
    STATES.DONE,
    STATES.FAILED
  ]),
  [STATES.DONE]: new Set([]),
  [STATES.FAILED]: new Set([STATES.QUEUED]),
  [STATES.CANCELLED]: new Set([STATES.QUEUED])
};

function isActive(state) {
  return ACTIVE_STATES.has(state);
}

function isTerminal(state) {
  return TERMINAL_STATES.has(state);
}

function canTransition(from, to) {
  const allowed = TRANSITIONS[from];
  return Boolean(allowed && allowed.has(to));
}

function assertTransition(from, to) {
  if (!canTransition(from, to)) {
    const error = new Error(`Invalid job state transition: ${from} -> ${to}`);
    error.code = "INVALID_JOB_TRANSITION";
    throw error;
  }
}

function normalizeRequestId(value) {
  if (value === undefined || value === null) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  return trimmed.slice(0, 64);
}

function normalizeState(value) {
  if (Object.values(STATES).includes(value)) return value;
  return null;
}

module.exports = {
  STATES,
  ACTIVE_STATES,
  TERMINAL_STATES,
  isActive,
  isTerminal,
  canTransition,
  assertTransition,
  normalizeRequestId,
  normalizeState
};

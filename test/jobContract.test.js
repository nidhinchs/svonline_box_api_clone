const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const boxStates = require("../services/jobState").STATES;
const adminStates = require("../../sv_online_admin_api/constants/jobStates").STATES;

test("box and admin API export the same job state names", () => {
  assert.deepEqual(Object.values(boxStates).sort(), Object.values(adminStates).sort());
});

test("the franchise app declares every shared job state", () => {
  const dart = fs.readFileSync(
    path.resolve(__dirname, "../../sv_online_franchise/lib/utils/job_states.dart"),
    "utf8"
  );
  for (const state of Object.values(boxStates)) {
    assert.equal(dart.includes(`'${state}'`), true, `missing Dart state ${state}`);
  }
});

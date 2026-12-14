const test = require("node:test");
const assert = require("node:assert/strict");
const childProcess = require("child_process");

const calls = [];
childProcess.exec = function (command, callback) {
  calls.push(command);
  callback(null, "", "");
};

const commands = require("../controllers/commands");

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
}

test("POST /api/reboot handler runs sudo reboot", () => {
  calls.length = 0;
  const res = mockRes();

  commands.reboot({}, res);

  assert.equal(calls.length, 1);
  assert.equal(calls[0], "sudo reboot");
  assert.equal(res.body.code, "200");
});

test("POST /api/shut_down handler powers off", () => {
  calls.length = 0;
  const res = mockRes();

  commands.shut_down({}, res);

  assert.equal(calls.length, 1);
  assert.equal(calls[0], "sudo shutdown -h now");
  assert.equal(res.body.code, "200");
});

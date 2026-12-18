const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const { createModeController, parseMode } = require("../services/modeController");

function makeHelper(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "svonline-mode-"));
  const file = path.join(dir, "helper.sh");
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`);
  fs.chmodSync(file, 0o755);
  return file;
}

test("parseMode maps helper output", () => {
  assert.equal(parseMode("hotspot"), "hotspot");
  assert.equal(parseMode("Device is in INTERNET mode"), "internet");
  assert.equal(parseMode(""), "unknown");
});

test("disabled controller skips mode switches", async () => {
  const controller = createModeController({ disabled: true });

  assert.deepEqual(await controller.toInternet(), { skipped: true });
  assert.deepEqual(await controller.toHotspot(), { skipped: true });
  assert.deepEqual(await controller.status(), { mode: "internet", source: "disabled" });
});

test("mock helper success: status and switches resolve", async () => {
  const helper = makeHelper('echo internet');
  const controller = createModeController({ command: helper });

  const status = await controller.status();
  assert.equal(status.mode, "internet");
  assert.equal(status.source, "helper");

  await controller.toInternet();
  await controller.toHotspot();
});

test("mock helper failure rejects", async () => {
  const helper = makeHelper('echo boom >&2\nexit 3');
  const controller = createModeController({ command: helper });

  await assert.rejects(controller.toInternet());
  await assert.rejects(controller.status());
});

test("mock helper timeout rejects", async () => {
  const helper = makeHelper('sleep 2');
  const controller = createModeController({ command: helper, timeoutMs: 150 });

  await assert.rejects(controller.toInternet());
});

test("missing helper returns a clear MODE_CONTROLLER_MISSING error", async () => {
  const controller = createModeController({ command: "/nonexistent/svonline-mode" });

  await assert.rejects(controller.toInternet(), (error) => {
    assert.equal(error.code, "MODE_CONTROLLER_MISSING");
    return true;
  });
});

test("SIGTERM restores hotspot before exit", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "svonline-signal-"));
  const marker = path.join(dir, "restored.txt");
  const modulePath = path.join(__dirname, "..", "services", "modeController.js");
  const script = [
    `const fs = require("fs");`,
    `const { installHotspotRestoreOnSignal } = require(${JSON.stringify(modulePath)});`,
    `const fake = { toHotspot: async () => { fs.writeFileSync(${JSON.stringify(marker)}, "hotspot"); } };`,
    `installHotspotRestoreOnSignal(fake, console);`,
    `setInterval(() => {}, 1000);`
  ].join("\n");

  const child = spawn(process.execPath, ["-e", script], { stdio: "ignore" });
  await new Promise((resolve) => setTimeout(resolve, 400));
  child.kill("SIGTERM");

  const code = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("child did not exit")), 5000);
    child.on("close", (exitCode) => {
      clearTimeout(timer);
      resolve(exitCode);
    });
  });

  assert.equal(code, 0);
  assert.equal(fs.readFileSync(marker, "utf8"), "hotspot");
});

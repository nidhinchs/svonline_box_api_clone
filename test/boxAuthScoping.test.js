const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("box download manifest/file requests use scoped device token header (no hardcoded admin key)", () => {
  // source-level contract: download path must use x-device-token from config, not admin key
  const src = fs.readFileSync(path.join(__dirname, "../controllers/add_data_to_box.js"), "utf8");
  assert.match(src, /x-device-token/);
  assert.match(src, /config\.box_device_token/);
  assert.doesNotMatch(src, /x-admin-key|ADMIN_API_KEY/);
  assert.doesNotMatch(src, /require\(["']\.\/admin_common["']\)|require\(["']\.\.\/config\/admin_db["']\)/);
});

test("download path modules do not require central admin DB", () => {
  const files = [
    "../controllers/add_data_to_box.js",
    "../controllers/boxJobWorker.js",
    "../services/networkReady.js",
    "../services/jobStore.js"
  ];
  for (const rel of files) {
    const src = fs.readFileSync(path.join(__dirname, rel), "utf8");
    assert.doesNotMatch(src, /admin_common|admin_db/, `${rel} must not reference central DB`);
  }
});

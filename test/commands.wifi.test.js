const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { _internal } = require("../controllers/commands");

function tmpConfig(initial) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "svwifi-"));
  const p = path.join(dir, "wpa_supplicant.conf");
  if (initial != null) fs.writeFileSync(p, initial, { mode: 0o644 });
  return { dir, p };
}

const BASE = `ctrl_interface=DIR=/var/run/wpa_supplicant GROUP=netdev
update_config=1
country=IN

network={
    ssid="OldNet"
    psk="oldpassword"
}
`;

test("preserves existing network blocks and replaces same SSID", async () => {
  const { p } = tmpConfig(BASE);
  const res = await _internal.addWifiCredImpl({ ssid: "NewNet", password: "newpassword" }, {
    configPath: p,
    skipReload: true,
    skipVerify: true
  });
  const out = fs.readFileSync(p, "utf8");
  assert.match(out, /ssid="OldNet"/);
  assert.match(out, /ssid="NewNet"/);
  assert.equal((out.match(/network=\{/g) || []).length, 2);
  assert.equal(res.ok, true);

  await _internal.addWifiCredImpl({ ssid: "OldNet", password: "changedpass" }, {
    configPath: p,
    skipReload: true,
    skipVerify: true
  });
  const out2 = fs.readFileSync(p, "utf8");
  assert.equal((out2.match(/ssid="OldNet"/g) || []).length, 1);
  assert.match(out2, /psk="changedpass"/);
  assert.equal((out2.match(/network=\{/g) || []).length, 2);
});

test("writes config with 0600 permissions", async () => {
  const { p } = tmpConfig(BASE);
  await _internal.addWifiCredImpl({ ssid: "SecureNet", password: "newpassword" }, {
    configPath: p,
    skipReload: true,
    skipVerify: true
  });
  const mode = fs.statSync(p).mode & 0o777;
  assert.equal(mode, 0o600);
});

test("reload is called and failure returns error", async () => {
  const { p } = tmpConfig(BASE);
  let reloadCalled = 0;
  await assert.rejects(() => _internal.addWifiCredImpl({ ssid: "Net", password: "newpassword" }, {
    configPath: p,
    reload: async () => { reloadCalled++; throw Object.assign(new Error("reconfigure failed"), { code: "WIFI_RELOAD_FAILED" }); },
    verify: async () => ({ ok: true })
  }), (err) => err.code === "WIFI_RELOAD_FAILED");
  assert.equal(reloadCalled, 1);
});

test("verification failure returns real error", async () => {
  const { p } = tmpConfig(BASE);
  await assert.rejects(() => _internal.addWifiCredImpl({ ssid: "Net", password: "newpassword" }, {
    configPath: p,
    reload: async () => ({ method: "wpa_cli" }),
    verify: async () => { throw Object.assign(new Error("no route"), { code: "WIFI_CONNECT_FAILED" }); }
  }), (err) => err.code === "WIFI_CONNECT_FAILED");
});

test("supports open and hidden networks", async () => {
  const { p } = tmpConfig(BASE);
  await _internal.addWifiCredImpl({ ssid: "OpenNet", open: true, hidden: true }, {
    configPath: p,
    skipReload: true,
    skipVerify: true
  });
  const out = fs.readFileSync(p, "utf8");
  assert.match(out, /ssid="OpenNet"/);
  assert.match(out, /key_mgmt=NONE/);
  assert.match(out, /scan_ssid=1/);
});

test("WPA3 is rejected when unsupported and accepted when supported", async () => {
  const { p } = tmpConfig(BASE);
  await assert.rejects(() => _internal.addWifiCredImpl({ ssid: "SaeNet", password: "newpassword", auth: "wpa3" }, {
    configPath: p,
    wpa3Supported: false,
    skipReload: true,
    skipVerify: true
  }), (err) => err.code === "UNSUPPORTED");

  await _internal.addWifiCredImpl({ ssid: "SaeNet", password: "newpassword", auth: "wpa3" }, {
    configPath: p,
    wpa3Supported: true,
    skipReload: true,
    skipVerify: true
  });
  const out = fs.readFileSync(p, "utf8");
  assert.match(out, /key_mgmt=SAE/);
  assert.match(out, /ieee80211w=2/);
});

test("invalid credentials are rejected clearly", async () => {
  const { p } = tmpConfig(BASE);
  await assert.rejects(() => _internal.addWifiCredImpl({ ssid: "Bad", password: "short" }, {
    configPath: p, skipReload: true, skipVerify: true
  }), (err) => err.statusCode === 400);
});

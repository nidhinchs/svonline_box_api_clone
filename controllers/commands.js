const fs = require("fs");
const fsp = fs.promises;
const path = require("path");
const { execFile } = require("child_process");

const wpaConfigPath = process.env.WPA_SUPPLICANT_PATH || "/etc/wpa_supplicant/wpa_supplicant.conf";

function isValidSsid(ssid) { return typeof ssid === "string" && ssid.length >= 1 && ssid.length <= 32 && !/[\r\n"]/g.test(ssid); }
function isValidWifiPassword(pw) { return typeof pw === "string" && pw.length >= 8 && pw.length <= 63 && !/[\r\n"]/g.test(pw); }
function isValidPskHex(psk) { return typeof psk === "string" && /^[a-fA-F0-9]{64}$/.test(psk); }

function exec(cmd, args, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs }, (error, stdout, stderr) => {
      if (error) {
        error.stdout = String(stdout || "");
        error.stderr = String(stderr || "");
        return reject(error);
      }
      resolve({ stdout: String(stdout || ""), stderr: String(stderr || "") });
    });
  });
}

function escapeWpaString(value) {
  // wpa_supplicant.conf uses double-quoted strings; disallow control chars/quotes
  return String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function parseNetworks(configText) {
  const text = String(configText || "");
  const headerMatch = text.match(/^[\s\S]*?(?=network\s*=\s*\{|$)/);
  const header = (headerMatch ? headerMatch[0] : text).trim();
  const blocks = [];
  const re = /network\s*=\s*\{([\s\S]*?)\}/g;
  let m;
  while ((m = re.exec(text))) {
    blocks.push(m[0]);
  }
  return { header, blocks };
}

function ssidFromBlock(block) {
  const m = block.match(/^\s*ssid\s*=\s*"((?:[^"\\]|\\.)*)"/m);
  return m ? m[1] : null;
}

function detectAuthMode(body) {
  const auth = String((body && (body.auth || body.security)) || "").toLowerCase();
  if (auth) return auth;
  if (body && (body.open === true || body.password === "" || body.password == null)) return "open";
  if (typeof body?.password === "string" && /^[a-fA-F0-9]{64}$/.test(body.password)) return "psk-hex";
  return "wpa2";
}

function buildNetworkBlock(input) {
  const ssid = input.ssid;
  const hidden = input.hidden === true || input.hidden === "true";
  const mode = detectAuthMode(input);
  const lines = ["network={", `    ssid="${escapeWpaString(ssid)}"`];
  if (hidden) lines.push("    scan_ssid=1");

  if (mode === "open") {
    lines.push("    key_mgmt=NONE");
  } else if (mode === "wpa3" || mode === "sae") {
    if (!isValidWifiPassword(input.password) && !isValidPskHex(input.password)) {
      throw makeBadRequest("WPA3/SAE requires a valid password/PSK");
    }
    // WPA3-SAE support is hardware/driver dependent; reject if not supported (checked later) but build block.
    lines.push("    key_mgmt=SAE");
    if (isValidPskHex(input.password)) lines.push(`    psk=${input.password}`);
    else lines.push(`    sae_password="${escapeWpaString(input.password)}"`);
    lines.push("    ieee80211w=2");
  } else if (mode === "psk-hex") {
    if (!isValidPskHex(input.password)) throw makeBadRequest("Invalid PSK hex");
    lines.push(`    psk=${input.password}`);
  } else {
    // wpa2/wpa/wpa2psk default
    if (!isValidWifiPassword(input.password)) throw makeBadRequest("Invalid WiFi credentials");
    lines.push(`    psk="${escapeWpaString(input.password)}"`);
  }

  lines.push("}");
  return lines.join("\n");
}

function makeBadRequest(message) {
  const e = new Error(message);
  e.statusCode = 400;
  e.code = "BAD_REQUEST";
  return e;
}

function makeUnsupported(message) {
  const e = new Error(message);
  e.statusCode = 400;
  e.code = "UNSUPPORTED";
  return e;
}

async function detectWpa3Support() {
  // Best-effort: check wpa_supplicant/capabilities; if unsure, allow attempt? No - reject clearly when requested.
  try {
    const { stdout } = await exec("sh", ["-c", "wpa_supplicant -v 2>/dev/null || true"], 5000);
    // Version alone doesn't prove SAE; try to find SAE in help/capabilities.
    const { stdout: help } = await exec("sh", ["-c", "wpa_supplicant -h 2>/dev/null | grep -i sae || true"], 5000);
    if (/sae/i.test(help) || /sae/i.test(stdout)) return true;
  } catch (_e) {}
  try {
    const { stdout } = await exec("sh", ["-c", "iw phy 2>/dev/null | grep -i sae || true"], 5000);
    if (/sae/i.test(stdout)) return true;
  } catch (_e) {}
  return false;
}

async function getDefaultWifiIface() {
  const env = process.env.WIFI_IFACE;
  if (env) return env;
  try {
    const { stdout } = await exec("sh", ["-c", "iw dev 2>/dev/null | awk '$1==\"Interface\"{print $2; exit}'"], 5000);
    const v = String(stdout).trim();
    if (v) return v;
  } catch (_e) {}
  return "wlan0";
}

async function reloadWifiConfig() {
  // Try wpa_cli first, then nmcli.
  const iface = await getDefaultWifiIface();
  try {
    const { stdout } = await exec("wpa_cli", ["-i", iface, "reconfigure"], 15000);
    if (/ok/i.test(String(stdout))) return { method: "wpa_cli", iface, output: String(stdout).trim() };
    // some systems return FAIL
    throw new Error(`wpa_cli reconfigure failed: ${String(stdout).trim()}`);
  } catch (err) {
    // fallback to nmcli if present
    try {
      const { stdout } = await exec("nmcli", ["general", "status"], 8000);
      if (String(stdout).toLowerCase().includes("connected") || String(stdout).toLowerCase().includes("disconnected")) {
        // ask nmcli to rescan/reapply; for saved connections we can reload
        await exec("nmcli", ["radio", "wifi", "on"], 8000).catch(() => {});
        await exec("nmcli", ["connection", "reload"], 8000).catch(() => {});
        return { method: "nmcli", output: String(stdout).trim() };
      }
    } catch (_e) {}
    const e = new Error(`Failed to reload Wi-Fi config: ${err.stderr || err.message}`);
    e.code = "WIFI_RELOAD_FAILED";
    throw e;
  }
}

async function verifyConnectivity({ timeoutMs = 15000 } = {}) {
  // Verify association/connectivity by checking route/ip after reload.
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const { stdout } = await exec("sh", ["-c", "ip route show default 2>/dev/null | head -n1"], 5000);
      if (String(stdout).trim()) return { ok: true, defaultRoute: String(stdout).trim() };
    } catch (_e) {}
    await new Promise((r) => setTimeout(r, 2000));
  }
  const e = new Error("Wi-Fi config reloaded but connectivity was not verified (no default route)");
  e.code = "WIFI_CONNECT_FAILED";
  return Promise.reject(e);
}

async function writeWpaConfigPreservingNetworks(input, options = {}) {
  const configPath = options.configPath || wpaConfigPath;
  const ssid = input.ssid;
  const mode = detectAuthMode(input);

  if (!isValidSsid(ssid)) throw makeBadRequest("Invalid WiFi credentials");
  if (mode === "open") {
    // allowed, no password
  } else if (mode === "wpa3" || mode === "sae") {
    const supported = options.wpa3Supported != null ? options.wpa3Supported : await detectWpa3Support();
    if (!supported) throw makeUnsupported("WPA3/SAE is not supported on this device/OS");
    if (!isValidWifiPassword(input.password) && !isValidPskHex(input.password)) throw makeBadRequest("Invalid WiFi credentials");
  } else if (mode === "psk-hex") {
    if (!isValidPskHex(input.password)) throw makeBadRequest("Invalid WiFi credentials");
  } else {
    if (!isValidWifiPassword(input.password)) throw makeBadRequest("Invalid WiFi credentials");
  }

  const newBlock = buildNetworkBlock(input);

  let existing = "";
  try {
    existing = await fsp.readFile(configPath, "utf8");
  } catch (err) {
    if (err && err.code === "ENOENT") {
      existing = "ctrl_interface=DIR=/var/run/wpa_supplicant GROUP=netdev\nupdate_config=1\ncountry=IN\n";
    } else {
      throw err;
    }
  }

  const { header, blocks } = parseNetworks(existing);
  const kept = [];
  for (const block of blocks) {
    const bSsid = ssidFromBlock(block);
    if (bSsid === ssid) continue; // replace same SSID
    kept.push(block);
  }
  kept.push(newBlock);

  const finalHeader = header && header.trim() ? header.trim() : "ctrl_interface=DIR=/var/run/wpa_supplicant GROUP=netdev\nupdate_config=1\ncountry=IN";
  const content = finalHeader + "\n\n" + kept.join("\n\n") + "\n";

  const dir = path.dirname(configPath);
  const tmp = path.join(dir, `.wpa_supplicant.conf.tmp.${process.pid}.${Date.now()}`);
  await fsp.writeFile(tmp, content, { encoding: "utf8", mode: 0o600 });
  await fsp.chmod(tmp, 0o600);
  await fsp.rename(tmp, configPath);
  await fsp.chmod(configPath, 0o600).catch(() => {});
  return { configPath, replaced: blocks.length !== kept.length - 1, networks: kept.length };
}

async function addWifiCredImpl(body, options = {}) {
  const input = body || {};
  const mode = detectAuthMode(input);
  const ssid = input.ssid;

  // Validate early for clear errors
  if (!isValidSsid(ssid)) throw makeBadRequest("Invalid WiFi credentials");
  if (mode === "open") {
    // no password required
  } else if (mode === "psk-hex") {
    if (!isValidPskHex(input.password)) throw makeBadRequest("Invalid WiFi credentials");
  } else if (mode === "wpa3" || mode === "sae") {
    if (!isValidWifiPassword(input.password) && !isValidPskHex(input.password)) throw makeBadRequest("Invalid WiFi credentials");
  } else {
    if (!isValidWifiPassword(input.password)) throw makeBadRequest("Invalid WiFi credentials");
  }
  if (mode === "open" && input.password) {
    // allow explicit open with empty password; ignore non-empty? reject for clarity
    if (String(input.password).length > 0) throw makeBadRequest("Open network must not include a password");
  }

  const writeResult = await writeWpaConfigPreservingNetworks(input, options);
  const reload = options.skipReload ? null : await (options.reload || reloadWifiConfig)();
  let verify = null;
  if (!options.skipVerify) {
    verify = await (options.verify || verifyConnectivity)({ timeoutMs: options.verifyTimeoutMs || 15000 });
  }
  return { ok: true, mode, ssid, ...writeResult, reload, verify };
}

exports.add_wifi_cred = async function (req, res) {
  try {
    const result = await addWifiCredImpl(req.body || {}, {});
    res.json({ code: "200", status: "success", result });
  } catch (err) {
    const status = err.statusCode || (err.code === "WIFI_CONNECT_FAILED" || err.code === "WIFI_RELOAD_FAILED" ? 500 : 400);
    const safeMessage = err.statusCode ? err.message : (err.code === "WIFI_CONNECT_FAILED" || err.code === "WIFI_RELOAD_FAILED" ? err.message : "Invalid WiFi credentials");
    res.status(status).json({ code: String(status), status: "error", error: safeMessage });
  }
};

exports.shut_down = function (_req, res) {
  execFile("sudo", ["shutdown", "-h", "now"], (err) => {
    if (err) {
      console.error("exec error");
      return res.status(500).json({ code: "500", status: "error", error: "Operation failed" });
    }
    res.json({ code: "200", status: "success" });
  });
};

exports.reboot = function (_req, res) {
  execFile("sudo", ["reboot"], (err) => {
    if (err) {
      console.error("exec error");
      return res.status(500).json({ code: "500", status: "error", error: "Operation failed" });
    }
    res.json({ code: "200", status: "success" });
  });
};

exports._internal = {
  addWifiCredImpl,
  writeWpaConfigPreservingNetworks,
  buildNetworkBlock,
  parseNetworks,
  ssidFromBlock,
  detectAuthMode,
  detectWpa3Support
};


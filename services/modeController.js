const { execFile } = require("child_process");

const DEFAULT_MODE_COMMAND = "/usr/local/sbin/svonline-mode";

function boolEnv(value) {
  return ["1", "true", "yes", "on"].includes(String(value || "").toLowerCase());
}

function modeSwitchDisabled(options = {}) {
  if (options.disabled !== undefined) return Boolean(options.disabled);
  return boolEnv(process.env.BOX_SKIP_MODE_SWITCH);
}

function parseMode(text) {
  const value = String(text || "").toLowerCase();
  if (value.includes("hotspot")) return "hotspot";
  if (value.includes("internet")) return "internet";
  return "unknown";
}

function runCommand(command, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: timeoutMs }, (error, stdout, stderr) => {
      if (error) {
        error.stderr = stderr;
        if (error.code === "ENOENT") {
          const missing = new Error(`Mode helper not found: ${command}`);
          missing.code = "MODE_CONTROLLER_MISSING";
          missing.cause = error;
          return reject(missing);
        }
        return reject(error);
      }
      resolve({ stdout: String(stdout || "").trim(), stderr: String(stderr || "").trim() });
    });
  });
}

function createModeController(options = {}) {
  if (modeSwitchDisabled(options)) {
    return {
      toInternet: async function () { return { skipped: true }; },
      toHotspot: async function () { return { skipped: true }; },
      status: async function () { return { mode: "internet", source: "disabled" }; }
    };
  }

  const command = options.command || process.env.SVONLINE_MODE_CMD || DEFAULT_MODE_COMMAND;
  const timeoutMs = Number(options.timeoutMs || process.env.SVONLINE_MODE_TIMEOUT_MS || 90000);

  async function toInternet() {
    return runCommand(command, ["internet"], timeoutMs);
  }

  async function toHotspot() {
    return runCommand(command, ["hotspot"], timeoutMs);
  }

  async function status() {
    const result = await runCommand(command, ["status"], timeoutMs);
    return { mode: parseMode(result.stdout), source: "helper", raw: result.stdout };
  }

  return { toInternet, toHotspot, status };
}

function installHotspotRestoreOnSignal(modeController, logger) {
  const log = logger || console;
  let handled = false;

  async function handler() {
    if (handled) return;
    handled = true;
    try {
      await modeController.toHotspot();
    } catch (error) {
      log.error(`[box-job] hotspot restore on shutdown failed: ${error.message}`);
    }
    process.exit(0);
  }

  process.on("SIGTERM", handler);
  process.on("SIGINT", handler);

  return function uninstall() {
    process.removeListener("SIGTERM", handler);
    process.removeListener("SIGINT", handler);
  };
}

module.exports = {
  createModeController,
  parseMode,
  installHotspotRestoreOnSignal,
  DEFAULT_MODE_COMMAND
};

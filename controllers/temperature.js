const { exec } = require("child_process");
let common = require("./common");

// exports.get_temperature = function (req, res) {
//   exec(`sudo vcgencmd measure_temp`, (err, stdout, stderr) => {
//     if (err) {
//       console.error(`exec error: ${err}`);
//       return;
//     }
//     console.log(`stdout: ${stdout}`);
//     console.log(`stderr: ${stderr}`);
//     res.json({ result: stdout });
//   });
// };

exports.disable_access_point = function (_req, res) {
  exec("sudo systemctl disable dnsmasq && sudo systemctl disable hostapd", (err) => {
    if (err) {
      console.error("exec error");
      return res.status(500).json({ code: "500", status: "error", error: "Operation failed" });
    }
    res.json({ code: "200", status: "success" });
  });
};

function check_temperature() {
  exec(`sudo vcgencmd measure_temp`, (err, stdout, stderr) => {
    if (err) {
      console.error(`exec error: ${err}`);
      return;
    }
    console.log(stdout.split("=")[1].split("'")[0]);
    console.log(`stdout: ${stdout}`);
    console.log(`stderr: ${stderr}`);
    // res.json({result:stdout.split("=")[1].split("'")[0]});
  });
}

exports.reboot = function (_req, res) {
  exec("sudo reboot", (err) => {
    if (err) {
      console.error("exec error");
      return res.status(500).json({ code: "500", status: "error", error: "Operation failed" });
    }
    res.json({ code: "200", status: "success" });
  });
};

exports.disable_access_point1 = async function (_req, res) {
  const { createModeController } = require("../services/modeController");

  try {
    await createModeController().toInternet();
    res.json({ code: "200", status: "success" });
  } catch (error) {
    console.error("switch to internet failed:", error.code || error.message);
    if (!res.headersSent) {
      res.status(500).json({ code: "500", status: "error", error: "Operation failed" });
    }
  }
};

exports.enable_access_point = async function (_req, res) {
  const { createModeController } = require("../services/modeController");

  try {
    await createModeController().toHotspot();
    res.json({ code: "200", status: "success" });
  } catch (error) {
    console.error("switch to hotspot failed:", error.code || error.message);
    if (!res.headersSent) {
      res.status(500).json({ code: "500", status: "error", error: "Operation failed" });
    }
  }
};

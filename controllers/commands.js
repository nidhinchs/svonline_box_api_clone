const fs = require("fs");
const wpaConfigPath = "/etc/wpa_supplicant/wpa_supplicant.conf";
const { exec } = require("child_process");

const temp = require("../controllers/temperature");

function isValidSsid(ssid) { return typeof ssid === "string" && ssid.length >= 1 && ssid.length <= 32 && !/[\r\n"]/g.test(ssid); }
function isValidWifiPassword(pw) { return typeof pw === "string" && pw.length >= 8 && pw.length <= 63 && !/[\r\n"]/g.test(pw); }

exports.add_wifi_cred = function (req, res) {
  const wifiCredentials = req.body || {};
  const wifiSSID = wifiCredentials.ssid;
  const wifiPassword = wifiCredentials.password;
  if (!isValidSsid(wifiSSID) || !isValidWifiPassword(wifiPassword)) {
    return res.status(400).json({ code: "400", status: "error", error: "Invalid WiFi credentials" });
  }

  exec(`sudo chmod 644 ${wpaConfigPath}`, (error) => {
    if (error) {
      console.error("Error giving write permissions to the file");
      return res.status(500).json({ code: "500", status: "error", error: "Operation failed" });
    } else {

      // Update the wpa_supplicant configuration
      const wpaSupplicantConfig = `
ctrl_interface=DIR=/var/run/wpa_supplicant GROUP=netdev
update_config=1
country=IN

network={
    ssid="${wifiSSID}"
    psk="${wifiPassword}"
}
`;

      // Write or rewrite the configuration to the file
      fs.writeFile(wpaConfigPath, wpaSupplicantConfig, (err) => {
        if (err) {
          console.error("Error writing wpa_supplicant configuration");
          return res.status(500).json({ code: "500", status: "error", error: "Operation failed" });
        } else {
          temp.disable_access_point1(req, res);
          //   exec("sudo ifdown wlan0 && sudo ifup wlan0", (error, stdout, stderr) => {
          //     if (error) {
          //       console.error("Error restarting Wi-Fi:", error);
          //     } else {
          //       console.log("Wi-Fi restarted successfully.");
          //     }
          //   });
        }
      });
    }
  });
};

exports.shut_down = function (_req, res) {
  exec("sudo shutdown -r now", (err) => {
    if (err) {
      console.error("exec error");
      return res.status(500).json({ code: "500", status: "error", error: "Operation failed" });
    }
    res.json({ code: "200", status: "success" });
  });
};

exports.reboot = function (_req, res) {
  // exec(`sudo reboot`, (err, stdout, stderr) => {
  //   if (err) {
  //     console.error(`exec error: ${err}`);
  //     return;
  //   }
  //   console.log(`stdout: ${stdout}`);
  //   console.log(`stderr: ${stderr}`);
  //   res.json({ code: "200", status: "success" });
  // });

  const { spawn } = require("child_process");

  // Replace 'pythonScript.py' with the path to your Python script
  const pythonScriptPath = "../Public/Networks/connect.py";

  // Run the Python script
  const pythonProcess = spawn("python", [pythonScriptPath]);

  // Handle the output of the Python script (stdout and stderr)
  pythonProcess.stdout.on("data", (data) => {
    console.log(`Python stdout: ${data}`);
    res.json({
      code: "200",
      status: "success",
      result: `Python stdout: ${data}`
    });
  });

  pythonProcess.stderr.on("data", () => {
    console.error("Python stderr");
    if (!res.headersSent) res.status(500).json({ code: "500", status: "error", error: "Operation failed" });
  });

  // Handle the exit of the Python script
  pythonProcess.on("close", (code) => {
    console.log(`Python script exited with code ${code}`);
  });
};

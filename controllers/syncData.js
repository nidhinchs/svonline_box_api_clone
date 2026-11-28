const fs = require("fs");
let common = require("./common");
let config = require("../config/config").config();
let admin_common = require("./admin_common");

exports.check_connection = function (req, res) {
  const data = req.query || {};
  const device_id = parseInt(data.device_id, 10);
  const device_mac_address = String(data.device_mac_address || "").slice(0, 100);
  if (Number.isNaN(device_id) || !device_mac_address) {
    return res.status(400).json({ status: "error", code: "400", error: "Invalid parameters" });
  }
  admin_common.insert({ device_id, device_mac_address }, "gateway_server", function (callback1) {
    res.json(callback1);
  });
};

var express = require("express");

var router = express.Router();

const syncData = require("../controllers/syncData");
const download = require("../controllers/download_file");
const add_data_to_box = require("../controllers/add_data_to_box");
const temp = require("../controllers/temperature");
const boxDataUpload = require("../controllers/boxDataUpload");
const { requireAdminKey } = require("../controllers/security");

/* GET home page. */
router.get("/", function (req, res, next) {
  res.render("index", { title: "Express" });
});
router.get("/_health", (req, res) => {
  res.status("200").send("ok");
});
//admin data
router.get("/api/check_connection", requireAdminKey, syncData.check_connection);
router.get("/api/download", requireAdminKey, download.download);
router.get("/api/upload_box_data_to_server", requireAdminKey, function (req, res) {
  const deviceId = req.query.device_id || req.query.box_id;
  boxDataUpload.uploadLocalDataToServer(deviceId, function (result) {
    res.json(result);
  });
});
// router.get("/api/get_server_courses", add_data_to_box.get_courses);

router.get("/api/disable_access_point", requireAdminKey, temp.disable_access_point1);
router.get(
  "/api/download_course_with_course_id",
  requireAdminKey,
  add_data_to_box.download_course_with_course_id
);
router.get(
  "/api/add_course_to_box_from_server",
  requireAdminKey,
  add_data_to_box.add_course_to_box_from_server
);
router.get(
  "/api/download_old_course",
  requireAdminKey,
  add_data_to_box.download_old_course
);

module.exports = router;

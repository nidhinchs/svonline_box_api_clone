var express = require("express");

var router = express.Router();

const syncData = require("../controllers/syncData");
const download = require("../controllers/download_file");
const add_data_to_box = require("../controllers/add_data_to_box");
const temp = require("../controllers/temperature");
const boxDataUpload = require("../controllers/boxDataUpload");
const { requireAdminKey } = require("../controllers/security");
const { createModeController } = require("../services/modeController");
const { createJobStore } = require("../services/jobStore");

const internalJobStore = createJobStore(require("../config/db"));

/* GET home page. */
router.get("/", function (req, res, next) {
  res.render("index", { title: "Express" });
});
router.get("/_health", (req, res) => {
  res.status("200").send("ok");
});
router.get("/internal/box/mode", async (req, res) => {
  try {
    const result = await createModeController().status();
    res.json({ code: "200", status: "success", result: result });
  } catch (error) {
    res.status(500).json({
      code: "500",
      status: "error",
      error_code: error.code || null,
      error: error.message
    });
  }
});
router.get("/internal/box/jobs/:job_id", async (req, res) => {
  try {
    const job = await internalJobStore.getByJobId(req.params.job_id);
    if (!job) {
      return res.status(404).json({ code: "404", status: "error", error: "Job not found" });
    }
    res.json({ code: "200", status: "success", result: job });
  } catch (error) {
    res.status(500).json({ code: "500", status: "error", error: "Job lookup failed" });
  }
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

var express = require("express");

var router = express.Router();

const item = require("../controllers/item");
const quiz = require("../controllers/quiz");
const student = require("../controllers/student");
const copyFile = require("../controllers/copyFile");
const video = require("../controllers/video");
const db = require("../controllers/DbController");
const temp = require("../controllers/temperature");
const uploadFile = require("../controllers/upload");
const commands = require("../controllers/commands");
const { requireAdminKey, loginRateLimit } = require("../controllers/security");
const { requireRole } = require("../controllers/auth");

/* GET home page. */
router.get("/", function (req, res, next) {
  res.render("index", { title: "Express" });
});

router.get("/_health", (req, res) => {
  res.status(200).send("ok");
});
// router.get("/_health", (req, res) => {
//   res.json({
//     status: "success",
//     code: "200"
//   });
//   // res.status(200).send("ok");
// });

//admin data
router.get("/api/update_database", requireAdminKey, db.updateDatabase);
router.get("/api/download_files", requireAdminKey, copyFile.download_files);

router.get("/update_subject_data", requireAdminKey, db.update_subject_data);
router.get("/update_video_data", requireAdminKey, db.update_video_data);
router.get("/api/ping", db.ping);
router.get("/api/get_box_updates", requireAdminKey, requireRole("admin"), db.get_box_updates);
router.get("/api/update_course", requireAdminKey, requireRole("admin"), db.update_course);

router.get("/api/update_database_data", requireAdminKey, requireRole("admin"), item.update_database_data);
router.get("/api/copy_file", requireAdminKey, requireRole("admin"), copyFile.copy_file);
router.post("/api/upload_video", requireAdminKey, requireRole("admin"), video.upload_video);
// router.get("/api/get_temperature", temp.get_temperatuverifyre);
// router.post('/upload',video.upload_file);

//student data
router.get("/api/get_quiz", requireRole("student", "admin", "franchise"), quiz.get_quiz);
router.get("/api/get_quiz_config", requireRole("admin", "franchise"), quiz.get_quiz_config);
router.post("/api/update_quiz_config", requireRole("admin", "franchise"), quiz.update_quiz_config);
router.get("/api/get_course", requireRole("student", "admin", "franchise"), quiz.get_course);
router.get("/api/get_subject", requireRole("student", "admin", "franchise"), quiz.get_subject);
router.get("/api/get_video", requireRole("student", "admin", "franchise"), quiz.get_video);
router.get("/api/get_note", requireRole("student", "admin", "franchise"), quiz.get_note);
router.post("/api/add_result", requireRole("student", "admin"), quiz.add_result);
router.post("/api/add_progress", requireRole("student", "admin"), quiz.add_progress);
router.get("/api/get_result", requireRole("student", "admin"), quiz.get_result);
router.get("/api/get_result_detail", requireRole("student", "admin"), quiz.get_result_detail);

//student table

router.get("/api/login", loginRateLimit, student.login);
router.post("/api/login", loginRateLimit, student.login);
router.post("/api/switch_device", loginRateLimit, student.switch_device);
router.get("/api/check_device_for_reset_pwd", loginRateLimit, student.check_device_for_reset_pwd);
router.get("/api/f_check_device_for_reset_pwd", loginRateLimit, student.f_check_device_for_reset_pwd);
router.get("/api/change_pwd", loginRateLimit, student.change_pwd);
router.post("/api/change_pwd", loginRateLimit, student.change_pwd);
router.get("/api/f_change_pwd", loginRateLimit, student.f_change_pwd);
router.post("/api/f_change_pwd", loginRateLimit, student.f_change_pwd);
router.post("/api/request_password_reset", loginRateLimit, student.request_password_reset);
router.post("/api/request_f_password_reset", loginRateLimit, student.request_f_password_reset);
router.post("/api/reset_password_with_code", loginRateLimit, student.reset_password_with_code);
router.post("/api/generate_student_reset_code", requireRole("admin", "franchise"), student.generate_student_reset_code);

router.get("/api/signout", requireRole("student", "admin", "franchise"), student.signout);
router.post("/api/f_login", loginRateLimit, student.f_login);
router.post("/api/f_switch_device", loginRateLimit, student.f_switch_device);
router.post("/api/f_reset_password_with_code", loginRateLimit, student.f_reset_password_with_code);
router.post("/api/generate_franchise_reset_code", requireRole("admin"), student.generate_franchise_reset_code);
router.get("/api/get_profile", requireRole("student", "admin", "franchise"), student.get_profile);
router.get("/api/check_student_status", student.check_student_status);

router.post("/api/add_student", requireRole("admin", "franchise"), student.add_student);
router.post("/api/add_student_attendance", requireRole("admin", "franchise"), student.add_student_attendance);
router.get("/api/get_attendance_report", requireRole("admin", "franchise"), student.get_attendance_report);
router.get("/api/get_attendance_report_by_student", requireRole("student", "admin", "franchise"), student.get_attendance_report_by_student);
router.post("/api/call_reset_device", requireRole("admin", "franchise"), student.call_reset_device);
router.get("/api/get_student", requireRole("admin", "franchise"), student.get_student);

// admin app apis

router.get("/api/get_all_quiz", requireRole("admin", "franchise"), quiz.get_all_quiz);
router.get("/api/get_course", requireRole("student", "admin", "franchise"), quiz.get_course);
router.post("/api/add_course", requireRole("admin"), quiz.add_course);
router.post("/api/edit_course", requireRole("admin"), quiz.edit_course);
router.post("/api/delete_course", requireRole("admin"), quiz.delete_course);
router.get("/api/get_all_subject", requireRole("admin", "franchise"), quiz.get_all_subject);
router.post("/api/add_subject", requireRole("admin"), uploadFile.uploadFile.single("file"), quiz.add_subject);
router.post("/api/edit_subject", requireRole("admin"), quiz.edit_subject);
router.post("/api/edit_subject_with_file", requireRole("admin"), uploadFile.uploadFile.single("file"), quiz.edit_subject);
router.post("/api/delete_subject", requireRole("admin"), quiz.delete_subject);
router.get("/api/get_note", requireRole("student", "admin", "franchise"), quiz.get_note);
router.post("/api/add_note", requireRole("admin"), uploadFile.uploadFile.single("file"), quiz.add_note);
router.post("/api/add_video", requireRole("admin"), uploadFile.uploadVideo.single("file"), quiz.add_video);
router.post("/api/edit_note", requireRole("admin"), quiz.edit_note);
router.post("/api/edit_note_with_file", requireRole("admin"), uploadFile.uploadFile.single("file"), quiz.edit_note);
router.post("/api/delete_note", requireRole("admin"), quiz.delete_note);
router.get("/api/get_all_video", requireRole("admin", "franchise"), quiz.get_all_video);
router.post("/api/edit_video", requireRole("admin"), quiz.edit_video);
router.post("/api/edit_video_with_file", requireRole("admin"), uploadFile.uploadVideo.single("file"), quiz.edit_video);
router.post("/api/delete_video", requireRole("admin"), quiz.delete_video);
router.post("/api/delete_quiz", requireRole("admin"), quiz.delete_quiz);
router.post("/api/edit_quiz", requireRole("admin"), quiz.edit_quiz);
router.post("/api/add_quiz", requireRole("admin"), quiz.add_quiz);
router.post("/api/add_multiple_quiz", requireRole("admin"), quiz.add_multiple_quiz);
router.post("/api/admin_login", loginRateLimit, quiz.admin_login);
router.post("/api/add_box_details", requireRole("admin"), quiz.add_box_details);

router.post("/api/add_wifi_cred", requireAdminKey, commands.add_wifi_cred);
router.post("/api/shut_down", requireAdminKey, commands.shut_down);
router.post("/api/reboot", requireAdminKey, commands.reboot);

//* attendance report

module.exports = router;

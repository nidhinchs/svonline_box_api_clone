const multer = require("multer");
const path = require("path");
const crypto = require("crypto");
const fs = require("fs");

const maxSize_for_note = 2 * 1024 * 1024;
const maxSize_for_video = 500 * 1024 * 1024;
const notes_path = path.resolve("public/notes");
const videoes_path = path.resolve("public/videoes");
fs.mkdirSync(notes_path, { recursive: true });
fs.mkdirSync(videoes_path, { recursive: true });

function safeName(originalname) {
  const ext = path.extname(originalname || "").toLowerCase().replace(/[^a-z0-9.]/g, "");
  return `${Date.now()}-${crypto.randomBytes(8).toString("hex")}${ext}`;
}

function makeStorage(dest, allowedExt) {
  return multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, dest),
    filename: (_req, file, cb) => cb(null, safeName(file.originalname))
  });
}

function fileFilter(allowedExt, allowedMime) {
  return (_req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    const mimeOk = !allowedMime || allowedMime.includes(file.mimetype);
    if (allowedExt.includes(ext) && mimeOk) return cb(null, true);
    return cb(new Error("Invalid file type"));
  };
}

exports.uploadFile = multer({
  storage: makeStorage(notes_path, [".pdf", ".doc", ".docx", ".ppt", ".pptx", ".txt"]),
  limits: { fileSize: maxSize_for_note },
  fileFilter: fileFilter([".pdf", ".doc", ".docx", ".ppt", ".pptx", ".txt"])
});

exports.uploadVideo = multer({
  storage: makeStorage(videoes_path, [".mp4", ".mov", ".mkv", ".avi", ".webm"]),
  limits: { fileSize: maxSize_for_video },
  fileFilter: fileFilter([".mp4", ".mov", ".mkv", ".avi", ".webm"])
});

const fs = require("fs");
const path = require("path");
const https = require("https");
let config = require("../config/config").config();

const { isSafePublicUrl } = require("./security");

function safeSegment(value) {
  return String(value || "").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 180);
}

exports.download = async function (req, res1) {
  const url = req.query.url;
  const type = String(req.query.type || "1");
  const allowedHosts = Array.isArray(config.download_allowed_hosts) ? config.download_allowed_hosts : [];
  if (!url || !(await isSafePublicUrl(url, allowedHosts))) {
    return res1.status(400).json({ status: "error", code: "400", error: "Invalid or disallowed URL" });
  }

  const baseDir = type === "1" ? path.resolve("./public/video") : path.resolve("./public/notes");
  let parsed;
  try { parsed = new URL(url); } catch (_e) { return res1.status(400).json({ status: "error", code: "400", error: "Invalid URL" }); }
  const parts = parsed.pathname.split("/").filter(Boolean);
  const filename = safeSegment(parts[parts.length - 1] || "download.bin");
  const foldername = safeSegment(parts[parts.length - 2] || "misc");
  const outDir = path.resolve(baseDir, foldername);
  const outputPath = path.resolve(outDir, filename);
  if (!outputPath.startsWith(baseDir + path.sep)) {
    return res1.status(400).json({ status: "error", code: "400", error: "Invalid download path" });
  }

  fs.mkdirSync(outDir, { recursive: true });
  const file = fs.createWriteStream(outputPath);
  const request = https.get(url, (res) => {
    if (res.statusCode !== 200) {
      file.close(() => fs.unlink(outputPath, () => {}));
      return res1.status(400).json({ status: "error", code: "400", error: "Download failed" });
    }
    res.pipe(file);
    file.on("finish", () => file.close(() => res1.json({ status: "success", code: "200" })));
  });
  request.on("error", () => {
    file.close(() => fs.unlink(outputPath, () => {}));
    res1.status(400).json({ status: "error", code: "400", error: "Download failed" });
  });
  request.setTimeout(30000, () => {
    request.destroy(new Error("timeout"));
  });
};

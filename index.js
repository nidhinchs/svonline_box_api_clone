#!/usr/bin/env node

/**
 * Module dependencies.
 */
let config = require("./config/config").config();
var createError = require("http-errors");
var express = require("express");
var path = require("path");
var cookieParser = require("cookie-parser");
var logger = require("morgan");
const upload = require("express-fileupload");
const fs = require("fs");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const cors = require("cors");
const { authMiddleware } = require("./controllers/auth");

// Add the Firebase products that you want to use
require("firebase/auth");
require("firebase/firestore");

var indexRouter = require("./routes/index");
var syncDataRouter = require("./routes/sync_data");

var app = express();
app.disable("x-powered-by");
if (config.trust_proxy) app.set("trust proxy", 1);

const allowedOrigins = Array.isArray(config.cors_origins) ? config.cors_origins : [];
const localOriginPattern = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
app.use(
  cors({
    origin: function (origin, callback) {
      if (!origin) return callback(null, false);
      if (allowedOrigins.includes(origin)) return callback(null, true);
      if (config.cors_allow_localhost_any_port && localOriginPattern.test(origin)) {
        return callback(null, true);
      }
      if (allowedOrigins.length === 0) return callback(null, false);
      return callback(new Error("CORS origin not allowed"));
    },
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Admin-Key"],
    credentials: false
  })
);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: Number(process.env.RATE_LIMIT_MAX || 300),
    standardHeaders: true,
    legacyHeaders: false
  })
);

process.env.TZ = "Asia/Kolkata";

// view engine setup
app.engine("pug", require("pug").__express);
// app.set('views', path.join(__dirname, 'views'));
//if we create exe file then this line is required with pkg
app.set("views", path.join(process.cwd(), config.base_path + "views"));
// app.set('views', __dirname + '/views');
app.set("view engine", "pug");

app.use(logger(process.env.NODE_ENV === "production" ? "combined" : "dev"));
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false, limit: "1mb" }));
app.use(cookieParser());
app.use(express.static(path.join(process.cwd(), config.base_path + "public")));
app.use(authMiddleware);

app.use("/", indexRouter);
app.use("/", syncDataRouter);
app.use(
  upload({
    limits: { fileSize: 50 * 1024 * 1024 },
    abortOnLimit: true,
    safeFileNames: true,
    preserveExtension: true,
    createParentPath: false
  })
);
app.get("/upload", function (_req, res) {
  res.status(404).json({ status: "error", code: "404", error: "Not found" });
});
app.post("/upload", (_req, res) => {
  res.status(404).json({ status: "error", code: "404", error: "Not found" });
});

// indexRouter.initialize(app);

// catch 404 and forward to error handler
app.use(function (req, res, next) {
  next(createError(404));
});

// error handler
app.use(function (err, req, res, _next) {
  const isDev = req.app.get("env") === "development";
  const status = err.status || 500;
  if (status >= 500) {
    console.error("Unhandled error:", err.message);
  }
  res.status(status);
  if (req.path.startsWith("/api") || req.headers.accept?.includes("application/json")) {
    return res.json({
      status: "error",
      code: String(status),
      error: isDev ? err.message : "Internal server error"
    });
  }
  res.locals.message = isDev ? err.message : "Internal server error";
  res.locals.error = isDev ? err : {};
  res.render("error");
});

// var app = require('./app');
var debug = require("debug")("employeeattandance:server");

/**
 * Get port from environment and store in Express.
 */
const hostname = "0.0.0.0";
var port = normalizePort(process.env.PORT || "3002");
app.set("port", port);

/**
 * Create HTTP server.
 */
// var http = require("http");
// var server = http.createServer(app);

const tlsKey = process.env.TLS_KEY_PATH || "/etc/letsencrypt/live/kashtomiseswsaumilconxole.com/privkey.pem";
const tlsCert = process.env.TLS_CERT_PATH || "/etc/letsencrypt/live/kashtomiseswsaumilconxole.com/fullchain.pem";
const tlsExplicitlyEnabled = process.env.TLS_ENABLED === "true";
const tlsExplicitlyDisabled = process.env.TLS_ENABLED === "false";
const tlsAvailable = fs.existsSync(tlsKey) && fs.existsSync(tlsCert);
let server;
if (tlsExplicitlyEnabled && !tlsAvailable) {
  console.error(`TLS enabled but certificate files not found: ${tlsKey} / ${tlsCert}`);
  process.exit(1);
}
if (tlsAvailable && !tlsExplicitlyDisabled) {
  server = require("https").createServer({ key: fs.readFileSync(tlsKey), cert: fs.readFileSync(tlsCert) }, app);
  console.log("HTTPS enabled");
} else {
  server = require("http").createServer(app);
  console.log("HTTPS disabled; using HTTP");
}

const BOOT_JOB_KICK_DELAY_MS = Number(process.env.BOX_BOOT_JOB_KICK_DELAY_MS || 15000);
async function bootJobKick() {
  const worker = require("./controllers/boxJobWorker");
  const { waitForNetworkReady } = require("./services/networkReady");
  const { createJobStore } = require("./services/jobStore");
  const maxAttempts = Number(process.env.BOX_BOOT_JOB_KICK_ATTEMPTS || 3);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const w = worker.getWorker();
      await w.recoverStale(Number(process.env.BOX_JOB_STALE_MS || 10 * 60 * 1000));
      const store = createJobStore(require("./config/db"));
      const active = typeof store.getActiveJob === "function" ? await store.getActiveJob() : null;
      if (active) {
        await waitForNetworkReady({
          timeoutMs: Number(process.env.BOX_BOOT_NETWORK_READY_TIMEOUT_MS || process.env.BOX_NETWORK_READY_TIMEOUT_MS || 60000)
        });
      }
      const jobs = await w.kick();
      if (jobs && jobs.length) console.log(`Boot job worker processed ${jobs.length} job(s)`);
      return;
    } catch (error) {
      console.error(`Boot job kick attempt ${attempt} failed:`, error.code || "", error.message);
      // C15: on network/clock/readiness failure, ensure hotspot restored so box is recoverable.
      try {
        const { createModeController } = require("./services/modeController");
        await createModeController().toHotspot();
      } catch (restoreError) {
        console.error("Boot job kick hotspot restore failed:", restoreError.message);
      }
      if (attempt < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, attempt * 5000));
      }
    }
  }
}

if (process.env.SVONLINE_BOOT_JOB_KICK !== "false") {
  const timer = setTimeout(bootJobKick, BOOT_JOB_KICK_DELAY_MS);
  if (typeof timer.unref === "function") timer.unref();
}

try {
  const { createModeController, installHotspotRestoreOnSignal } = require("./services/modeController");
  installHotspotRestoreOnSignal(createModeController(), console);
} catch (error) {
  console.error("Hotspot restore signal handler install failed:", error.message);
}

// Upload local box data (attendance/progress/quiz/students) to central DB when connected.
const BOX_DATA_UPLOAD_INTERVAL_MS = Number(process.env.BOX_DATA_UPLOAD_INTERVAL_MS || 15 * 60 * 1000);
const BOX_DATA_UPLOAD_DEVICE_ID = process.env.BOX_DEVICE_ID || process.env.BOX_DATA_UPLOAD_DEVICE_ID || "";
if (BOX_DATA_UPLOAD_DEVICE_ID && BOX_DATA_UPLOAD_INTERVAL_MS > 0) {
  const boxUploader = require("./controllers/boxDataUpload");
  setInterval(function () {
    boxUploader.uploadLocalDataToServer(BOX_DATA_UPLOAD_DEVICE_ID, function (result) {
      if (result && result.code !== "200") {
        console.log("box data upload:", result.error || result.message || "failed");
      }
    });
  }, BOX_DATA_UPLOAD_INTERVAL_MS);
}

// const cron = require("node-cron");
// cron.schedule("*/15 * * * *", function () {
//   // cron.schedule('* * * * *         *', functio0n() {
//   console.log("running a check temperature of the device");
//   const site = require("./controllers/temperature");
//   site.get_temperature(function (callback) {
//     //res.json(callback);
//   });
// });

/**
 * Listen on provided port, on all network interfaces.
 */
server.listen(port, hostname, () =>
  console.log(`Hello world app listening on port ${port}!`)
);
// server.listen(port);
server.on("error", onError);
server.on("listening", onListening);

/**
 * Normalize a port into a number, string, or false.
 */

function normalizePort(val) {
  var port = parseInt(val, 10);

  if (isNaN(port)) {
    // named pipe
    return val;
  }

  if (port >= 0) {
    // port number
    return port;
  }

  return false;
}

/**
 * Event listener for HTTP server "error" event.
 */

function onError(error) {
  if (error.syscall !== "listen") {
    throw error;
  }

  var bind = typeof port === "string" ? "Pipe " + port : "Port " + port;

  // handle specific listen errors with friendly messages
  switch (error.code) {
    case "EACCES":
      console.error(bind + " requires elevated privileges");
      process.exit(1);
      break;
    case "EADDRINUSE":
      console.error(bind + " is already in use");
      process.exit(1);
      break;
    default:
      throw error;
  }
}

/**
 * Event listener for HTTP server "listening" event.
 */

function onListening() {
  var addr = server.address();
  var bind = typeof addr === "string" ? "pipe " + addr : "port " + addr.port;
  debug("Listening on " + bind);
}

module.exports = {
  app
};

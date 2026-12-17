const fs = require("fs");
const path = require("path");

function loadDotEnv() {
  const envPath = path.join(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, "utf8");
  content.split(/\r?\n/).forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return;
    const idx = trimmed.indexOf("=");
    if (idx === -1) return;
    const key = trimmed.slice(0, idx).trim();
    let value = trimmed.slice(idx + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  });
}

loadDotEnv();

function loadFileConfig() {
  const configPath = path.join(__dirname, "config.json");
  if (!fs.existsSync(configPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(configPath, "utf8"));
  } catch (_e) {
    return {};
  }
}

function boolEnv(name, fallback) {
  if (process.env[name] === undefined) return fallback;
  return ["1", "true", "yes", "on"].includes(String(process.env[name]).toLowerCase());
}

exports.config = function () {
  const fileEnv = loadFileConfig();
  const nodeEnv = process.env.NODE_ENV || "development";
  const fileCfg = fileEnv[nodeEnv] || fileEnv.development || {};

  return {
    ...fileCfg,
    node_env: nodeEnv,
    port: process.env.PORT || fileCfg.port || "3002",
    host: process.env.HOST || fileCfg.host || "0.0.0.0",
    base_path: process.env.BASE_PATH || fileCfg.base_path || "/",
    trust_proxy: boolEnv("TRUST_PROXY", false),
    cors_origins: (process.env.CORS_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean),
    cors_allow_localhost_any_port: boolEnv("CORS_ALLOW_LOCALHOST_ANY_PORT", false),
    admin_api_key: process.env.ADMIN_API_KEY || "",
    dangerous_endpoints_enabled: boolEnv("DANGEROUS_ENDPOINTS_ENABLED", false),
    download_allowed_hosts: (process.env.DOWNLOAD_ALLOWED_HOSTS || "kashtomiseswsaumilconxole.com").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean),
    jwt_secret: process.env.JWT_SECRET || "",
    jwt_expires_in: process.env.JWT_EXPIRES_IN || "7d",
    auth_required: boolEnv("AUTH_REQUIRED", false),
    legacy_plaintext_passwords: boolEnv("LEGACY_PLAINTEXT_PASSWORDS", true),
    legacy_md5_passwords: boolEnv("LEGACY_MD5_PASSWORDS", false),
    import_db: {
      host: process.env.IMPORT_DB_HOST || fileCfg.import_db?.host,
      port: Number(process.env.IMPORT_DB_PORT || fileCfg.import_db?.port || 3306),
      username: process.env.IMPORT_DB_USER || fileCfg.import_db?.username,
      password: process.env.IMPORT_DB_PASSWORD || fileCfg.import_db?.password,
      database: process.env.IMPORT_DB_NAME || fileCfg.import_db?.database
    },
    export_db: {
      host: process.env.EXPORT_DB_HOST || fileCfg.export_db?.host,
      port: Number(process.env.EXPORT_DB_PORT || fileCfg.export_db?.port || 3306),
      username: process.env.EXPORT_DB_USER || fileCfg.export_db?.username,
      password: process.env.EXPORT_DB_PASSWORD || fileCfg.export_db?.password,
      database: process.env.EXPORT_DB_NAME || fileCfg.export_db?.database
    },
    // Box -> admin API (scoped device auth). No hardcoded admin key.
    admin_api_base_url: (process.env.ADMIN_API_BASE_URL || "https://kashtomiseswsaumilconxole.com:3003/api/").replace(/\/*$/, "/"),
    box_device_token: process.env.BOX_DEVICE_TOKEN || ""
  };
};

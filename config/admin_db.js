var mysql = require("mysql");
let config = require("./config").config();

function hasConfig() {
  const db = (config && config.export_db) || {};
  return Boolean(db.host && db.username && db.database);
}

let pool = null;
function getPool() {
  if (pool) return pool;
  if (!hasConfig()) {
    const err = new Error("Central admin DB is not configured on this box");
    err.code = "ADMIN_DB_NOT_CONFIGURED";
    throw err;
  }
  const db = config.export_db;
  pool = mysql.createPool({
    connectionLimit: 100,
    host: db.host,
    port: db.port,
    user: db.username,
    password: db.password,
    database: db.database,
    debug: false,
    multipleStatements: true,
    timezone: "Asia/Kolkata"
  });
  return pool;
}

module.exports = {
  query(sql, params, cb) {
    return getPool().query(sql, params, cb);
  },
  getConnection(cb) {
    return getPool().getConnection(cb);
  }
};

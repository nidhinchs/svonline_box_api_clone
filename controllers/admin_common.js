let connection = require("../config/admin_db");
let moment = require("moment-timezone");

global.getCurrentDateTime = function () {
  return moment.tz(new Date(), "Asia/Kolkata").format("YYYY-MM-DD HH:mm:ss");
};

function isSafeIdentifier(name) {
  return /^[a-zA-Z0-9_]+$/.test(String(name || ""));
}

exports.insert = function (object, table, callback) {
  if (!isSafeIdentifier(table)) return callback({ status: "fail", code: ERROR, error: "Invalid table" });
  connection.query("INSERT INTO ?? SET ?", [table, object], function (error, results) {
    if (error) {
      console.error("DB error:", error.code || error.message);
      callback({ status: "fail", code: ERROR, error: "Database error" });
    } else {
      callback({ status: "success", code: SUCCESS, cust_id: results.insertId });
    }
  });
};

exports.update = function (object, unique_id_name, unique_id, table, callback) {
  if (!isSafeIdentifier(table) || !isSafeIdentifier(unique_id_name)) {
    return callback({ status: "fail", code: ERROR, error: "Invalid identifier" });
  }
  connection.query("UPDATE ?? SET ? WHERE ?? = ?", [table, object, unique_id_name, unique_id], function (error) {
    if (error) {
      console.error("DB error:", error.code || error.message);
      callback({ status: "fail", code: ERROR, error: "Database error" });
    } else {
      callback({ status: "success", code: SUCCESS });
    }
  });
};

exports.delete = function (unique_id_name, unique_id, table, callback) {
  //todo example of object
  /*let site_obj = {
        site_name: site.site_name,
        address: (site.address == undefined) ? null : site.address,
        point: (site.point == undefined) ? null : site.point
    };*/
  // console.log(site);
  let query = "DELETE FROM " + table + " WHERE " + unique_id_name + " =?";
  connection.query(query, [unique_id], function (error, results, fields) {
    console.log(query);
    if (error) {
      callback({ status: "fail", code: ERROR, error: error.message });
      console.log(callback);
    } else {
      callback({ status: "success", code: SUCCESS });
      console.log(callback);
    }
  });
};
exports.delete_direct = function (_query, callback) {
  console.error("delete_direct blocked: raw SQL disabled");
  callback({ status: "fail", code: ERROR, error: "Operation not allowed" });
};

exports.select_first = function (query, params, callback) {
  if (typeof params === "function") { callback = params; params = []; }
  connection.query(query, params, (error, results) => {
    if (error) {
      console.error("DB error:", error.code || error.message);
      callback({ status: "fail", code: ERROR, error: "Database error" });
    } else if (results.length == 0) {
      callback({ status: "fail", code: ERROR_EMPTY, error: "No Data Found" });
    } else {
      callback({ status: "success", code: SUCCESS, result: results[0] });
    }
  });
};

exports.selectAll = function (query, params, callback) {
  if (typeof params === "function") { callback = params; params = []; }
  connection.query(query, params, (error, results) => {
    if (error) {
      console.error("DB error:", error.code || error.message);
      callback({ status: "fail", code: ERROR, error: "Database error" });
    } else if (results.length == 0) {
      callback({ status: "fail", code: ERROR_EMPTY, error: "No Data Found" });
    } else {
      callback({ status: "success", code: SUCCESS, result: results });
    }
  });
};

exports.execute_query = function (query, params, callback) {
  if (typeof params === "function") { callback = params; params = []; }
  connection.query(query, params, (error) => {
    if (error) {
      console.error("DB error:", error.code || error.message);
      callback({ status: "fail", code: ERROR, error: "Database error" });
    } else {
      callback({ status: "success", code: SUCCESS });
    }
  });
};

let connection = require("../config/db");
global.ERROR = "400";
global.SUCCESS = "200";
global.ERROR_EMPTY = "500";
const log = require("./log");
var mysql = require("mysql");

let moment = require("moment-timezone");
const { logSecurityEvent } = require("./auth");

global.getCurrentDateTime = function () {
  return moment.tz(new Date(), "Asia/Kolkata").format("YYYY-MM-DD HH:mm:ss");
};

exports.insert = function (object, table, callback) {
  if (!exports.isSafeIdentifier(table)) {
    return callback({ status: "fail", code: ERROR, error: "Invalid table" });
  }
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
  if (!exports.isSafeIdentifier(table) || !exports.isSafeIdentifier(unique_id_name)) {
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
  if (!exports.isSafeIdentifier(table) || !exports.isSafeIdentifier(unique_id_name)) {
    return callback({ status: "fail", code: ERROR, error: "Invalid identifier" });
  }
  connection.query("DELETE FROM ?? WHERE ?? = ?", [table, unique_id_name, unique_id], function (error) {
    if (error) {
      console.error("DB error:", error.code || error.message);
      callback({ status: "fail", code: ERROR, error: "Database error" });
    } else {
      callback({ status: "success", code: SUCCESS });
    }
  });
};
exports.delete_direct = function (query, callback) {
  // Deprecated: raw SQL disabled for safety
  console.error("delete_direct blocked: raw SQL disabled");
  callback({ status: "fail", code: ERROR, error: "Operation not allowed" });
};

exports.select_first = function (query, params, callback) {
  if (typeof params === "function") {
    callback = params;
    params = [];
  }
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
  if (typeof params === "function") {
    callback = params;
    params = [];
  }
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

exports.updateMultiple = function (
  table,
  values,
  unique_column_name,
  callback
) {
  console.log(values);
  let queries = "";
  values.forEach(function (item) {
    Object.keys(item);

    queries += "UPDATE " + table + " set ";
    let keys = Object.keys(item);
    keys.forEach(function (key, i) {
      console.log(key);

      if (key == unique_column_name) {
        if (i == keys.length - 1) {
          queries +=
            " where " +
            unique_column_name +
            " = " +
            item[unique_column_name] +
            ";";
        }
      } else {
        queries += key + " = '" + item[key] + "'";
        if (i == keys.length - 1) {
          queries +=
            " where " +
            unique_column_name +
            " = " +
            item[unique_column_name] +
            ";";
        } else {
          queries += " and ";
        }
      }
    });

    // queries += mysql.format("UPDATE tabletest SET users = ? WHERE id = ?; ", item);
  });
  console.log(queries);
  connection.query(queries, (error, results, fields) => {
    // console.log(queries);
    if (error) {
      console.log(error.message);
      callback({ status: "fail", code: ERROR, error: error.message });
    } else {
      callback({ status: "success", code: SUCCESS });
    }
  });
  // let query1 = "UPDATE "+table + " set "
  // connection.query(query,
  //     (error, results, fields) => {
  //         console.log(query);
  //         if (error) {
  //             console.log(error.message);
  //             callback({"status": "fail", "code": ERROR, "error": error.message});
  //         } else {
  //             callback({"status": "success", "code": SUCCESS});
  //         }
  //     });
};

exports.insert_multiple_rows = function (
  table_fields,
  object_array,
  table,
  callback
) {
  if (!exports.isSafeIdentifier(table)) return callback({ status: "fail", code: ERROR, error: "Invalid table" });
  if (!/^\s*\([a-zA-Z0-9_,\s]+\)\s*$/.test(String(table_fields || ""))) {
    return callback({ status: "fail", code: ERROR, error: "Invalid fields" });
  }
  //todo example of object
  /*let site_obj = {
          site_name: site.site_name,
          address: (site.address == undefined) ? null : site.address,
          point: (site.point == undefined) ? null : site.point
      };*/
  // console.log(site);
  let query = "INSERT INTO " + table + table_fields + " VALUES ?";
  connection.query(query, object_array, function (error, results, fields) {
    console.log(query);
    if (error) {
      callback({ status: "fail", code: ERROR, error: error.message });
      console.log(callback);
    } else {
      callback({
        status: "success",
        code: SUCCESS,
        id: results.insertId
      });
      console.log(callback);
    }
  });
};

exports.execute_query = function (query, params, callback) {
  if (typeof params === "function") {
    callback = params;
    params = [];
  }
  connection.query(query, params, (error, _results, _fields) => {
    if (error) {
      console.error("DB error:", error.code || error.message);
      callback({ status: "fail", code: ERROR, error: "Database error" });
    } else {
      callback({ status: "success", code: SUCCESS });
    }
  });
};

exports.query = function (query, params, callback) {
  if (typeof params === "function") {
    callback = params;
    params = [];
  }
  connection.query(query, params, (error, results, _fields) => {
    if (error) {
      console.error("DB error:", error.code || error.message);
      return callback({ status: "fail", code: ERROR, error: "Database error" });
    }
    callback(null, results);
  });
};

exports.isSafeIdentifier = function (name) {
  return /^[a-zA-Z0-9_]+$/.test(String(name || ""));
};

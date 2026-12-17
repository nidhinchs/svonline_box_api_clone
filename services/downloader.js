const fs = require("fs");
const fsp = fs.promises;
const path = require("path");
const http = require("http");
const https = require("https");
const crypto = require("crypto");
const { pipeline } = require("stream/promises");
const { Transform } = require("stream");

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sha256Hex(bufferOrString) {
  return crypto.createHash("sha256").update(bufferOrString).digest("hex");
}

function toInt(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function parseContentRange(value) {
  // bytes start-end/total
  if (typeof value !== "string") return null;
  const m = value.match(/^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i);
  if (!m) return null;
  return {
    start: Number(m[1]),
    end: Number(m[2]),
    total: m[3] === "*" ? null : Number(m[3])
  };
}

async function fsyncFile(filePath) {
  const fh = await fsp.open(filePath, "r");
  try {
    await fh.sync();
  } finally {
    await fh.close();
  }
}

async function fsyncDir(dirPath) {
  try {
    const fh = await fsp.open(dirPath, "r");
    try {
      await fh.sync();
    } finally {
      await fh.close();
    }
  } catch (_e) {
    // Some platforms/filesystems do not support syncing a directory.
  }
}

function makeHttpError(message, code, extra) {
  const err = new Error(message);
  err.code = code;
  if (extra) Object.assign(err, extra);
  return err;
}

function pickClient(urlObj) {
  return urlObj.protocol === "http:" ? http : https;
}

function requestOnce(url, { method = "GET", headers = {}, timeoutMs = 30000, body = null }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const urlObj = new URL(url);
    const client = pickClient(urlObj);
    const req = client.request(
      {
        protocol: urlObj.protocol,
        hostname: urlObj.hostname,
        port: urlObj.port || (urlObj.protocol === "http:" ? 80 : 443),
        path: urlObj.pathname + urlObj.search,
        method,
        headers
      },
      (res) => {
        settled = true;
        resolve(res);
      }
    );

    const onError = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    req.on("error", onError);
    req.setTimeout(timeoutMs, () => {
      req.destroy(makeHttpError(`Request timed out after ${timeoutMs}ms`, "ETIMEDOUT"));
    });

    if (body) req.write(body);
    req.end();
  });
}

async function requestWithRedirects(url, options, redirectCount = 0) {
  const maxRedirects = options.maxRedirects ?? 5;
  const res = await requestOnce(url, options);
  const status = res.statusCode || 0;
  const location = res.headers.location;
  if ([301, 302, 303, 307, 308].includes(status) && location) {
    res.resume();
    if (redirectCount >= maxRedirects) {
      throw makeHttpError(`Too many redirects for ${url}`, "TOO_MANY_REDIRECTS");
    }
    const nextUrl = new URL(location, url).toString();
    const nextMethod = status === 303 ? "GET" : options.method || "GET";
    const nextHeaders = Object.assign({}, options.headers);
    if (nextMethod === "GET") delete nextHeaders["content-length"];
    return requestWithRedirects(nextUrl, Object.assign({}, options, { method: nextMethod, headers: nextHeaders, body: nextMethod === "GET" ? null : options.body }), redirectCount + 1);
  }
  return { res, finalUrl: url };
}

async function discard(res) {
  if (!res) return;
  try {
    res.resume();
  } catch (_e) {}
  await new Promise((resolve) => {
    res.on("close", resolve);
    res.on("end", resolve);
    res.on("error", resolve);
  });
}

async function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const s = fs.createReadStream(filePath);
    s.on("error", reject);
    s.on("data", (chunk) => hash.update(chunk));
    s.on("end", () => resolve(hash.digest("hex")));
  });
}

function isRetryableError(err) {
  if (!err) return false;
  if (err.code === "ABORTED") return false;
  if (err.statusCode && [408, 425, 429, 500, 502, 503, 504].includes(err.statusCode)) return true;
  const codes = new Set(["ECONNRESET", "ETIMEDOUT", "EPIPE", "ECONNREFUSED", "EAI_AGAIN", "ENOTFOUND", "EHOSTUNREACH", "ENETUNREACH"]);
  return codes.has(err.code);
}

function normalizeChecksum(value) {
  if (!value || typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  return /^[a-f0-9]{64}$/.test(v) ? v : v; // allow non-sha256 tokens as opaque
}

async function downloadFile(options) {
  const {
    url: initialUrl,
    destPath,
    expectedSize = null,
    expectedChecksum = null,
    checksumAlgorithm = "sha256",
    timeoutMs = 30000,
    maxRetries = 3,
    backoffMs = 500,
    headers = {},
    getUrl = null,
    signal = null,
    onProgress = null
  } = options || {};

  if (!destPath) throw makeHttpError("destPath is required", "INVALID_DESTPATH");
  if (!initialUrl && typeof getUrl !== "function") throw makeHttpError("url or getUrl is required", "INVALID_URL");

  const partPath = destPath + ".part";
  const dir = path.dirname(destPath);
  await fsp.mkdir(dir, { recursive: true });

  let attempt = 0;
  let refreshed403 = false;
  let url = initialUrl;

  const report = (bytesDone, bytesTotal) => {
    if (typeof onProgress === "function") onProgress({ bytesDone, bytesTotal: bytesTotal ?? null });
  };

  while (true) {
    if (signal && signal.aborted) throw makeHttpError("Download aborted", "ABORTED");
    if (!url) {
      if (typeof getUrl !== "function") throw makeHttpError("No URL available", "INVALID_URL");
      url = await getUrl();
    }

    let offset = 0;
    try {
      const st = await fsp.stat(partPath);
      if (st.isFile()) offset = st.size;
    } catch (_e) {
      offset = 0;
    }

    // If we already have the full file by size and no checksum required, we can promote.
    if (expectedSize != null && offset > Number(expectedSize)) {
      await fsp.unlink(partPath).catch(() => {});
      offset = 0;
    }

    const reqHeaders = Object.assign({}, headers);
    if (offset > 0) reqHeaders.Range = `bytes=${offset}-`;

    let res;
    let finalUrl;
    try {
      ({ res, finalUrl } = await requestWithRedirects(url, {
        method: "GET",
        headers: reqHeaders,
        timeoutMs,
        maxRedirects: options.maxRedirects ?? 5
      }));
    } catch (err) {
      attempt += 1;
      if (attempt > maxRetries || !isRetryableError(err)) throw err;
      await sleep(backoffMs * attempt);
      continue;
    }

    try {
      const status = res.statusCode || 0;

      if (status === 403 && typeof getUrl === "function" && !refreshed403) {
        await discard(res);
        refreshed403 = true;
        url = await getUrl({ reason: "403", previousUrl: finalUrl });
        attempt += 1; // counts as an attempt but we retry immediately
        if (attempt > maxRetries + 1) throw makeHttpError("Forbidden", "FORBIDDEN", { statusCode: 403 });
        continue;
      }

      if (status === 416 && offset > 0) {
        // Range not satisfiable. If expected size matches offset, we're done; else restart.
        await discard(res);
        if (expectedSize != null && offset === Number(expectedSize)) {
          // verify below
        } else {
          await fsp.unlink(partPath).catch(() => {});
          attempt += 1;
          if (attempt > maxRetries) throw makeHttpError("Range not satisfiable", "RANGE_NOT_SATISFIABLE", { statusCode: 416 });
          await sleep(backoffMs * attempt);
          continue;
        }
      } else if (status === 200) {
        // Server ignored range or fresh download.
        if (offset > 0) {
          // restart from scratch
          await discard(res);
          await fsp.unlink(partPath).catch(() => {});
          offset = 0;
          // reissue without range by looping
          continue;
        }
      } else if (status === 206) {
        // partial content, ok
      } else if (status !== 416) {
        const err = makeHttpError(`HTTP ${status} downloading ${finalUrl}`, "HTTP_ERROR", { statusCode: status });
        await discard(res);
        attempt += 1;
        if (attempt > maxRetries || !isRetryableError(err)) throw err;
        await sleep(backoffMs * attempt);
        continue;
      }

      if (status !== 416) {
        const contentLength = toInt(res.headers["content-length"]);
        let total = null;
        let startOffset = offset;
        let append = offset > 0 && status === 206;

        if (status === 206) {
          const cr = parseContentRange(res.headers["content-range"]);
          if (cr) {
            if (cr.start !== offset) {
              // server returned different range; restart cleanly
              await discard(res);
              await fsp.unlink(partPath).catch(() => {});
              attempt += 1;
              if (attempt > maxRetries) throw makeHttpError("Content-Range mismatch", "RANGE_MISMATCH");
              await sleep(backoffMs * attempt);
              continue;
            }
            total = cr.total != null ? cr.total : (contentLength != null ? cr.start + contentLength : null);
          } else {
            total = contentLength != null ? offset + contentLength : null;
          }
        } else {
          // 200
          total = contentLength;
          append = false;
          startOffset = 0;
        }

        if (expectedSize != null && total != null && Number(expectedSize) !== Number(total)) {
          await discard(res);
          throw makeHttpError(`Expected size ${expectedSize} but server reported ${total}`, "SIZE_MISMATCH", { statusCode: status });
        }

        // Don't create/append a part file until we have a good response.
        const flags = append ? "a" : "w";
        const ws = fs.createWriteStream(partPath, { flags });
        let bytesDone = startOffset;
        let lastReported = bytesDone;
        let streamError = null;

        const counter = new Transform({
          transform(chunk, _enc, cb) {
            bytesDone += chunk.length;
            if (total != null && bytesDone > total) {
              cb(makeHttpError(`Response exceeded expected size ${total}`, "SIZE_MISMATCH"));
              return;
            }
            if (bytesDone !== lastReported) {
              lastReported = bytesDone;
              report(bytesDone, total);
            }
            cb(null, chunk);
          }
        });

        report(bytesDone, total);

        try {
          await pipeline(res, counter, ws);
        } catch (err) {
          streamError = err;
        }

        if (streamError) {
          // keep .part for resume on retryable errors; delete on corruption
          if (streamError.code === "SIZE_MISMATCH") {
            await fsp.unlink(partPath).catch(() => {});
          } else {
            // flush best-effort; file may be partial but resumable
            try { await fsyncFile(partPath); } catch (_e) {}
          }
          attempt += 1;
          if (attempt > maxRetries || !isRetryableError(streamError)) throw streamError;
          await sleep(backoffMs * attempt);
          continue;
        }

        // Ensure bytes match content-length when known
        if (total != null && bytesDone !== total) {
          await fsp.unlink(partPath).catch(() => {});
          attempt += 1;
          const err = makeHttpError(`Truncated download: got ${bytesDone} of ${total} bytes`, "TRUNCATED");
          if (attempt > maxRetries) throw err;
          await sleep(backoffMs * attempt);
          continue;
        }

        // fsync before verification/rename
        await fsyncFile(partPath);

        // Verify size
        const finalStat = await fsp.stat(partPath);
        const actualSize = finalStat.size;
        const sizeToCheck = expectedSize != null ? Number(expectedSize) : (total != null ? Number(total) : null);
        if (sizeToCheck != null && actualSize !== sizeToCheck) {
          await fsp.unlink(partPath).catch(() => {});
          throw makeHttpError(`Size verification failed: expected ${sizeToCheck}, got ${actualSize}`, "SIZE_MISMATCH");
        }

        // Verify checksum
        let actualChecksum = null;
        if (expectedChecksum) {
          if (checksumAlgorithm !== "sha256") {
            await fsp.unlink(partPath).catch(() => {});
            throw makeHttpError(`Unsupported checksum algorithm: ${checksumAlgorithm}`, "UNSUPPORTED_CHECKSUM");
          }
          actualChecksum = await computeFileSha256(partPath);
          const expectedNorm = normalizeChecksum(expectedChecksum);
          if (actualChecksum !== expectedNorm) {
            await fsp.unlink(partPath).catch(() => {});
            throw makeHttpError(`Checksum mismatch for ${destPath}`, "CHECKSUM_MISMATCH", { expectedChecksum: expectedNorm, actualChecksum });
          }
        }

        // Atomic promote
        await fsp.rename(partPath, destPath);
        await fsyncDir(dir);
        report(actualSize, sizeToCheck != null ? sizeToCheck : actualSize);
        return { path: destPath, size: actualSize, checksum: actualChecksum, url: finalUrl };
      }

      // status 416 with matching size falls through here
      if (status === 416 && expectedSize != null && offset === Number(expectedSize)) {
        await fsyncFile(partPath);
        let actualChecksum = null;
        if (expectedChecksum) {
          actualChecksum = await computeFileSha256(partPath);
          const expectedNorm = normalizeChecksum(expectedChecksum);
          if (actualChecksum !== expectedNorm) {
            await fsp.unlink(partPath).catch(() => {});
            throw makeHttpError(`Checksum mismatch for ${destPath}`, "CHECKSUM_MISMATCH", { expectedChecksum: expectedNorm, actualChecksum });
          }
        }
        const st = await fsp.stat(partPath);
        await fsp.rename(partPath, destPath);
        await fsyncDir(dir);
        report(st.size, st.size);
        return { path: destPath, size: st.size, checksum: actualChecksum, url: finalUrl || url };
      }

      throw makeHttpError(`Unhandled download state (status ${status})`, "DOWNLOAD_STATE");
    } catch (err) {
      attempt += 1;
      if (err && err.code === "CHECKSUM_MISMATCH") throw err;
      if (err && err.code === "SIZE_MISMATCH" && err.statusCode == null) throw err; // verification mismatch
      if (err && err.code === "UNSUPPORTED_CHECKSUM") throw err;
      if (err && err.code === "ABORTED") throw err;
      if (err && err.code === "INVALID_URL") throw err;
      if (err && err.code === "INVALID_DESTPATH") throw err;
      // for retryable errors, loop; else throw
      if (attempt > maxRetries || !isRetryableError(err)) throw err;
      await sleep(backoffMs * attempt);
      continue;
    }
  }
}

async function downloadMany(files, options = {}) {
  const list = Array.isArray(files) ? files : [];
  const concurrency = Math.max(1, Number(options.concurrency || process.env.BOX_DOWNLOAD_CONCURRENCY || 4));
  const perFileProgress = new Map(); // index -> {done,total}
  let lastAggregate = 0;
  let aggregateTotal = 0;
  let totalKnown = true;

  // precompute known total
  for (const f of list) {
    if (f && f.expectedSize != null) aggregateTotal += Number(f.expectedSize);
    else totalKnown = false;
  }
  if (!totalKnown) aggregateTotal = null;

  const results = new Array(list.length);
  let nextIndex = 0;
  let fatal = null;

  function emitAggregate() {
    if (typeof options.onProgress !== "function") return;
    let done = 0;
    let total = 0;
    let allKnown = true;
    for (let i = 0; i < list.length; i++) {
      const p = perFileProgress.get(i);
      if (p) {
        done += p.done;
        if (p.total != null) total += p.total;
        else allKnown = false;
      } else {
        const f = list[i];
        if (f && f.expectedSize != null) total += Number(f.expectedSize);
        else allKnown = false;
      }
    }
    // monotonic
    if (done < lastAggregate) done = lastAggregate;
    if (allKnown && total > 0 && done > total) done = total;
    if (done !== lastAggregate) {
      lastAggregate = done;
      options.onProgress({ bytesDone: done, bytesTotal: allKnown ? total : (aggregateTotal != null ? aggregateTotal : null) });
    }
  }

  async function worker() {
    while (true) {
      if (fatal) return;
      const i = nextIndex++;
      if (i >= list.length) return;
      const item = list[i];
      try {
        const res = await downloadFile(Object.assign({}, item, {
          timeoutMs: item.timeoutMs ?? options.timeoutMs,
          maxRetries: item.maxRetries ?? options.maxRetries,
          backoffMs: item.backoffMs ?? options.backoffMs,
          signal: options.signal,
          onProgress: ({ bytesDone, bytesTotal }) => {
            perFileProgress.set(i, { done: bytesDone, total: bytesTotal });
            emitAggregate();
            if (typeof options.onFileProgress === "function") {
              options.onFileProgress({ index: i, file: item, bytesDone, bytesTotal });
            }
          }
        }));
        perFileProgress.set(i, { done: res.size, total: res.size });
        emitAggregate();
        results[i] = { status: "fulfilled", value: res };
      } catch (err) {
        results[i] = { status: "rejected", reason: err };
        if (options.stopOnError !== false) {
          fatal = err;
          return;
        }
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, list.length || 1) }, () => worker());
  await Promise.all(workers);

  if (fatal) throw fatal;

  const firstRejected = results.find((r) => r && r.status === "rejected");
  if (firstRejected) throw firstRejected.reason;

  return results.map((r) => (r ? r.value : null));
}

module.exports = {
  downloadFile,
  downloadMany,
  parseContentRange,
  computeFileSha256
};

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const fsp = fs.promises;
const path = require("path");
const os = require("os");
const http = require("http");
const crypto = require("crypto");

const { downloadFile, downloadMany } = require("../services/downloader");

function sha256(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

async function makeTmp() {
  return fsp.mkdtemp(path.join(os.tmpdir(), "sv-dl-"));
}

function startServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        server,
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(r))
      });
    });
  });
}

test("downloadFile downloads and verifies size+checksum", async () => {
  const dir = await makeTmp();
  const body = Buffer.from("hello world\n".repeat(1000));
  const srv = await startServer((req, res) => {
    res.statusCode = 200;
    res.setHeader("Content-Length", body.length);
    res.end(body);
  });
  try {
    const dest = path.join(dir, "a.bin");
    const res = await downloadFile({
      url: srv.url + "/a.bin",
      destPath: dest,
      expectedSize: body.length,
      expectedChecksum: sha256(body),
      maxRetries: 1
    });
    assert.equal(res.size, body.length);
    const got = await fsp.readFile(dest);
    assert.deepEqual(got, body);
    assert.equal(fs.existsSync(dest + ".part"), false);
  } finally {
    await srv.close();
  }
});

test("downloadFile resumes from .part using Range", async () => {
  const dir = await makeTmp();
  const body = Buffer.from("abcdefghijklmnopqrstuvwxyz0123456789".repeat(2000));
  let rangeSeen = null;
  const srv = await startServer((req, res) => {
    const range = req.headers.range;
    if (!range) {
      // send first half only then destroy
      const half = Buffer.from(body.subarray(0, Math.floor(body.length / 2)));
      res.statusCode = 200;
      res.setHeader("Content-Length", body.length);
      res.write(half);
      setTimeout(() => res.destroy(), 10);
      return;
    }
    rangeSeen = range;
    const m = /^bytes=(\d+)-$/.exec(range);
    const start = Number(m[1]);
    const rest = Buffer.from(body.subarray(start));
    res.statusCode = 206;
    res.setHeader("Content-Range", `bytes ${start}-${body.length - 1}/${body.length}`);
    res.setHeader("Content-Length", rest.length);
    res.end(rest);
  });
  try {
    const dest = path.join(dir, "b.bin");
    await assert.rejects(() => downloadFile({
      url: srv.url + "/b.bin",
      destPath: dest,
      expectedSize: body.length,
      expectedChecksum: sha256(body),
      maxRetries: 0
    }));
    // part should exist (partial)
    assert.equal(fs.existsSync(dest), false);
    assert.equal(fs.existsSync(dest + ".part"), true);

    const res = await downloadFile({
      url: srv.url + "/b.bin",
      destPath: dest,
      expectedSize: body.length,
      expectedChecksum: sha256(body),
      maxRetries: 2
    });
    assert.equal(rangeSeen != null, true);
    assert.equal(res.size, body.length);
    const got = await fsp.readFile(dest);
    assert.deepEqual(got, body);
    assert.equal(fs.existsSync(dest + ".part"), false);
  } finally {
    await srv.close();
  }
});

test("checksum mismatch does not promote file", async () => {
  const dir = await makeTmp();
  const body = Buffer.from("corrupted? no just wrong checksum");
  const srv = await startServer((_req, res) => {
    res.statusCode = 200;
    res.setHeader("Content-Length", body.length);
    res.end(body);
  });
  try {
    const dest = path.join(dir, "c.bin");
    await assert.rejects(() => downloadFile({
      url: srv.url + "/c.bin",
      destPath: dest,
      expectedSize: body.length,
      expectedChecksum: "0".repeat(64),
      maxRetries: 0
    }), (err) => err.code === "CHECKSUM_MISMATCH");
    assert.equal(fs.existsSync(dest), false);
    assert.equal(fs.existsSync(dest + ".part"), false);
  } finally {
    await srv.close();
  }
});

test("redirect (302) is followed", async () => {
  const dir = await makeTmp();
  const body = Buffer.from("redirected-body");
  const srv = await startServer((req, res) => {
    if (req.url === "/start") {
      res.statusCode = 302;
      res.setHeader("Location", "/final");
      res.end();
      return;
    }
    res.statusCode = 200;
    res.setHeader("Content-Length", body.length);
    res.end(body);
  });
  try {
    const dest = path.join(dir, "r.bin");
    const res = await downloadFile({ url: srv.url + "/start", destPath: dest, expectedSize: body.length, maxRetries: 1 });
    assert.equal(res.size, body.length);
    assert.deepEqual(await fsp.readFile(dest), body);
  } finally {
    await srv.close();
  }
});

test("500 then retry succeeds", async () => {
  const dir = await makeTmp();
  const body = Buffer.from("ok-after-retry");
  let hits = 0;
  const srv = await startServer((_req, res) => {
    hits++;
    if (hits === 1) {
      res.statusCode = 500;
      res.end("fail");
      return;
    }
    res.statusCode = 200;
    res.setHeader("Content-Length", body.length);
    res.end(body);
  });
  try {
    const dest = path.join(dir, "retry.bin");
    const res = await downloadFile({ url: srv.url + "/x", destPath: dest, expectedSize: body.length, maxRetries: 2, backoffMs: 1 });
    assert.equal(res.size, body.length);
    assert.equal(hits >= 2, true);
    assert.deepEqual(await fsp.readFile(dest), body);
  } finally {
    await srv.close();
  }
});

test("connection drop then resume continues from .part", async () => {
  const dir = await makeTmp();
  const body = Buffer.from("DROP-RESUME-".repeat(3000));
  let sawRange = false;
  const srv = await startServer((req, res) => {
    const range = req.headers.range;
    if (!range) {
      const first = Buffer.from(body.subarray(0, 1000));
      res.statusCode = 200;
      res.setHeader("Content-Length", body.length);
      res.write(first);
      setTimeout(() => res.destroy(), 10);
      return;
    }
    sawRange = true;
    const start = Number((/^bytes=(\d+)-$/.exec(range) || [])[1]);
    const rest = Buffer.from(body.subarray(start));
    res.statusCode = 206;
    res.setHeader("Content-Range", `bytes ${start}-${body.length - 1}/${body.length}`);
    res.setHeader("Content-Length", rest.length);
    res.end(rest);
  });
  try {
    const dest = path.join(dir, "drop.bin");
    await assert.rejects(() => downloadFile({
      url: srv.url + "/drop.bin", destPath: dest, expectedSize: body.length, expectedChecksum: sha256(body), maxRetries: 0
    }));
    assert.equal(fs.existsSync(dest + ".part"), true);
    const res = await downloadFile({
      url: srv.url + "/drop.bin", destPath: dest, expectedSize: body.length, expectedChecksum: sha256(body), maxRetries: 2, backoffMs: 1
    });
    assert.equal(sawRange, true);
    assert.deepEqual(await fsp.readFile(dest), body);
    assert.equal(res.size, body.length);
  } finally {
    await srv.close();
  }
});

test("404 is handled as error (no hang)", async () => {
  const dir = await makeTmp();
  const srv = await startServer((_req, res) => {
    res.statusCode = 404;
    res.end("nope");
  });
  try {
    const dest = path.join(dir, "d.bin");
    await assert.rejects(() => downloadFile({
      url: srv.url + "/missing",
      destPath: dest,
      maxRetries: 1,
      backoffMs: 1,
      timeoutMs: 1000
    }), (err) => err.statusCode === 404);
    assert.equal(fs.existsSync(dest), false);
  } finally {
    await srv.close();
  }
});

test("403 triggers one URL refresh via getUrl", async () => {
  const dir = await makeTmp();
  const body = Buffer.from("fresh-content");
  let hits = 0;
  const srv = await startServer((req, res) => {
    hits++;
    if (req.url.includes("stale")) {
      res.statusCode = 403;
      res.end("forbidden");
      return;
    }
    res.statusCode = 200;
    res.setHeader("Content-Length", body.length);
    res.end(body);
  });
  try {
    const dest = path.join(dir, "e.bin");
    let refreshed = 0;
    const res = await downloadFile({
      url: srv.url + "/stale",
      getUrl: async () => { refreshed++; return srv.url + "/fresh"; },
      destPath: dest,
      expectedSize: body.length,
      maxRetries: 2,
      backoffMs: 1
    });
    assert.equal(refreshed, 1);
    assert.equal((await fsp.readFile(dest)).toString(), "fresh-content");
    assert.equal(res.size, body.length);
  } finally {
    await srv.close();
  }
});

test("downloadMany runs with bounded concurrency and aggregates progress", async () => {
  const dir = await makeTmp();
  const bodyA = Buffer.from("A".repeat(1000));
  const bodyB = Buffer.from("B".repeat(2000));
  let inFlight = 0;
  let maxInFlight = 0;
  const srv = await startServer(async (req, res) => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 30));
    const body = req.url.includes("a") ? bodyA : bodyB;
    res.statusCode = 200;
    res.setHeader("Content-Length", body.length);
    res.end(body);
    inFlight--;
  });
  try {
    const progress = [];
    const results = await downloadMany([
      { url: srv.url + "/a", destPath: path.join(dir, "a.bin"), expectedSize: bodyA.length },
      { url: srv.url + "/b1", destPath: path.join(dir, "b1.bin"), expectedSize: bodyB.length },
      { url: srv.url + "/b2", destPath: path.join(dir, "b2.bin"), expectedSize: bodyB.length }
    ], {
      concurrency: 2,
      maxRetries: 1,
      backoffMs: 1,
      onProgress: (p) => progress.push(p.bytesDone)
    });
    assert.equal(results.length, 3);
    assert.ok(maxInFlight <= 2);
    // monotonic
    for (let i = 1; i < progress.length; i++) assert.ok(progress[i] >= progress[i - 1]);
    assert.equal(progress[progress.length - 1], bodyA.length + bodyB.length + bodyB.length);
  } finally {
    await srv.close();
  }
});

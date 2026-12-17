const test = require("node:test");
const assert = require("node:assert/strict");

const { waitForNetworkReady, makeError } = require("../services/networkReady");

function baseOptions(overrides = {}) {
  return Object.assign({
    timeoutMs: 50,
    pollMs: 1,
    healthUrl: "https://admin.example.com/_health",
    config: { admin_api_base_url: "https://admin.example.com/api/", box_device_token: "tok" },
    exec: async (cmd, args) => {
      if (cmd === "ip" && args[0] === "-4") return { stdout: "inet 192.168.1.20/24 brd ...\n" };
      if (cmd === "ip" && args[0] === "route") return { stdout: "default via 192.168.1.1 dev wlan0\n" };
      if (cmd === "timedatectl") return { stdout: "yes\n" };
      return { stdout: "" };
    },
    lookup: async () => ({ address: "1.2.3.4" }),
    request: async () => ({ statusCode: 200, body: "ok" }),
    sleep: async () => {}
  }, overrides);
}

test("waitForNetworkReady passes when link/route/dns/clock/health are ok", async () => {
  const res = await waitForNetworkReady(baseOptions());
  assert.equal(res.ok, true);
});

test("no DNS fails with clear error", async () => {
  await assert.rejects(() => waitForNetworkReady(baseOptions({
    lookup: async () => { const e = new Error("nope"); e.code = "ENOTFOUND"; throw e; }
  })), (err) => err.code === "DNS_FAILED" && /DNS/.test(err.message));
});

test("no route fails with clear error", async () => {
  await assert.rejects(() => waitForNetworkReady(baseOptions({
    exec: async (cmd, args) => {
      if (cmd === "ip" && args[0] === "-4") return { stdout: "inet 192.168.1.20/24 brd ...\n" };
      if (cmd === "ip" && args[0] === "route") return { stdout: "" };
      if (cmd === "sh") return { stdout: "" };
      if (cmd === "timedatectl") return { stdout: "yes\n" };
      return { stdout: "" };
    }
  })), (err) => err.code === "NO_ROUTE");
});

test("clock skew fails with clear error", async () => {
  await assert.rejects(() => waitForNetworkReady(baseOptions({
    exec: async (cmd, args) => {
      if (cmd === "ip" && args[0] === "-4") return { stdout: "inet 192.168.1.20/24 brd ...\n" };
      if (cmd === "ip" && args[0] === "route") return { stdout: "default via 192.168.1.1 dev wlan0\n" };
      if (cmd === "timedatectl") return { stdout: "no\n" };
      return { stdout: "" };
    },
    now: () => Date.UTC(2010, 0, 1)
  })), (err) => err.code === "CLOCK_SKEW");
});

test("TLS/clock health error is classified as CLOCK_SKEW", async () => {
  await assert.rejects(() => waitForNetworkReady(baseOptions({
    request: async () => { throw new Error("certificate has expired"); }
  })), (err) => err.code === "CLOCK_SKEW");
});

test("missing DHCP/link fails clearly", async () => {
  await assert.rejects(() => waitForNetworkReady(baseOptions({
    exec: async (cmd, args) => {
      if (cmd === "ip" && args[0] === "-4") return { stdout: "" };
      if (cmd === "sh") return { stdout: "" };
      return { stdout: "" };
    }
  })), (err) => err.code === "NO_DHCP");
});

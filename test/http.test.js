import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

async function waitHealth(base, ms = 8000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const res = await fetch(`${base}/health`);
      if (res.ok) return;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error("server did not become healthy");
}

function startServer(env) {
  const child = spawn(process.execPath, ["src/index.js"], {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const logs = [];
  child.stdout.on("data", (d) => logs.push(String(d)));
  child.stderr.on("data", (d) => logs.push(String(d)));
  return {
    child,
    logs,
    async stop() {
      child.kill("SIGTERM");
      await new Promise((r) => {
        const t = setTimeout(() => {
          child.kill("SIGKILL");
          r();
        }, 2000);
        child.on("exit", () => {
          clearTimeout(t);
          r();
        });
      });
    },
  };
}

test("ADMIN_TOKEN leaves /app.js public and protects /api", async () => {
  const port = 19000 + Math.floor(Math.random() * 400);
  const dataDir = mkdtempSync(join(tmpdir(), "broccoli-http-"));
  const srv = startServer({
    PORT: String(port),
    DATA_DIR: dataDir,
    TRADING_MODE: "paper",
    ADMIN_TOKEN: "audit-token",
    JITO_ENABLED: "false",
  });
  const base = `http://127.0.0.1:${port}`;
  try {
    await waitHealth(base);
    const appJs = await fetch(`${base}/app.js`);
    assert.equal(appJs.status, 200);
    const body = await appJs.text();
    assert.match(body, /function api\(/);

    const html = await fetch(`${base}/`);
    assert.equal(html.status, 200);

    const denied = await fetch(`${base}/api/state`);
    assert.equal(denied.status, 401);

    const ok = await fetch(`${base}/api/state`, { headers: { "x-admin-token": "audit-token" } });
    assert.equal(ok.status, 200);
    const state = await ok.json();
    assert.equal(state.settings.jitoEnabled, false);
    assert.equal(state.wallet.mode, "paper");
  } finally {
    await srv.stop();
  }
});

test("live without PRIVATE_KEY exits even if public RPC is allowed", async () => {
  const port = 19600 + Math.floor(Math.random() * 200);
  const dataDir = mkdtempSync(join(tmpdir(), "broccoli-http-"));
  const srv = startServer({
    PORT: String(port),
    DATA_DIR: dataDir,
    TRADING_MODE: "live",
    ALLOW_PUBLIC_RPC: "1",
    PRIVATE_KEY: "",
  });
  try {
    const code = await new Promise((resolve) => {
      const t = setTimeout(() => resolve("timeout"), 5000);
      srv.child.on("exit", (c) => {
        clearTimeout(t);
        resolve(c);
      });
    });
    assert.equal(code, 1);
    const log = srv.logs.join("");
    assert.match(log, /PRIVATE_KEY/);
  } finally {
    await srv.stop();
  }
});

test("live + public RPC exits before listen", async () => {
  const port = 19800 + Math.floor(Math.random() * 200);
  const dataDir = mkdtempSync(join(tmpdir(), "broccoli-http-"));
  const srv = startServer({
    PORT: String(port),
    DATA_DIR: dataDir,
    TRADING_MODE: "live",
    RPC_URL: "https://api.mainnet-beta.solana.com",
  });
  try {
    const code = await new Promise((resolve) => {
      const t = setTimeout(() => resolve("timeout"), 5000);
      srv.child.on("exit", (c) => {
        clearTimeout(t);
        resolve(c);
      });
    });
    assert.equal(code, 1);
    assert.match(srv.logs.join(""), /public RPC/i);
  } finally {
    await srv.stop();
  }
});

test("paper simulate lands a quote, not a fake fill", async () => {
  const port = 19400 + Math.floor(Math.random() * 400);
  const dataDir = mkdtempSync(join(tmpdir(), "broccoli-http-"));
  const srv = startServer({
    PORT: String(port),
    DATA_DIR: dataDir,
    TRADING_MODE: "paper",
  });
  const base = `http://127.0.0.1:${port}`;
  try {
    await waitHealth(base);
    const sniper = await fetch(`${base}/api/snipers`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "ca",
        name: "Demo CA",
        accounts: ["demo_kol"],
        buySol: 0.05,
        buySameOnce: false,
      }),
    });
    assert.equal(sniper.status, 200);
    const sim = await fetch(`${base}/api/simulate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        username: "demo_kol",
        text: "sending EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
      }),
    });
    assert.equal(sim.status, 200);
    const state = await (await fetch(`${base}/api/state`)).json();
    assert.ok(state.trades.length >= 1);
    assert.equal(state.trades[0].status, "paper-quoted");
    assert.notEqual(state.trades[0].status, "filled");
  } finally {
    await srv.stop();
  }
});

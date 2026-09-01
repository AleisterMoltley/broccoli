import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

async function waitHealth(base, ms = 8000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const res = await fetch(`${base}/health`);
      if (res.ok) return await res.json();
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
      if (child.exitCode != null) return;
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

async function json(base, path, opts = {}) {
  const res = await fetch(`${base}${path}`, {
    ...opts,
    headers: { "content-type": "application/json", ...(opts.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

test("full paper API path: sniper, ingest, simulate, persist, sell, rejects", async () => {
  const port = 19100 + Math.floor(Math.random() * 400);
  const dataDir = mkdtempSync(join(tmpdir(), "broccoli-e2e-"));
  const srv = startServer({
    PORT: String(port),
    DATA_DIR: dataDir,
    TRADING_MODE: "paper",
    EXIT_MS: "400",
    JITO_ENABLED: "false",
  });
  const base = `http://127.0.0.1:${port}`;
  try {
    const health = await waitHealth(base);
    assert.equal(health.ok, true);
    assert.equal(health.mode, "paper");
    assert.equal(health.wallet, false);

    const ui = await fetch(`${base}/app.js`);
    assert.equal(ui.status, 200);

    const badSniper = await json(base, "/api/snipers", {
      method: "POST",
      body: JSON.stringify({ type: "ca", accounts: [] }),
    });
    assert.equal(badSniper.status, 400);

    const sniper = await json(base, "/api/snipers", {
      method: "POST",
      body: JSON.stringify({
        type: "ca",
        name: "e2e",
        accounts: ["demo_kol"],
        buySol: 0.05,
        buySameOnce: true,
        timeoutSec: 0,
        tpPct: 0,
        slPct: 0,
      }),
    });
    assert.equal(sniper.status, 200);
    assert.equal(sniper.body.type, "ca");

    const solMint = await json(base, "/api/buy", {
      method: "POST",
      body: JSON.stringify({ mint: "So11111111111111111111111111111111111111112" }),
    });
    assert.equal(solMint.status, 400);

    const ingest = await json(base, "/api/ingest", {
      method: "POST",
      body: JSON.stringify({
        username: "demo_kol",
        type: "tweet",
        text: `sending https://pump.fun/coin/${WIF}`,
        id: "e2e-1",
      }),
    });
    assert.equal(ingest.status, 200);
    assert.equal(ingest.body.ok, true);

    let state = (await json(base, "/api/state")).body;
    assert.ok(state.trades.length >= 1);
    assert.equal(state.trades[0].status, "paper-quoted");
    assert.notEqual(state.trades[0].status, "filled");
    assert.ok(state.positions.length >= 1);
    assert.equal(state.stats.dailySpentSol, 0);

    const dup = await json(base, "/api/ingest", {
      method: "POST",
      body: JSON.stringify({
        username: "demo_kol",
        type: "tweet",
        text: `again ${WIF}`,
        id: "e2e-2",
      }),
    });
    assert.equal(dup.status, 200);
    state = (await json(base, "/api/state")).body;
    const skipped = state.trades.find((t) => t.reason === "already-bought");
    assert.ok(skipped, "buySameOnce should skip second CA");

    const wrongAccount = await json(base, "/api/ingest", {
      method: "POST",
      body: JSON.stringify({
        username: "not_watched",
        text: `sending ${BONK}`,
        id: "e2e-3",
      }),
    });
    assert.equal(wrongAccount.status, 200);
    state = (await json(base, "/api/state")).body;
    assert.equal(state.trades.some((t) => t.mint === BONK), false);

    const noPos = await json(base, "/api/sell", {
      method: "POST",
      body: JSON.stringify({ mint: BONK, percent: 100 }),
    });
    assert.equal(noPos.status, 400);

    const sold = await json(base, "/api/sell", {
      method: "POST",
      body: JSON.stringify({ mint: WIF, percent: 100 }),
    });
    assert.equal(sold.status, 200);
    assert.equal(sold.body.status, "paper-sold");
    state = (await json(base, "/api/state")).body;
    assert.equal(state.positions.length, 0);

    const settings = await json(base, "/api/settings", {
      method: "POST",
      body: JSON.stringify({ jitoEnabled: false, buySol: 0.02 }),
    });
    assert.equal(settings.status, 200);
    assert.equal(settings.body.jitoEnabled, false);
    assert.equal(settings.body.buySol, 0.02);

    await srv.stop();

    const raw = JSON.parse(readFileSync(join(dataDir, "state.json"), "utf8"));
    assert.equal(raw.settings.jitoEnabled, false);
    assert.equal(raw.settings.buySol, 0.02);
    assert.ok(raw.snipers.some((s) => s.name === "e2e"));

    const srv2 = startServer({
      PORT: String(port),
      DATA_DIR: dataDir,
      TRADING_MODE: "paper",
    });
    try {
      await waitHealth(base);
      const again = (await json(base, "/api/state")).body;
      assert.equal(again.settings.jitoEnabled, false);
      assert.equal(again.snipers[0].name, "e2e");
    } finally {
      await srv2.stop();
    }
  } finally {
    await srv.stop();
  }
});

test("keyword sniper without CA does not buy; with mint it does", async () => {
  const port = 19300 + Math.floor(Math.random() * 300);
  const dataDir = mkdtempSync(join(tmpdir(), "broccoli-e2e-"));
  const srv = startServer({
    PORT: String(port),
    DATA_DIR: dataDir,
    TRADING_MODE: "paper",
  });
  const base = `http://127.0.0.1:${port}`;
  try {
    await waitHealth(base);
    const created = await json(base, "/api/snipers", {
      method: "POST",
      body: JSON.stringify({
        type: "keyword",
        accounts: ["kol"],
        keywords: ["launch"],
        mint: WIF,
        buySameOnce: false,
      }),
    });
    assert.equal(created.status, 200);
    const hit = await json(base, "/api/ingest", {
      method: "POST",
      body: JSON.stringify({ username: "kol", text: "launch now", id: "kw-1" }),
    });
    assert.equal(hit.status, 200);
    const state = (await json(base, "/api/state")).body;
    assert.ok(state.trades.some((t) => t.mint === WIF && t.status === "paper-quoted"));
  } finally {
    await srv.stop();
  }
});

test("discover, search, ohlcv, watchlist, follow, thesis", async () => {
  const port = 19500 + Math.floor(Math.random() * 300);
  const dataDir = mkdtempSync(join(tmpdir(), "broccoli-e2e-"));
  const srv = startServer({
    PORT: String(port),
    DATA_DIR: dataDir,
    TRADING_MODE: "paper",
  });
  const base = `http://127.0.0.1:${port}`;
  try {
    await waitHealth(base);
    const disc = await json(base, "/api/discover");
    assert.equal(disc.status, 200);
    assert.ok(Array.isArray(disc.body.trending));

    const search = await json(base, "/api/search?q=WIF");
    assert.equal(search.status, 200);
    assert.ok(search.body.results.length >= 1);
    assert.ok(search.body.results.some((t) => t.mint === WIF || (t.symbol || "").toUpperCase().includes("WIF")));

    const ohlcv = await json(base, `/api/token/${WIF}/ohlcv`);
    assert.equal(ohlcv.status, 200);
    assert.ok(Array.isArray(ohlcv.body.bars));
    assert.ok(ohlcv.body.bars.length > 10);
    assert.ok(ohlcv.body.card.pairAddress);

    const watch = await json(base, "/api/watchlist", {
      method: "POST",
      body: JSON.stringify({ mint: WIF }),
    });
    assert.equal(watch.status, 200);

    const thesis = await json(base, "/api/thesis", {
      method: "POST",
      body: JSON.stringify({ mint: WIF, text: "testing thesis on the chart" }),
    });
    assert.equal(thesis.status, 200);

    const follow = await json(base, "/api/follow", {
      method: "POST",
      body: JSON.stringify({ username: "@Ansem" }),
    });
    assert.equal(follow.status, 200);
    assert.equal(follow.body.type, "ca");
    assert.deepEqual(follow.body.accounts, ["ansem"]);

    const html = await fetch(base + "/");
    const page = await html.text();
    assert.equal(html.status, 200);
    assert.match(page, /Broccoli/);
    assert.match(page, /Discover/);
    assert.doesNotMatch(page, /Aktive Tasks|Einstellungen|Sniper-Typen/);
  } finally {
    await srv.stop();
  }
});

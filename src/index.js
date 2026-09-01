import express from "express";
import { createServer } from "http";
import { WebSocketServer } from "ws";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { config, SNIPER_TYPES, ACTIVITY_TYPES } from "./config.js";
import { createStore } from "./store.js";
import { loadKeypair } from "./wallet.js";
import { getSolBalance, fetchDex, readPumpCurve, startBlockhashLoop, isWeakRpc } from "./solana.js";
import { createTwitterPoller, normalizeIngest } from "./twitter.js";
import { createEngine } from "./engine.js";
import { extractTweetId, isValidMint, normalizeHandle } from "./ca.js";
import { fetchTrending, fetchTokenCard, fetchOhlcv, searchTokens } from "./market.js";
import { buildFeed, buildLeaderboard, markersForMint } from "./social.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

if (config.tradingMode === "live" && isWeakRpc(config.rpcUrl) && !process.env.ALLOW_PUBLIC_RPC) {
  console.error("[snipe] LIVE refuses public RPC. Set RPC_URL or HELIUS_API_KEY (override: ALLOW_PUBLIC_RPC=1).");
  process.exit(1);
}

const store = createStore(config.dataDir);

let keypair = null;
try {
  keypair = loadKeypair(config.privateKey);
} catch (err) {
  console.error("[wallet]", err.message);
  if (config.tradingMode === "live") {
    console.error("[wallet] live mode requires a valid PRIVATE_KEY — refusing to start");
    process.exit(1);
  }
}
if (config.tradingMode === "live" && !keypair) {
  console.error("[wallet] live mode requires PRIVATE_KEY — refusing to start");
  process.exit(1);
}

const clients = new Set();
function broadcast(msg) {
  const raw = JSON.stringify(msg);
  for (const ws of clients) {
    if (ws.readyState === 1) ws.send(raw);
  }
}

const twitter = createTwitterPoller({
  config,
  onTweets: async (tweets) => {
    for (const t of tweets) await engine.processEvent(t);
  },
});

const engine = createEngine({ store, twitter, keypair, broadcast });

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    mode: config.tradingMode,
    twitter: twitter.hasProvider(),
    wallet: Boolean(keypair),
    snipers: store.listSnipers().filter((s) => s.enabled !== false).length,
    uptime: process.uptime(),
  });
});

// UI assets must stay public: <script src="/app.js"> cannot send x-admin-token.
app.use(express.static(join(__dirname, "public")));

app.use((req, res, next) => {
  if (!config.adminToken) return next();
  const token = req.headers["x-admin-token"] || req.query.token;
  if (token !== config.adminToken) return res.status(401).json({ error: "unauthorized" });
  next();
});

function publicWallet() {
  return keypair ? keypair.publicKey.toBase58() : null;
}

async function walletPayload() {
  const pubkey = publicWallet();
  let sol = null;
  if (pubkey) {
    try {
      sol = await getSolBalance(pubkey);
    } catch (err) {
      sol = null;
      console.warn("[rpc]", err.message);
    }
  }
  return {
    pubkey,
    sol,
    mode: config.tradingMode,
    rpc: config.rpcUrl.replace(/api-key=[^&]+/i, "api-key=***"),
  };
}

app.get("/api/state", async (_req, res) => {
  try {
    const wallet = await walletPayload();
    res.json({
      wallet,
      types: SNIPER_TYPES,
      activityTypes: ACTIVITY_TYPES,
      settings: {
        ...store.getSettings(),
        maxBuySol: config.maxBuySol,
        dailyMaxSol: config.dailyMaxSol,
        tradingMode: config.tradingMode,
      },
      snipers: store.listSnipers(),
      events: store.listEvents(60),
      trades: store.listTrades(60),
      positions: store.listPositions(),
      stats: store.stats(),
      twitter: {
        provider: twitter.hasProvider() ? (config.twitterapiIoKey ? "twitterapi.io" : "twitter-v2") : "ingest-only",
        error: twitter.lastError.value,
        stats: twitter.stats,
        watching: engine.watched(),
      },
      feed: buildFeed({ events: store.listEvents(80), trades: store.listTrades(80), limit: 80 }),
      leaderboard: buildLeaderboard({
        trades: store.listTrades(200),
        positions: store.listPositions(),
        snipers: store.listSnipers(),
      }),
      watchlist: store.listWatchlist(),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/settings", (req, res) => {
  const allowed = ["buySol", "slippageBps", "priorityFeeSol", "jitoTipSol", "jitoEnabled", "discordWebhook", "buySameOnceDefault"];
  const patch = {};
  for (const k of allowed) if (k in req.body) patch[k] = req.body[k];
  res.json(store.patchSettings(patch));
});

app.post("/api/snipers", (req, res) => {
  try {
    const body = sanitizeSniper(req.body);
    if (!SNIPER_TYPES.some((t) => t.id === body.type)) {
      return res.status(400).json({ error: "unknown sniper type" });
    }
    if (!body.accounts?.length) return res.status(400).json({ error: "watch at least one X account" });
    if (body.type === "keyword" && !body.keywords?.length) return res.status(400).json({ error: "keywords required" });
    if (body.type === "image" && !body.imageUrl && !body.mint) {
      return res.status(400).json({ error: "image URL or mint required" });
    }
    if (body.type === "interaction" && !body.targetUser) return res.status(400).json({ error: "target user required" });
    if (body.type === "post_interaction" && !body.postId) return res.status(400).json({ error: "post URL/id required" });
    const sniper = store.addSniper(body);
    broadcast({ type: "snipers", payload: store.listSnipers() });
    res.json(sniper);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.patch("/api/snipers/:id", (req, res) => {
  const sniper = store.updateSniper(req.params.id, sanitizeSniper(req.body, true));
  if (!sniper) return res.status(404).json({ error: "not found" });
  broadcast({ type: "snipers", payload: store.listSnipers() });
  res.json(sniper);
});

app.delete("/api/snipers/:id", (req, res) => {
  const ok = store.deleteSniper(req.params.id);
  if (!ok) return res.status(404).json({ error: "not found" });
  broadcast({ type: "snipers", payload: store.listSnipers() });
  res.json({ ok: true });
});

app.post("/api/ingest", async (req, res) => {
  try {
    const event = twitter.ingest(req.body);
    if (!event) return res.json({ ok: true, duplicate: true });
    await engine.processEvent(event);
    res.json({ ok: true, event });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/simulate", async (req, res) => {
  try {
    const username = normalizeHandle(req.body.username || "demo_kol");
    const text = req.body.text || `launching now ${req.body.mint || "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm"}`;
    const event = twitter.ingest({
      id: `sim-${Date.now()}`,
      type: req.body.type || "tweet",
      username,
      text,
      mint: req.body.mint || "",
      inReplyTo: req.body.inReplyTo || "",
      inReplyToUser: req.body.inReplyToUser || "",
      quotedId: req.body.quotedId || "",
      media: req.body.media || (req.body.imageUrl ? [{ url: req.body.imageUrl }] : []),
      imageUrl: req.body.imageUrl || "",
      mentions: req.body.mentions || [],
    });
    if (event) await engine.processEvent(event);
    res.json({ ok: true, event });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/buy", async (req, res) => {
  try {
    const mint = req.body.mint;
    if (!isValidMint(mint)) return res.status(400).json({ error: "invalid mint" });
    const sniper = {
      id: "manual",
      type: "ca",
      buySol: Number(req.body.buySol || store.getSettings().buySol || config.buySol),
      slippageBps: Number(req.body.slippageBps || 0),
      buySameOnce: false,
      enabled: true,
    };
    const trade = await engine.runJob({
      sniper,
      event: { username: "manual", id: "manual", type: "tweet", text: mint },
      mint,
      manual: true,
    });
    res.json(trade);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/sell", async (req, res) => {
  try {
    const trade = await engine.sellPosition(req.body.mint, Number(req.body.percent || 100));
    res.json(trade);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/token/:mint", async (req, res) => {
  try {
    if (!isValidMint(req.params.mint) && req.params.mint.length < 32) {
      return res.status(400).json({ error: "invalid mint" });
    }
    const [dex, curve, card] = await Promise.all([
      fetchDex(req.params.mint),
      readPumpCurve(req.params.mint),
      fetchTokenCard(req.params.mint),
    ]);
    res.json({
      dex,
      curve,
      card,
      theses: store.listTheses(req.params.mint),
      markers: markersForMint(store.listTrades(200), req.params.mint),
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/token/:mint/ohlcv", async (req, res) => {
  try {
    const data = await fetchOhlcv(req.params.mint);
    data.markers = markersForMint(store.listTrades(200), req.params.mint);
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/discover", async (_req, res) => {
  try {
    const trending = await fetchTrending(12);
    res.json({ trending, watchlist: store.listWatchlist() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/search", async (req, res) => {
  try {
    const q = String(req.query.q || "");
    res.json({ q, results: await searchTokens(q, 12) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/watchlist", (req, res) => {
  try {
    const mint = req.body.mint;
    if (!isValidMint(mint)) return res.status(400).json({ error: "invalid mint" });
    res.json(store.addWatch(mint));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete("/api/watchlist/:mint", (req, res) => {
  const ok = store.removeWatch(req.params.mint);
  if (!ok) return res.status(404).json({ error: "not found" });
  res.json({ ok: true });
});

app.post("/api/thesis", (req, res) => {
  try {
    const mint = req.body.mint;
    if (!isValidMint(mint)) return res.status(400).json({ error: "invalid mint" });
    const row = store.addThesis({
      mint,
      text: req.body.text,
      username: req.body.username || "you",
    });
    broadcast({ type: "thesis", payload: row });
    res.json(row);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/follow", (req, res) => {
  try {
    const handle = normalizeHandle(req.body.username || req.body.handle || "");
    if (!handle) return res.status(400).json({ error: "username required" });
    const existing = store.listSnipers().find(
      (s) => s.type === "ca" && s.enabled !== false && (s.accounts || []).includes(handle)
    );
    if (existing) return res.json(existing);
    const sniper = store.addSniper({
      type: "ca",
      name: `@${handle}`,
      accounts: [handle],
      buySol: store.getSettings().buySol,
      buySameOnce: true,
    });
    broadcast({ type: "snipers", payload: store.listSnipers() });
    res.json(sniper);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

function sanitizeSniper(body, partial = false) {
  if (!body || typeof body !== "object") throw new Error("invalid body");
  const out = {};
  if (!partial) {
    if (!body.type) throw new Error("type required");
    out.type = body.type;
  }
  if ("name" in body) out.name = String(body.name || "").slice(0, 80);
  if ("accounts" in body) {
    out.accounts = (Array.isArray(body.accounts) ? body.accounts : String(body.accounts).split(/[\s,]+/))
      .map(normalizeHandle)
      .filter(Boolean)
      .slice(0, 40);
  }
  if ("keywords" in body) {
    out.keywords = (Array.isArray(body.keywords) ? body.keywords : String(body.keywords).split(/[\n,]+/))
      .map((k) => String(k).trim())
      .filter(Boolean)
      .slice(0, 40);
  }
  if ("matchMode" in body) out.matchMode = body.matchMode === "exact" ? "exact" : "partial";
  if ("imageUrl" in body) out.imageUrl = String(body.imageUrl || "").slice(0, 500);
  if ("targetUser" in body) out.targetUser = normalizeHandle(body.targetUser);
  if ("postUrl" in body) out.postUrl = String(body.postUrl || "").slice(0, 300);
  if ("postId" in body || "postUrl" in body) {
    out.postId = extractTweetId(body.postId || body.postUrl || "") || String(body.postId || "");
  }
  if ("activityTypes" in body) {
    const allow = new Set(ACTIVITY_TYPES);
    out.activityTypes = (body.activityTypes || []).filter((t) => allow.has(t));
  }
  if ("mint" in body) out.mint = body.mint && isValidMint(body.mint) ? body.mint : "";
  if ("buySol" in body) out.buySol = Math.max(0, Number(body.buySol) || 0);
  if ("slippageBps" in body) out.slippageBps = Math.max(0, Number(body.slippageBps) || 0);
  if ("priorityFeeSol" in body) out.priorityFeeSol = Math.max(0, Number(body.priorityFeeSol) || 0);
  if ("jitoTipSol" in body) out.jitoTipSol = Math.max(0, Number(body.jitoTipSol) || 0);
  if ("buySameOnce" in body) out.buySameOnce = Boolean(body.buySameOnce);
  if ("disableAfterSuccess" in body) out.disableAfterSuccess = Boolean(body.disableAfterSuccess);
  if ("enabled" in body) out.enabled = Boolean(body.enabled);
  if ("minLiqUsd" in body) out.minLiqUsd = Math.max(0, Number(body.minLiqUsd) || 0);
  if ("maxMcUsd" in body) out.maxMcUsd = Math.max(0, Number(body.maxMcUsd) || 0);
  if ("minMcUsd" in body) out.minMcUsd = Math.max(0, Number(body.minMcUsd) || 0);
  if ("tpPct" in body) out.tpPct = Math.max(0, Number(body.tpPct) || 0);
  if ("slPct" in body) out.slPct = Math.max(0, Number(body.slPct) || 0);
  if ("timeoutSec" in body) out.timeoutSec = Math.max(0, Number(body.timeoutSec) || 0);
  if ("blacklistKeywords" in body) {
    out.blacklistKeywords = (Array.isArray(body.blacklistKeywords)
      ? body.blacklistKeywords
      : String(body.blacklistKeywords).split(/[\n,]+/)
    )
      .map((k) => String(k).trim())
      .filter(Boolean);
  }
  return out;
}

const server = createServer(app);
const wss = new WebSocketServer({ server, path: "/ws" });
wss.on("connection", (ws, req) => {
  if (config.adminToken) {
    const url = new URL(req.url, "http://localhost");
    const token = url.searchParams.get("token") || "";
    if (token !== config.adminToken) {
      ws.close(4401, "unauthorized");
      return;
    }
  }
  clients.add(ws);
  ws.on("close", () => clients.delete(ws));
});

startBlockhashLoop();
engine.start();

function shutdown(signal) {
  console.log(`[snipe] ${signal}, flushing`);
  try {
    engine.stop();
  } catch {
    /* ignore */
  }
  try {
    store.flush();
  } catch {
    /* ignore */
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2500).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

server.listen(config.port, "0.0.0.0", () => {
  console.log(`[snipe] http://0.0.0.0:${config.port}  mode=${config.tradingMode}  wallet=${publicWallet() || "none"}`);
  console.log(`[snipe] twitter=${twitter.hasProvider() ? "poll" : "ingest-only"}  watching=${engine.watched().join(",") || "—"}`);
});

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "fs";
import { join } from "path";
import { randomUUID } from "crypto";
import { config } from "./config.js";

const MAX_EVENTS = 400;
const MAX_TRADES = 400;
const MAX_SEEN = 2000;

function nowIso() {
  return new Date().toISOString();
}

function emptyState() {
  return {
    settings: {
      buySol: config.buySol,
      slippageBps: config.slippageBps,
      priorityFeeSol: config.priorityFeeSol,
      jitoTipSol: config.jitoTipSol,
      jitoEnabled: config.jitoEnabled,
      buySameOnceDefault: true,
      discordWebhook: config.discordWebhook || "",
    },
    snipers: [],
    events: [],
    trades: [],
    positions: [],
    seenCas: {},
    daily: { day: "", spentSol: 0 },
    stats: { signals: 0, buys: 0, fails: 0, sold: 0, paperQuotes: 0 },
    watchlist: [],
    theses: [],
  };
}

export function createStore(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, "state.json");
  let state = emptyState();
  try {
    const raw = readFileSync(file, "utf8");
    state = { ...emptyState(), ...JSON.parse(raw) };
    state.settings = { ...emptyState().settings, ...(state.settings || {}) };
    state.stats = { ...emptyState().stats, ...(state.stats || {}) };
    state.seenCas = state.seenCas || {};
    state.daily = state.daily || { day: "", spentSol: 0 };
    state.watchlist = state.watchlist || [];
    state.theses = state.theses || [];
  } catch {
    persistNow();
  }

  let persistTimer = null;
  function persistNow() {
    const tmp = file + ".tmp";
    writeFileSync(tmp, JSON.stringify(state));
    renameSync(tmp, file);
  }
  function persist() {
    if (persistTimer) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      persistNow();
    }, 25);
  }

  function snapshot() {
    return JSON.parse(JSON.stringify(state));
  }

  function bumpDaily(sol) {
    const n = Number(sol || 0);
    if (!n) return;
    const day = new Date().toISOString().slice(0, 10);
    if (state.daily.day !== day) state.daily = { day, spentSol: 0 };
    state.daily.spentSol = Math.max(0, state.daily.spentSol + n);
  }

  function dailyDelta(prevStatus, nextStatus, side, sol) {
    if (side !== "buy") return 0;
    const s = Number(sol || 0);
    if (!Number.isFinite(s) || s === 0) return 0;
    if (nextStatus === "submitted" && prevStatus !== "submitted") return s;
    if ((nextStatus === "failed" || nextStatus === "dropped") && prevStatus === "submitted") return -s;
    if (nextStatus === "filled" && prevStatus !== "submitted" && prevStatus !== "filled") return s;
    return 0;
  }

  return {
    file,
    snapshot,
    getSettings() {
      return { ...state.settings };
    },
    patchSettings(patch) {
      state.settings = { ...state.settings, ...patch };
      persist();
      return state.settings;
    },
    listSnipers() {
      return state.snipers.slice();
    },
    getSniper(id) {
      return state.snipers.find((s) => s.id === id) || null;
    },
    addSniper(input) {
      const sniper = {
        id: randomUUID(),
        createdAt: nowIso(),
        enabled: true,
        type: input.type,
        name: input.name || "",
        accounts: input.accounts || [],
        keywords: input.keywords || [],
        matchMode: input.matchMode || "partial",
        imageUrl: input.imageUrl || "",
        imageSha256: input.imageSha256 || "",
        targetUser: input.targetUser || "",
        postId: input.postId || "",
        postUrl: input.postUrl || "",
        activityTypes: input.activityTypes || [],
        mint: input.mint || "",
        buySol: Number(input.buySol ?? 0) || 0,
        slippageBps: Number(input.slippageBps ?? 0) || 0,
        priorityFeeSol: Number(input.priorityFeeSol ?? 0) || 0,
        jitoTipSol: Number(input.jitoTipSol ?? 0) || 0,
        buySameOnce: input.buySameOnce !== false,
        disableAfterSuccess: Boolean(input.disableAfterSuccess),
        minLiqUsd: Number(input.minLiqUsd || 0),
        maxMcUsd: Number(input.maxMcUsd || 0),
        minMcUsd: Number(input.minMcUsd || 0),
        tpPct: Number(input.tpPct || 0),
        slPct: Number(input.slPct || 0),
        timeoutSec: Number(input.timeoutSec || 0),
        blacklistKeywords: input.blacklistKeywords || [],
        fires: 0,
        lastFireAt: null,
      };
      state.snipers.unshift(sniper);
      persist();
      return sniper;
    },
    updateSniper(id, patch) {
      const i = state.snipers.findIndex((s) => s.id === id);
      if (i < 0) return null;
      const { id: _id, createdAt, type, ...rest } = patch;
      state.snipers[i] = { ...state.snipers[i], ...rest, id, type: state.snipers[i].type };
      persist();
      return state.snipers[i];
    },
    deleteSniper(id) {
      const before = state.snipers.length;
      state.snipers = state.snipers.filter((s) => s.id !== id);
      persist();
      return state.snipers.length !== before;
    },
    markFired(id) {
      const s = state.snipers.find((x) => x.id === id);
      if (!s) return;
      s.fires = (s.fires || 0) + 1;
      s.lastFireAt = nowIso();
      persist();
    },
    disableSniper(id) {
      const s = state.snipers.find((x) => x.id === id);
      if (!s) return;
      s.enabled = false;
      persist();
    },
    pushEvent(ev) {
      state.events.unshift({ id: ev.id || randomUUID(), ts: nowIso(), ...ev });
      if (state.events.length > MAX_EVENTS) state.events.length = MAX_EVENTS;
      state.stats.signals += 1;
      persist();
      return state.events[0];
    },
    listEvents(limit = 80) {
      return state.events.slice(0, limit);
    },
    hasSeen(sniperId, mint) {
      return Boolean(state.seenCas[`${sniperId}:${mint}`]);
    },
    markSeen(sniperId, mint) {
      state.seenCas[`${sniperId}:${mint}`] = Date.now();
      const keys = Object.keys(state.seenCas);
      if (keys.length > MAX_SEEN) {
        keys
          .sort((a, b) => state.seenCas[a] - state.seenCas[b])
          .slice(0, keys.length - MAX_SEEN)
          .forEach((k) => delete state.seenCas[k]);
      }
      persist();
    },
    dailySpent() {
      const day = new Date().toISOString().slice(0, 10);
      if (state.daily.day !== day) return 0;
      return state.daily.spentSol;
    },
    addTrade(trade) {
      const row = { id: randomUUID(), ts: nowIso(), ...trade };
      state.trades.unshift(row);
      if (state.trades.length > MAX_TRADES) state.trades.length = MAX_TRADES;
      if (trade.side === "buy" && trade.status === "filled") {
        state.stats.buys += 1;
      } else if (trade.side === "sell" && trade.status === "filled") {
        state.stats.sold += 1;
      } else if (trade.status === "paper-quoted") {
        state.stats.paperQuotes = (state.stats.paperQuotes || 0) + 1;
      }
      if (trade.status === "failed") state.stats.fails += 1;
      bumpDaily(dailyDelta(null, row.status, row.side, row.solIn));
      persist();
      return row;
    },
    updateTrade(id, patch) {
      const i = state.trades.findIndex((t) => t.id === id);
      if (i < 0) return null;
      const prev = state.trades[i];
      const next = { ...prev, ...patch, id: prev.id };
      state.trades[i] = next;
      if (prev.status !== "filled" && next.status === "filled" && next.side === "buy") {
        state.stats.buys += 1;
      }
      if (prev.status !== "filled" && next.status === "filled" && next.side === "sell") {
        state.stats.sold += 1;
      }
      if (next.status === "failed" && prev.status !== "failed") state.stats.fails += 1;
      bumpDaily(dailyDelta(prev.status, next.status, next.side, next.solIn));
      persist();
      return next;
    },
    listTrades(limit = 80) {
      return state.trades.slice(0, limit);
    },
    upsertPosition(pos) {
      const i = state.positions.findIndex((p) => p.mint === pos.mint);
      if (i < 0) state.positions.unshift({ ...pos, openedAt: nowIso() });
      else state.positions[i] = { ...state.positions[i], ...pos };
      persist();
      return state.positions.find((p) => p.mint === pos.mint);
    },
    closePosition(mint, extra = {}) {
      const i = state.positions.findIndex((p) => p.mint === mint);
      if (i < 0) return null;
      const [pos] = state.positions.splice(i, 1);
      persist();
      return { ...pos, ...extra, closedAt: nowIso() };
    },
    listPositions() {
      return state.positions.slice();
    },
    stats() {
      return { ...state.stats, dailySpentSol: this.dailySpent() };
    },
    listWatchlist() {
      return state.watchlist.slice();
    },
    addWatch(mint) {
      const m = String(mint || "");
      if (!m) throw new Error("mint required");
      const existing = state.watchlist.find((w) => w.mint === m);
      if (existing) return existing;
      const row = { mint: m, addedAt: nowIso() };
      state.watchlist.unshift(row);
      persist();
      return row;
    },
    removeWatch(mint) {
      const before = state.watchlist.length;
      state.watchlist = state.watchlist.filter((w) => w.mint !== mint);
      persist();
      return state.watchlist.length !== before;
    },
    listTheses(mint) {
      const rows = state.theses.slice();
      if (!mint) return rows.slice(0, 80);
      return rows.filter((t) => t.mint === mint).slice(0, 80);
    },
    addThesis({ mint, text, username }) {
      const row = {
        id: randomUUID(),
        mint: String(mint || ""),
        text: String(text || "").slice(0, 500),
        username: String(username || "you").replace(/^@/, "").slice(0, 40),
        ts: nowIso(),
      };
      if (!row.mint || !row.text) throw new Error("mint and text required");
      state.theses.unshift(row);
      if (state.theses.length > 400) state.theses.length = 400;
      persist();
      return row;
    },
    flush() {
      if (persistTimer) {
        clearTimeout(persistTimer);
        persistTimer = null;
      }
      persistNow();
    },
  };
}

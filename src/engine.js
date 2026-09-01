import { config, SNIPER_TYPES } from "./config.js";
import { matchSniper, watchedHandles } from "./match.js";
import { executeBuy, executeSell, fastGate, confirmSig, getFillTokenDelta, quoteSolOut, loadMintAndCurve, jupiterQuote } from "./buy.js";
import { notifyDiscord, tradeEmbed } from "./notify.js";
import { expandEventUrls, extractCAs } from "./ca.js";

const typeName = (id) => SNIPER_TYPES.find((t) => t.id === id)?.name || id;

export function createEngine({ store, twitter, keypair, broadcast }) {
  const inflight = new Set();

  function emit(type, payload) {
    broadcast?.({ type, payload, ts: Date.now() });
  }

  async function processEvent(event) {
    let expanded = event;
    const hasCa = extractCAs(event).length > 0;
    const needsExpand = store.listSnipers().some((s) => s.enabled !== false && !s.mint);
    if (needsExpand && !hasCa) expanded = await expandEventUrls(event);

    store.pushEvent({
      kind: "signal",
      username: expanded.username,
      text: (expanded.text || "").slice(0, 500),
      tweetType: expanded.type,
      tweetId: expanded.id,
      url: expanded.url,
    });
    emit("event", expanded);

    const jobs = [];
    const snipers = store.listSnipers().filter((s) => s.enabled !== false);
    for (const sniper of snipers) {
      const hit = matchSniper(sniper, expanded);
      if (!hit.ok) continue;
      for (const mint of hit.cas) {
        jobs.push(executeJob({ sniper, event: expanded, mint }));
      }
    }
    if (jobs.length) await Promise.allSettled(jobs);
  }

  async function finalizeFill({ trade, result, sniper, event, mint, buySol, settings }) {
    try {
      const conf = await confirmSig(result.signature, config.confirmTimeoutMs);
      if (!conf.ok) {
        const failed = store.updateTrade(trade.id, {
          status: conf.confirmationStatus === "dropped" ? "dropped" : "failed",
          reason: typeof conf.err === "string" ? conf.err : JSON.stringify(conf.err),
        });
        emit("trade", failed);
        notifyDiscord(
          settings.discordWebhook || config.discordWebhook,
          tradeEmbed({
            title: "Snipe did not land",
            sniper: typeName(sniper.type),
            mint,
            status: "failed",
            sol: buySol,
            sig: result.signature,
            reason: failed.reason,
            username: event?.username,
          })
        ).catch(() => {});
        return failed;
      }

      let tokensOut = result.tokensOut || null;
      if (keypair) {
        const delta = await getFillTokenDelta(result.signature, keypair.publicKey.toBase58(), mint);
        if (delta && delta !== "0") tokensOut = delta;
      }

      if (sniper.buySameOnce !== false) store.markSeen(sniper.id, mint);
      const filled = store.updateTrade(trade.id, {
        status: "filled",
        confirmation: conf.confirmationStatus,
        tokensOut,
      });
      store.upsertPosition({
        mint,
        solIn: buySol,
        costSol: buySol,
        tokensOut,
        sniperId: sniper.id,
        sniperType: sniper.type,
        tpPct: sniper.tpPct || 0,
        slPct: sniper.slPct || 0,
        timeoutSec: sniper.timeoutSec || 0,
        signature: result.signature,
        status: "filled",
        curveOn: Boolean(result.curve?.onCurve),
      });
      if (sniper.disableAfterSuccess) store.disableSniper(sniper.id);
      store.flush();
      emit("trade", filled);
      notifyDiscord(
        settings.discordWebhook || config.discordWebhook,
        tradeEmbed({
          title: "Snipe landed",
          sniper: typeName(sniper.type),
          mint,
          status: "filled",
          sol: buySol,
          sig: result.signature,
          username: event?.username,
        })
      ).catch(() => {});
      return filled;
    } finally {
      inflight.delete(`${sniper.id}:${mint}`);
    }
  }

  async function executeJob({ sniper, event, mint, manual }) {
    const key = `${sniper.id}:${mint}`;
    const settings = store.getSettings();
    const buySol = Math.min(sniper.buySol || settings.buySol || config.buySol, config.maxBuySol);
    const slippageBps = sniper.slippageBps || settings.slippageBps || config.slippageBps;
    const priorityFeeSol = sniper.priorityFeeSol || settings.priorityFeeSol || config.priorityFeeSol;
    const jitoTipSol = sniper.jitoTipSol || settings.jitoTipSol || config.jitoTipSol;
    const jitoEnabled = Boolean(settings.jitoEnabled ?? config.jitoEnabled);

    if (inflight.has(key)) {
      return store.addTrade({
        side: "buy",
        status: "skipped",
        reason: "in-flight",
        mint,
        sniperId: sniper.id,
        sniperType: sniper.type,
        username: event?.username,
        solIn: 0,
      });
    }
    if (sniper.buySameOnce !== false && store.hasSeen(sniper.id, mint)) {
      return store.addTrade({
        side: "buy",
        status: "skipped",
        reason: "already-bought",
        mint,
        sniperId: sniper.id,
        sniperType: sniper.type,
        username: event?.username,
        solIn: 0,
      });
    }
    if (store.dailySpent() + buySol > config.dailyMaxSol) {
      return store.addTrade({
        side: "buy",
        status: "skipped",
        reason: "daily-max",
        mint,
        sniperId: sniper.id,
        sniperType: sniper.type,
        username: event?.username,
        solIn: 0,
      });
    }
    if (config.tradingMode === "live" && !keypair) {
      return store.addTrade({
        side: "buy",
        status: "failed",
        reason: "no-private-key",
        mint,
        sniperId: sniper.id,
        sniperType: sniper.type,
        solIn: buySol,
      });
    }

    inflight.add(key);
    let keepInflight = false;
    try {
      const gate = await fastGate(mint, sniper, config);
      if (!gate.ok) {
        return store.addTrade({
          side: "buy",
          status: "skipped",
          reason: gate.reason,
          mint,
          sniperId: sniper.id,
          sniperType: sniper.type,
          username: event?.username,
          solIn: 0,
          meta: { dex: gate.dex },
        });
      }

      store.markFired(sniper.id);

      const result = await executeBuy({
        keypair,
        mint,
        solAmount: buySol,
        slippageBps,
        priorityFeeSol,
        jitoEnabled,
        jitoTipSol,
        mode: config.tradingMode,
        info: gate.info,
      });

      if (result.status === "skipped" || result.status === "paper-no-route") {
        const trade = store.addTrade({
          side: "buy",
          status: result.status,
          reason: result.reason,
          mint,
          sniperId: sniper.id,
          sniperType: sniper.type,
          username: event?.username,
          solIn: 0,
          route: result.route,
        });
        emit("trade", trade);
        return trade;
      }

      if (result.status === "paper-quoted") {
        if (sniper.buySameOnce !== false) store.markSeen(sniper.id, mint);
        const spent = Number(result.solIn ?? buySol);
        const trade = store.addTrade({
          side: "buy",
          status: "paper-quoted",
          mint,
          sniperId: sniper.id,
          sniperType: sniper.type,
          username: event?.username,
          solIn: spent,
          tokensOut: result.tokensOut,
          route: result.route,
          estimate: result.estimate || false,
          tweetId: event?.id,
          tweetUrl: event?.url,
          meta: { symbol: gate.dex?.symbol, manual: Boolean(manual), curveOn: Boolean(result.curve?.onCurve) },
        });
        store.upsertPosition({
          mint,
          symbol: gate.dex?.symbol || mint.slice(0, 6),
          solIn: spent,
          tokensOut: result.tokensOut,
          sniperId: sniper.id,
          tpPct: sniper.tpPct || 0,
          slPct: sniper.slPct || 0,
          timeoutSec: sniper.timeoutSec || 0,
          status: "paper-quoted",
          costSol: spent,
          curveOn: Boolean(result.curve?.onCurve),
        });
        emit("trade", trade);
        return trade;
      }

      const spent = Number(result.solIn ?? buySol);
      const trade = store.addTrade({
        side: "buy",
        status: "submitted",
        mint,
        sniperId: sniper.id,
        sniperType: sniper.type,
        username: event?.username,
        solIn: spent,
        tokensOut: result.tokensOut,
        signature: result.signature,
        route: result.route,
        tweetId: event?.id,
        tweetUrl: event?.url,
        meta: { via: result.via, attempts: result.attempts, sim: result.sim, manual: Boolean(manual) },
      });
      emit("trade", trade);
      keepInflight = true;
      finalizeFill({ trade, result, sniper, event, mint, buySol: spent, settings }).catch((err) => {
        console.warn("[confirm]", mint, err.message);
        inflight.delete(key);
      });
      return trade;
    } catch (err) {
      const trade = store.addTrade({
        side: "buy",
        status: "failed",
        reason: err.message,
        mint,
        sniperId: sniper.id,
        sniperType: sniper.type,
        username: event?.username,
        solIn: buySol,
      });
      emit("trade", trade);
      return trade;
    } finally {
      if (!keepInflight) inflight.delete(key);
    }
  }

  async function doSell(mint, percent = 100) {
    const pos = store.listPositions().find((p) => p.mint === mint);
    if (!pos) throw new Error("no position");
    const settings = store.getSettings();
    const info = await loadMintAndCurve(mint);
    const result = await executeSell({
      keypair,
      mint,
      percent,
      tokenAmount: pos.tokensOut,
      slippageBps: settings.slippageBps || config.slippageBps,
      priorityFeeSol: settings.priorityFeeSol || config.priorityFeeSol,
      jitoEnabled: Boolean(settings.jitoEnabled ?? config.jitoEnabled),
      jitoTipSol: settings.jitoTipSol || config.jitoTipSol,
      mode: config.tradingMode,
      info,
    });

    if (result.status === "paper-sold") {
      store.closePosition(mint, { sell: result });
      const trade = store.addTrade({
        side: "sell",
        status: "paper-sold",
        mint,
        percent,
        solIn: 0,
        route: result.route,
      });
      emit("trade", trade);
      return trade;
    }

    const trade = store.addTrade({
      side: "sell",
      status: "submitted",
      mint,
      signature: result.signature,
      route: result.route,
      percent,
      solIn: 0,
    });
    emit("trade", trade);
    const conf = await confirmSig(result.signature, config.confirmTimeoutMs);
    if (!conf.ok) {
      const failed = store.updateTrade(trade.id, {
        status: "failed",
        reason: typeof conf.err === "string" ? conf.err : JSON.stringify(conf.err),
      });
      emit("trade", failed);
      return failed;
    }
    store.closePosition(mint, { sell: result, confirmation: conf.confirmationStatus });
    const filled = store.updateTrade(trade.id, { status: "filled" });
    store.flush();
    emit("trade", filled);
    return filled;
  }

  let exitTimer = null;
  async function tickExits() {
    const positions = store.listPositions().filter((p) => p.status === "filled" || p.status === "paper-quoted");
    for (const pos of positions) {
      const tp = Number(pos.tpPct || 0);
      const sl = Number(pos.slPct || 0);
      const timeout = Number(pos.timeoutSec || 0);
      if (!tp && !sl && !timeout) continue;
      if (!pos.tokensOut || !pos.costSol) continue;

      const opened = Date.parse(pos.openedAt || 0);
      if (timeout && opened && Date.now() - opened >= timeout * 1000) {
        try {
          await doSell(pos.mint, 100);
        } catch (err) {
          console.warn("[exit timeout]", pos.mint, err.message);
        }
        continue;
      }

      try {
        let solOut = 0;
        const info = await loadMintAndCurve(pos.mint);
        if (info.curve?.onCurve) {
          solOut = Number(quoteSolOut(info.curve, pos.tokensOut)) / 1e9;
        } else {
          const quote = await jupiterQuote({
            inputMint: pos.mint,
            outputMint: "So11111111111111111111111111111111111111112",
            amount: pos.tokensOut,
            slippageBps: config.slippageBps,
            timeoutMs: 2500,
          });
          solOut = Number(quote.outAmount) / 1e9;
        }
        const pnlPct = ((solOut - Number(pos.costSol)) / Number(pos.costSol)) * 100;
        store.upsertPosition({ mint: pos.mint, lastSolOut: solOut, lastPnlPct: pnlPct, curveOn: Boolean(info.curve?.onCurve) });
        if ((tp && pnlPct >= tp) || (sl && pnlPct <= -sl)) {
          await doSell(pos.mint, 100);
        }
      } catch {
        /* no route */
      }
    }
  }

  return {
    processEvent,
    runJob: executeJob,
    sellPosition: doSell,
    watched() {
      return watchedHandles(store.listSnipers());
    },
    start() {
      twitter.start(() => watchedHandles(store.listSnipers()));
      const ms = Math.max(400, config.exitMs || 400);
      if (!exitTimer) exitTimer = setInterval(() => tickExits().catch(() => {}), ms);
    },
    stop() {
      twitter.stop();
      if (exitTimer) clearInterval(exitTimer);
      exitTimer = null;
    },
  };
}

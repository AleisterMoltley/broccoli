import { VersionedTransaction } from "@solana/web3.js";
import { config, SOL_MINT } from "./config.js";
import {
  loadMintAndCurve,
  fetchDex,
  sendFast,
  confirmSig,
  cachedBlockhash,
  getConnection,
  buildTipTx,
  simulateRaw,
  getFillTokenDelta,
  getSolBalance,
} from "./solana.js";
import {
  compileSignedTx,
  pumpBuyInstructions,
  quoteTokensOut,
  quoteSolOut,
  minTokensOut,
  maxSolCost,
} from "./pump.js";

function jupHeaders() {
  return config.jupiterApiKey ? { "x-api-key": config.jupiterApiKey } : {};
}

function cuPriceFromTip(priorityFeeSol, units = 250_000) {
  const lamports = Math.max(1, Math.floor(priorityFeeSol * 1e9));
  return Math.max(1, Math.floor(lamports / units));
}

export async function jupiterQuote({ inputMint, outputMint, amount, slippageBps, timeoutMs = 4000 }) {
  const url = new URL(config.jupiterQuoteUrl);
  url.searchParams.set("inputMint", inputMint);
  url.searchParams.set("outputMint", outputMint);
  url.searchParams.set("amount", String(amount));
  url.searchParams.set("slippageBps", String(slippageBps));
  url.searchParams.set("restrictIntermediateTokens", "true");
  const res = await fetch(url, { headers: jupHeaders(), signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`Jupiter quote ${res.status}: ${t.slice(0, 240)}`);
  }
  return res.json();
}

async function jupiterSwapTx(quote, userPublicKey, prioritizationFeeLamports) {
  const res = await fetch(config.jupiterSwapUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...jupHeaders() },
    body: JSON.stringify({
      quoteResponse: quote,
      userPublicKey,
      wrapAndUnwrapSol: true,
      dynamicComputeUnitLimit: true,
      prioritizationFeeLamports,
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`Jupiter swap ${res.status}: ${t.slice(0, 240)}`);
  }
  const json = await res.json();
  if (!json.swapTransaction) throw new Error("Jupiter returned no swapTransaction");
  return json;
}

/** PumpPortal sell amounts must be "100%", not the number 100 (that would sell 100 tokens). */
export function formatPumpPortalAmount(action, { solAmount, percent } = {}) {
  if (action === "sell") {
    const p = Math.max(0, Math.min(100, Number(percent) || 0));
    return `${p}%`;
  }
  return solAmount;
}

export function dexFilterReason(dex, sniper, global, onCurve) {
  if (!dex) return "dex-unavailable";
  const minLiq = Number(sniper.minLiqUsd || global.minLiqUsd || 0);
  const maxMc = Number(sniper.maxMcUsd || global.maxMcUsd || 0);
  const minMc = Number(sniper.minMcUsd || 0);
  if (minLiq > 0 && dex.liquidityUsd < minLiq && !onCurve) {
    return `liq ${dex.liquidityUsd} < ${minLiq}`;
  }
  if (maxMc > 0 && dex.marketCap > maxMc) {
    return `mc ${dex.marketCap} > ${maxMc}`;
  }
  if (minMc > 0 && dex.marketCap > 0 && dex.marketCap < minMc) {
    return `mc ${dex.marketCap} < ${minMc}`;
  }
  return null;
}

async function pumpPortalLocal({ publicKey, action, mint, amount, slippagePct, priorityFeeSol }) {
  const res = await fetch("https://pumpportal.fun/api/trade-local", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      publicKey,
      action,
      mint,
      amount,
      denominatedInSol: action === "buy" ? "true" : "false",
      slippage: slippagePct,
      priorityFee: priorityFeeSol,
      pool: "auto",
    }),
    signal: AbortSignal.timeout(5000),
  });
  const ctype = res.headers.get("content-type") || "";
  if (!res.ok || ctype.includes("application/json")) {
    let msg = await res.text();
    try {
      const j = JSON.parse(msg);
      msg = j.error || j.message || msg;
    } catch {
      /* keep */
    }
    throw new Error(`PumpPortal: ${msg.slice(0, 280)}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

function signBuf(rawBuf, keypair) {
  const tx = VersionedTransaction.deserialize(rawBuf);
  tx.sign([keypair]);
  return Buffer.from(tx.serialize());
}

export async function fastGate(mint, sniper, global) {
  const info = await loadMintAndCurve(mint);
  if (!info.isMint) return { ok: false, reason: info.reason || "not-a-mint", info };

  if ((sniper.requireRevokedMint ?? global.requireRevokedMint) && !info.mintAuthorityRevoked) {
    return { ok: false, reason: "mint-authority-active", info };
  }
  if ((sniper.requireRevokedFreeze ?? global.requireRevokedFreeze) && !info.freezeAuthorityRevoked) {
    return { ok: false, reason: "freeze-authority-active", info };
  }

  const needMc =
    Number(sniper.maxMcUsd || global.maxMcUsd || 0) ||
    Number(sniper.minMcUsd || 0) ||
    Number(sniper.minLiqUsd || global.minLiqUsd || 0);
  let dex = null;
  if (needMc) {
    dex = await fetchDex(mint);
    const reason = dexFilterReason(dex, sniper, global, Boolean(info.curve && info.curve.onCurve));
    if (reason) return { ok: false, reason, info, dex };
  }

  return { ok: true, info, dex };
}

async function simPick(candidates) {
  const ranked = [];
  for (const c of candidates) {
    try {
      const sim = await simulateRaw(c.raw);
      ranked.push({
        ...c,
        simOk: sim.ok,
        simErr: sim.err,
        hardFail: sim.hardFail,
        rentFail: sim.rentFail,
        units: sim.units,
      });
    } catch (err) {
      ranked.push({ ...c, simOk: false, hardFail: true, simErr: err.message });
    }
  }
  // Exact-SOL-in first: classic `buy` sizes tokens from a stale quote and underfills/fails more often.
  const order = ["pump-local-exact", "pump-local-buy", "pump-local-sell", "pumpportal", "jupiter"];
  for (const name of order) {
    const hit = ranked.find((c) => c.route === name && c.simOk && c.raw);
    if (hit) return { winner: hit, ranked };
  }
  const any = ranked.find((c) => c.simOk && c.raw);
  return { winner: any || null, ranked };
}

async function sizeLiveBuy(pubkey, solAmount, tipSol, prioritySol) {
  const bal = await getSolBalance(pubkey);
  const rent = 0.005;
  const fees = Number(prioritySol || 0) + 0.0002;
  let tip = Math.max(0, Number(tipSol) || 0);
  let buy = Number(solAmount);
  if (bal < buy + tip + rent + fees) tip = 0;
  if (bal < buy + rent + fees) buy = Math.max(0, bal - rent - fees);
  return { buy, tip, bal, ok: buy >= 0.001 };
}

export async function executeBuy({
  keypair,
  mint,
  solAmount,
  slippageBps,
  priorityFeeSol,
  jitoEnabled,
  jitoTipSol,
  mode,
  info: givenInfo,
  dryRun = false,
}) {
  let paySol = solAmount;
  const slippagePct = Math.max(1, Math.round(slippageBps / 100));
  let tipLamports = Math.floor((jitoTipSol || 0) * 1e9);
  const info = givenInfo || (await loadMintAndCurve(mint));

  if (!info.isMint) {
    return { status: "skipped", reason: info.reason || "not-a-mint", solIn: 0 };
  }

  if (mode === "paper") {
    const lamports = Math.floor(paySol * 1e9);
    const estimate = info.curve?.onCurve ? quoteTokensOut(info.curve, lamports) : 0n;
    try {
      const quote = await jupiterQuote({
        inputMint: SOL_MINT,
        outputMint: mint,
        amount: lamports,
        slippageBps,
        timeoutMs: 4000,
      });
      return {
        status: "paper-quoted",
        route: "jupiter-quote",
        signature: null,
        solIn: solAmount,
        tokensOut: quote.outAmount,
        priceImpactPct: quote.priceImpactPct,
        curve: info.curve,
      };
    } catch (err) {
      if (estimate > 0n) {
        return {
          status: "paper-quoted",
          route: "pump-curve-estimate",
          signature: null,
          solIn: solAmount,
          tokensOut: estimate.toString(),
          reason: `jupiter-miss: ${err.message}`,
          curve: info.curve,
          estimate: true,
        };
      }
      return {
        status: "paper-no-route",
        route: "none",
        signature: null,
        solIn: 0,
        tokensOut: null,
        reason: err.message,
        curve: info.curve,
      };
    }
  }

  if (!keypair) throw new Error("no-private-key");
  const publicKey = keypair.publicKey.toBase58();
  const sized = await sizeLiveBuy(publicKey, paySol, jitoEnabled ? jitoTipSol || 0 : 0, priorityFeeSol);
  if (!sized.ok) {
    throw new Error(`insufficient SOL: have ${sized.bal.toFixed(4)}, need buy+rent+fees`);
  }
  paySol = sized.buy;
  tipLamports = Math.floor(sized.tip * 1e9);
  const lamports = Math.floor(paySol * 1e9);
  const bh = cachedBlockhash() || (await getConnection().getLatestBlockhash("processed"));
  const micro = cuPriceFromTip(priorityFeeSol);

  const builders = [];

  if (info.curve?.onCurve && info.curve.creator) {
    const tokens = quoteTokensOut(info.curve, lamports);
    const minOut = minTokensOut(tokens, slippageBps);
    const maxSol = maxSolCost(lamports, slippageBps);

    builders.push({
      route: "pump-local-buy",
      run: () => {
        const { ixs } = pumpBuyInstructions({
          user: publicKey,
          mint,
          creator: info.curve.creator,
          tokenProgram: info.tokenProgram,
          kind: "buy",
          tokenAmount: tokens,
          maxSol,
          mayhem: info.curve.isMayhem,
          computePriceMicro: micro,
        });
        const compiled = compileSignedTx({
          payer: keypair,
          ixs,
          blockhash: bh.blockhash,
          jitoTipLamports: jitoEnabled ? tipLamports : 0,
        });
        return { ...compiled, tokensOut: tokens.toString() };
      },
    });
    builders.push({
      route: "pump-local-exact",
      run: () => {
        const { ixs } = pumpBuyInstructions({
          user: publicKey,
          mint,
          creator: info.curve.creator,
          tokenProgram: info.tokenProgram,
          kind: "buy_exact",
          spendableLamports: lamports,
          minOut,
          mayhem: info.curve.isMayhem,
          computePriceMicro: micro,
        });
        const compiled = compileSignedTx({
          payer: keypair,
          ixs,
          blockhash: bh.blockhash,
          jitoTipLamports: jitoEnabled ? tipLamports : 0,
        });
        return { ...compiled, tokensOut: tokens.toString() };
      },
    });
  }

  builders.push({
    route: "pumpportal",
    run: async () => {
      const buf = await pumpPortalLocal({
        publicKey,
        action: "buy",
        mint,
        amount: formatPumpPortalAmount("buy", { solAmount: paySol }),
        slippagePct,
        priorityFeeSol,
      });
      return { raw: signBuf(buf, keypair), tipInTx: false };
    },
  });
  builders.push({
    route: "jupiter",
    run: async () => {
      const quote = await jupiterQuote({
        inputMint: SOL_MINT,
        outputMint: mint,
        amount: lamports,
        slippageBps,
        timeoutMs: 6000,
      });
      const swap = await jupiterSwapTx(quote, publicKey, Math.floor(priorityFeeSol * 1e9));
      return {
        raw: signBuf(Buffer.from(swap.swapTransaction, "base64"), keypair),
        tokensOut: quote.outAmount,
        priceImpactPct: quote.priceImpactPct,
        tipInTx: false,
      };
    },
  });

  const built = await Promise.all(
    builders.map(async (b) => {
      try {
        const v = await b.run();
        return { route: b.route, ...v };
      } catch (err) {
        return { route: b.route, error: err.message, raw: null };
      }
    })
  );

  const viable = built.filter((b) => b.raw);
  if (!viable.length) {
    throw new Error(`no builder: ${built.map((b) => `${b.route}:${b.error || "ok"}`).join(" | ")}`);
  }

  const { winner, ranked } = await simPick(viable);
  if (!winner) {
    const why = ranked.map((r) => `${r.route}:sim ${JSON.stringify(r.simErr)}`).join(" | ");
    throw new Error(`all sims failed: ${why}`);
  }

  const tipRaw =
    jitoEnabled && tipLamports > 0 && !winner.tipInTx ? buildTipTx(keypair, tipLamports, bh.blockhash) : null;

  const sent = await sendFast({
    buyRaw: winner.raw,
    tipRaw,
    jitoEnabled,
    tipInTx: Boolean(winner.tipInTx),
  });

  return {
    status: "submitted",
    route: winner.route,
    signature: sent.signature,
    via: sent.via,
    solIn: paySol,
    tokensOut: winner.tokensOut || null,
    priceImpactPct: winner.priceImpactPct,
    curve: info.curve,
    sim: { err: winner.simErr, units: winner.units },
    attempts: ranked.map((r) => `${r.route}:${r.simOk ? "sim-ok" : "sim-fail"}`),
    tokenProgram: info.tokenProgram,
  };
}

export async function executeSell({
  keypair,
  mint,
  percent = 100,
  tokenAmount,
  slippageBps,
  priorityFeeSol,
  jitoEnabled,
  jitoTipSol,
  mode,
  info: givenInfo,
}) {
  if (mode === "paper") {
    return { status: "paper-sold", route: "paper-sell", signature: null, percent };
  }
  if (!keypair) throw new Error("no-private-key");

  const publicKey = keypair.publicKey.toBase58();
  const slippagePct = Math.max(1, Math.round(slippageBps / 100));
  const tipLamports = Math.floor((jitoTipSol || 0) * 1e9);
  const bh = cachedBlockhash() || (await getConnection().getLatestBlockhash("processed"));
  const info = givenInfo || (await loadMintAndCurve(mint));
  const micro = cuPriceFromTip(priorityFeeSol);
  const sellTokens = BigInt(tokenAmount || 0);
  const keep = percent >= 100 ? 0n : (sellTokens * BigInt(100 - percent)) / 100n;
  const amount = sellTokens - keep;

  const candidates = [];
  if (info.curve?.onCurve && info.curve.creator && amount > 0n) {
    const minSol = minTokensOut(quoteSolOut(info.curve, amount), slippageBps);
    const { ixs } = pumpBuyInstructions({
      user: publicKey,
      mint,
      creator: info.curve.creator,
      tokenProgram: info.tokenProgram,
      kind: "sell",
      tokenAmount: amount,
      minOut: minSol,
      mayhem: info.curve.isMayhem,
      computePriceMicro: micro,
    });
    const compiled = compileSignedTx({
      payer: keypair,
      ixs,
      blockhash: bh.blockhash,
      jitoTipLamports: jitoEnabled ? tipLamports : 0,
    });
    candidates.push({ route: "pump-local-sell", ...compiled });
  }

  try {
    const buf = await pumpPortalLocal({
      publicKey,
      action: "sell",
      mint,
      amount: formatPumpPortalAmount("sell", { percent }),
      slippagePct,
      priorityFeeSol,
    });
    candidates.push({ route: "pumpportal", raw: signBuf(buf, keypair), tipInTx: false });
  } catch (err) {
    candidates.push({ route: "pumpportal", error: err.message, raw: null });
  }

  if (amount > 0n && !info.curve?.onCurve) {
    try {
      const quote = await jupiterQuote({
        inputMint: mint,
        outputMint: SOL_MINT,
        amount: amount.toString(),
        slippageBps,
      });
      const swap = await jupiterSwapTx(quote, publicKey, Math.floor(priorityFeeSol * 1e9));
      candidates.push({
        route: "jupiter",
        raw: signBuf(Buffer.from(swap.swapTransaction, "base64"), keypair),
        tipInTx: false,
      });
    } catch (err) {
      candidates.push({ route: "jupiter", error: err.message, raw: null });
    }
  }

  const viable = candidates.filter((c) => c.raw);
  if (!viable.length) {
    throw new Error(`no sell builder: ${candidates.map((c) => `${c.route}:${c.error || ""}`).join(" | ")}`);
  }
  const { winner } = await simPick(viable);
  if (!winner) throw new Error("all sell sims failed");

  const tipRaw =
    jitoEnabled && tipLamports > 0 && !winner.tipInTx ? buildTipTx(keypair, tipLamports, bh.blockhash) : null;
  const sent = await sendFast({
    buyRaw: winner.raw,
    tipRaw,
    jitoEnabled,
    tipInTx: Boolean(winner.tipInTx),
  });
  return { status: "submitted", route: winner.route, signature: sent.signature, percent };
}

export { confirmSig, fetchDex, getFillTokenDelta, quoteSolOut, loadMintAndCurve };

import { test } from "node:test";
import assert from "node:assert/strict";
import { parseOhlcvList, pairToCard, pickSolPair } from "../src/market.js";

test("parseOhlcvList maps gecko rows to bars", () => {
  const bars = parseOhlcvList([[1700000000, 1, 2, 0.5, 1.5, 10], ["bad"]]);
  assert.equal(bars.length, 1);
  assert.equal(bars[0].c, 1.5);
  assert.equal(bars[0].t, 1700000000 * 1000);
});

test("pickSolPair prefers highest Solana liquidity", () => {
  const p = pickSolPair({
    pairs: [
      { chainId: "ethereum", liquidity: { usd: 9e9 }, pairAddress: "eth" },
      { chainId: "solana", liquidity: { usd: 10 }, pairAddress: "low", baseToken: { address: "a", symbol: "A" } },
      { chainId: "solana", liquidity: { usd: 50 }, pairAddress: "high", baseToken: { address: "b", symbol: "B" }, priceUsd: "1.2" },
    ],
  });
  const card = pairToCard(p);
  assert.equal(card.pairAddress, "high");
  assert.equal(card.symbol, "B");
  assert.equal(card.chartEmbed.includes("high"), true);
});

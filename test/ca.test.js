import { test } from "node:test";
import assert from "node:assert/strict";
import { extractCAs, isValidMint, keywordHit, normalizeHandle, extractTweetId, normalizeImageUrl } from "../src/ca.js";

const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

test("validates solana mints", () => {
  assert.equal(isValidMint(WIF), true);
  assert.equal(isValidMint(BONK), true);
  assert.equal(isValidMint("So11111111111111111111111111111111111111112"), false);
  assert.equal(isValidMint("not-a-mint"), false);
  assert.equal(isValidMint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"), false);
});

test("extracts raw CA and pump.fun urls", () => {
  const text = `new coin https://pump.fun/coin/${WIF} let's go`;
  const cas = extractCAs(text);
  assert.deepEqual(cas, [WIF]);
});

test("extracts dexscreener + gmgn links", () => {
  const text = `chart https://dexscreener.com/solana/${BONK}?x=1`;
  assert.ok(extractCAs(text).includes(BONK));
});

test("skips SOL / USDC even if pasted", () => {
  const cas = extractCAs("buy So11111111111111111111111111111111111111112 now");
  assert.equal(cas.length, 0);
});

test("normalize handles", () => {
  assert.equal(normalizeHandle("@ElonMusk"), "elonmusk");
  assert.equal(normalizeHandle("https://x.com/elonmusk/status/1"), "elonmusk");
});

test("extract tweet ids", () => {
  assert.equal(extractTweetId("https://x.com/a/status/1234567890123456789"), "1234567890123456789");
  assert.equal(extractTweetId("1234567890123456789"), "1234567890123456789");
});

test("keyword partial vs exact", () => {
  assert.equal(keywordHit("Elongate to the moon", ["elon"], "partial"), true);
  assert.equal(keywordHit("Elongate to the moon", ["elon"], "exact"), false);
  assert.equal(keywordHit("elon just posted", ["elon"], "exact"), true);
});

test("twitter image url normalization", () => {
  const a = normalizeImageUrl("https://pbs.twimg.com/media/ABC123?format=jpg&name=small");
  const b = normalizeImageUrl("https://pbs.twimg.com/media/ABC123?format=jpg&name=large");
  assert.equal(a, b);
});

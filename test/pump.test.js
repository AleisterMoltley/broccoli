import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@solana/web3.js";
import { parseBondingCurve, quoteTokensOut, quoteSolOut, minTokensOut, BONDING_CURVE_DISC, bondingCurvePda, buildBuyIx, buildBuyExactSolInIx, buildSellIx } from "../src/pump.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { isWeakRpc } from "../src/solana.js";
import { extractCAs, expandEventUrls } from "../src/ca.js";
import { executeBuy, executeSell } from "../src/buy.js";
import { loadMintAndCurve } from "../src/solana.js";

test("bonding curve complete flag at offset 48", () => {
  const buf = Buffer.alloc(81);
  BONDING_CURVE_DISC.copy(buf, 0);
  buf.writeBigUInt64LE(1_000_000n, 8);
  buf.writeBigUInt64LE(30_000_000_000n, 16);
  buf.writeBigUInt64LE(500n, 24);
  buf.writeBigUInt64LE(1n, 32);
  buf.writeBigUInt64LE(1_000_000n, 40);
  buf[48] = 1;
  Keypair.generate().publicKey.toBuffer().copy(buf, 49);
  const c = parseBondingCurve(buf);
  assert.equal(c.complete, true);
  assert.equal(c.onCurve, false);
});

test("quoteTokensOut decreases when sol reserves rise", () => {
  const curve = {
    complete: false,
    virtualTokenReserves: 1_073_000_000_000_000n,
    virtualSolReserves: 30_000_000_000n,
  };
  const a = quoteTokensOut(curve, 1_000_000_000);
  const b = quoteTokensOut({ ...curve, virtualSolReserves: 60_000_000_000n }, 1_000_000_000);
  assert.equal(a > b, true);
  assert.equal(minTokensOut(10000n, 1000) < 10000n, true);
});

test("bonding curve PDA is deterministic", () => {
  const mint = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
  assert.equal(bondingCurvePda(mint).toBase58(), bondingCurvePda(mint).toBase58());
});

test("t.co without expand still yields no CA", () => {
  assert.deepEqual(extractCAs("see https://t.co/abcdefghij"), []);
});

test("expandEventUrls no-ops when no t.co", async () => {
  const ev = { text: "hello", urls: [] };
  const out = await expandEventUrls(ev);
  assert.equal(out.text, "hello");
});

test("paper sell does not crash without keypair", async () => {
  const r = await executeSell({
    keypair: null,
    mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
    percent: 100,
    slippageBps: 1500,
    priorityFeeSol: 0.001,
    jitoEnabled: false,
    mode: "paper",
  });
  assert.equal(r.status, "paper-sold");
});

test("wallet address is not treated as a mint", async () => {
  const kp = Keypair.generate();
  const info = await loadMintAndCurve(kp.publicKey.toBase58());
  assert.equal(info.isMint, false);
});

test("classic buy ix is 18 accounts and 25-byte data (IDL 16 + curve-v2 + buyback, OptionBool)", () => {
  const user = Keypair.generate().publicKey.toBase58();
  const mint = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
  const creator = Keypair.generate().publicKey.toBase58();
  const ix = buildBuyIx({
    user,
    mint,
    creator,
    tokenProgram: TOKEN_PROGRAM_ID,
    tokenAmount: 1000n,
    maxSol: 1_000_000n,
  });
  assert.equal(ix.accountCount, 18);
  assert.equal(ix.dataLen, 25);
});

test("buy_exact_sol_in matches buy account count / OptionBool", () => {
  const user = Keypair.generate().publicKey.toBase58();
  const mint = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
  const creator = Keypair.generate().publicKey.toBase58();
  const ix = buildBuyExactSolInIx({
    user,
    mint,
    creator,
    tokenProgram: TOKEN_PROGRAM_ID,
    spendableLamports: 1_000_000n,
    minOut: 1n,
  });
  assert.equal(ix.accountCount, 18);
  assert.equal(ix.dataLen, 25);
});

test("sell ix 17 accounts 24-byte data (IDL 14 + userVol + curve-v2 + buyback)", () => {
  const user = Keypair.generate().publicKey.toBase58();
  const mint = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
  const creator = Keypair.generate().publicKey.toBase58();
  const ix = buildSellIx({
    user,
    mint,
    creator,
    tokenProgram: TOKEN_PROGRAM_ID,
    tokenAmount: 1000n,
    minSol: 1n,
  });
  assert.equal(ix.accountCount, 17);
  assert.equal(ix.dataLen, 24);
});

test("quoteSolOut is a sell quote (less than the SOL spent to buy), not the buy inverse", () => {
  const curve = {
    complete: false,
    virtualTokenReserves: 1_073_000_000_000_000n,
    virtualSolReserves: 30_000_000_000n,
  };
  const spend = 1_000_000_000n;
  const tokens = quoteTokensOut(curve, spend);
  const solBack = quoteSolOut(curve, tokens);
  assert.equal(tokens > 0n, true);
  assert.equal(solBack > 0n, true);
  assert.equal(solBack < spend, true);
  assert.equal(quoteSolOut(curve, 0n), 0n);
});

test("isWeakRpc flags public mainnet endpoints", () => {
  assert.equal(isWeakRpc("https://api.mainnet-beta.solana.com"), true);
  assert.equal(isWeakRpc("https://mainnet.helius-rpc.com/?api-key=x"), false);
});

test("paper buy on WIF is a quote, not a fake fill", async () => {
  const r = await executeBuy({
    keypair: null,
    mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
    solAmount: 0.01,
    slippageBps: 1500,
    priorityFeeSol: 0.001,
    jitoEnabled: false,
    jitoTipSol: 0,
    mode: "paper",
  });
  assert.equal(["paper-quoted", "paper-no-route"].includes(r.status), true);
  assert.notEqual(r.status, "paper");
  assert.notEqual(r.status, "filled");
  if (r.status === "paper-quoted") assert.ok(r.tokensOut);
});

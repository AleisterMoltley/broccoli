import {
  Connection,
  PublicKey,
  SystemProgram,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import bs58 from "bs58";
import { config, JITO_TIP_ACCOUNTS, JITO_TX_URL } from "./config.js";
import { bondingCurvePda, parseBondingCurve, tokenProgramFromOwner } from "./pump.js";

const JITO_BUNDLES = [
  "https://mainnet.block-engine.jito.wtf/api/v1/bundles",
  "https://ny.mainnet.block-engine.jito.wtf/api/v1/bundles",
  "https://amsterdam.mainnet.block-engine.jito.wtf/api/v1/bundles",
  "https://frankfurt.mainnet.block-engine.jito.wtf/api/v1/bundles",
];

let _connection;
let _confirmed;
let _blockhash = null;
let _bhTimer = null;

export function isWeakRpc(url) {
  const u = String(url || "").toLowerCase();
  return (
    u.includes("api.mainnet-beta.solana.com") ||
    u.includes("solana-api.projectserum.com") ||
    u.includes("solana-rpc.publicnode.com")
  );
}

export function getConnection() {
  if (!_connection) {
    _connection = new Connection(config.rpcUrl, {
      commitment: "processed",
      confirmTransactionInitialTimeout: 20_000,
    });
  }
  return _connection;
}

export function getConfirmedConnection() {
  if (!_confirmed) {
    _confirmed = new Connection(config.rpcUrl, {
      commitment: "confirmed",
      confirmTransactionInitialTimeout: 20_000,
    });
  }
  return _confirmed;
}

export function startBlockhashLoop() {
  if (_bhTimer) return;
  const tick = async () => {
    try {
      _blockhash = await getConnection().getLatestBlockhash("processed");
    } catch (err) {
      console.warn("[blockhash]", err.message);
    }
  };
  tick();
  _bhTimer = setInterval(tick, 400);
}

export function cachedBlockhash() {
  return _blockhash;
}

export async function getSolBalance(pubkey) {
  const lamports = await getConnection().getBalance(new PublicKey(pubkey), "processed");
  return lamports / 1e9;
}

export async function readPumpCurve(mint) {
  const info = await loadMintAndCurve(mint);
  return info.curve;
}

export async function loadMintAndCurve(mint) {
  const connection = getConnection();
  const mintPk = new PublicKey(mint);
  const curvePk = bondingCurvePda(mint);
  const [mintAcc, curveAcc] = await connection.getMultipleAccountsInfo([mintPk, curvePk], "processed");

  if (!mintAcc) {
    return { isMint: false, reason: "account-missing", mintAcc: null, curve: null, tokenProgram: null };
  }
  const tokenProgram = tokenProgramFromOwner(mintAcc.owner);
  if (!tokenProgram) {
    return {
      isMint: false,
      reason: "not-a-mint",
      owner: mintAcc.owner.toBase58(),
      mintAcc,
      curve: null,
      tokenProgram: null,
    };
  }

  const curve = curveAcc ? parseBondingCurve(curveAcc.data) : null;
  const decimals = mintAcc.data.length > 44 ? mintAcc.data[44] : 6;
  const mintAuthTag = mintAcc.data.readUInt32LE(0);
  const freezeTag = mintAcc.data.length >= 50 ? mintAcc.data.readUInt32LE(46) : 1;

  return {
    isMint: true,
    tokenProgram,
    decimals,
    mintAuthorityRevoked: mintAuthTag === 0,
    freezeAuthorityRevoked: freezeTag === 0,
    token2022: tokenProgram.equals(TOKEN_2022_PROGRAM_ID),
    curve,
    curvePk,
    mintAcc,
  };
}

export async function fetchDex(mint) {
  try {
    const res = await fetch(`https://api.dexscreener.com/latest/dex/tokens/${mint}`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const pairs = (json.pairs || []).filter((p) => (p.chainId || "").toLowerCase() === "solana");
    if (!pairs.length) return { symbol: null, name: null, liquidityUsd: 0, marketCap: 0, priceUsd: 0 };
    pairs.sort((a, b) => Number(b.liquidity?.usd || 0) - Number(a.liquidity?.usd || 0));
    const p = pairs[0];
    return {
      symbol: p.baseToken?.symbol || null,
      name: p.baseToken?.name || null,
      mint: p.baseToken?.address || mint,
      liquidityUsd: Number(p.liquidity?.usd || 0),
      marketCap: Number(p.marketCap || p.fdv || 0),
      priceUsd: Number(p.priceUsd || 0),
      volume24h: Number(p.volume?.h24 || 0),
      priceChange24h: Number(p.priceChange?.h24 || 0),
      pairAddress: p.pairAddress || "",
      imageUrl: p.info?.imageUrl || "",
      dex: p.dexId,
      pairUrl: p.url,
      chartEmbed: p.pairAddress
        ? `https://dexscreener.com/solana/${p.pairAddress}?embed=1&theme=dark&trades=1&info=0`
        : "",
    };
  } catch {
    return null;
  }
}

export function buildTipTx(keypair, tipLamports, blockhash) {
  const ix = SystemProgram.transfer({
    fromPubkey: keypair.publicKey,
    toPubkey: new PublicKey(JITO_TIP_ACCOUNTS[Math.floor(Math.random() * JITO_TIP_ACCOUNTS.length)]),
    lamports: tipLamports,
  });
  const msg = new TransactionMessage({
    payerKey: keypair.publicKey,
    recentBlockhash: blockhash,
    instructions: [ix],
  }).compileToV0Message();
  const tx = new VersionedTransaction(msg);
  tx.sign([keypair]);
  return Buffer.from(tx.serialize());
}

export function signatureOf(raw) {
  const tx = VersionedTransaction.deserialize(raw);
  return bs58.encode(tx.signatures[0]);
}

export async function simulateRaw(raw) {
  const tx = VersionedTransaction.deserialize(raw);
  const sim = await getConnection().simulateTransaction(tx, {
    sigVerify: false,
    replaceRecentBlockhash: true,
  });
  const err = sim.value.err;
  const logs = sim.value.logs || [];
  const units = sim.value.unitsConsumed;
  const rentFail = isRentFail(err);
  const hard = isHardSimFailure(err, logs);
  return { err, logs, units, ok: !err, hardFail: hard, rentFail };
}

export function isRentFail(err) {
  if (!err) return false;
  return /InsufficientFundsForRent|insufficient lamports|insufficient funds/i.test(JSON.stringify(err));
}

function isHardSimFailure(err, logs) {
  if (!err) return false;
  if (isRentFail(err)) return false;
  const s = JSON.stringify(err) + (logs || []).join("\n");
  if (/AccountNotFound/i.test(s) && !/InstructionError/i.test(JSON.stringify(err))) return false;
  return true;
}

async function jitoJson(url, method, params) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(4000),
  });
  return res.json();
}

export async function sendFast({ buyRaw, tipRaw, jitoEnabled, tipInTx }) {
  const buyB58 = bs58.encode(buyRaw);
  const sig = signatureOf(buyRaw);

  const rpcSend = () =>
    getConnection().sendRawTransaction(buyRaw, { skipPreflight: true, maxRetries: 2 });

  if (!jitoEnabled) {
    const rpcSig = await rpcSend();
    return { signature: rpcSig, via: ["rpc"] };
  }

  const acks = [];
  const jitoTx = jitoJson(JITO_TX_URL, "sendTransaction", [buyB58, { encoding: "base58" }])
    .then((json) => {
      if (json.result) acks.push("jito-tx");
      return json.result || null;
    })
    .catch(() => null);

  const bundleJobs = [];
  if (tipRaw && !tipInTx) {
    const tipB58 = bs58.encode(tipRaw);
    for (const url of JITO_BUNDLES) {
      bundleJobs.push(
        jitoJson(url, "sendBundle", [[buyB58, tipB58]])
          .then((json) => {
            if (json.result) acks.push("jito-bundle");
            return json.result;
          })
          .catch(() => null)
      );
    }
  }

  await Promise.race([jitoTx, new Promise((r) => setTimeout(r, 350))]);
  void Promise.allSettled(bundleJobs);

  if (tipInTx) {
    rpcSend().catch(() => {});
    acks.push("rpc-with-tip");
  } else {
    setTimeout(() => {
      rpcSend().catch(() => {});
    }, 800);
  }

  return { signature: sig, via: acks.length ? acks : ["jito-unsigned-sig"] };
}

export async function confirmSig(signature, timeoutMs = 12_000) {
  const connection = getConnection();
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const st = await connection.getSignatureStatuses([signature], { searchTransactionHistory: true });
    const val = st.value[0];
    if (val?.err) return { ok: false, err: val.err, confirmationStatus: val.confirmationStatus };
    if (
      val?.confirmationStatus === "processed" ||
      val?.confirmationStatus === "confirmed" ||
      val?.confirmationStatus === "finalized"
    ) {
      return { ok: true, err: null, confirmationStatus: val.confirmationStatus };
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  return { ok: false, err: "timeout", confirmationStatus: "dropped" };
}

export async function getFillTokenDelta(signature, owner, mint) {
  const ownerStr = String(owner);
  const mintStr = String(mint);
  const start = Date.now();
  while (Date.now() - start < 8000) {
    try {
      const tx = await getConfirmedConnection().getTransaction(signature, {
        maxSupportedTransactionVersion: 0,
        commitment: "confirmed",
      });
      if (tx?.meta) {
        const pre = tx.meta.preTokenBalances || [];
        const post = tx.meta.postTokenBalances || [];
        const match = (b) => b.mint === mintStr && b.owner === ownerStr;
        const postB = post.find(match);
        const preB = pre.find(match);
        const postAmt = BigInt(postB?.uiTokenAmount?.amount || "0");
        const preAmt = BigInt(preB?.uiTokenAmount?.amount || "0");
        const delta = postAmt - preAmt;
        if (delta !== 0n || postB) return delta.toString();
      }
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return null;
}

export { TOKEN_2022_PROGRAM_ID, PublicKey };

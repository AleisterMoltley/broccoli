import {
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
  ComputeBudgetProgram,
  SystemProgram,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  createAssociatedTokenAccountIdempotentInstruction,
} from "@solana/spl-token";
import {
  PUMP_PROGRAM,
  PUMP_GLOBAL,
  PUMP_EVENT_AUTH,
  PUMP_FEE_PROGRAM,
  JITO_TIP_ACCOUNTS,
} from "./config.js";

export const PUMP_PROGRAM_PK = new PublicKey(PUMP_PROGRAM);
export const PUMP_GLOBAL_PK = new PublicKey(PUMP_GLOBAL);
export const PUMP_EVENT_AUTH_PK = new PublicKey(PUMP_EVENT_AUTH);
export const PUMP_FEE_PROGRAM_PK = new PublicKey(PUMP_FEE_PROGRAM);

export const BUY_DISC = Buffer.from([102, 6, 61, 18, 1, 218, 235, 234]);
export const BUY_EXACT_SOL_IN_DISC = Buffer.from([56, 252, 116, 8, 158, 223, 205, 95]);
export const SELL_DISC = Buffer.from([51, 230, 133, 164, 1, 127, 131, 173]);
export const BONDING_CURVE_DISC = Buffer.from([23, 183, 248, 55, 96, 216, 172, 96]);

export const FEE_RECIPIENTS = [
  "62qc2CNXwrYqQScmEdiZFFAnJR262PxWEuNQtxfafNgV",
  "7VtfL8fvgNfhz17qKRMjzQEXgbdpnHHHQRh54R9jP2RJ",
  "7hTckgnGnLQR6sdH7YkqFTAA7VwTfYFaZ6EhEsU3saCX",
  "9rPYyANsfQZw3DnDmKE3YCQF5E8oD89UXoHn9JFEhJUz",
  "AVmoTthdrX6tKt4nDjco2D775W2YK3sDhxPcMmzUAmTY",
  "CebN5WGQ4jvEPvsVU4EoHEpgzq1VV7AbicfhtW4xC9iM",
  "FWsW1xNtWscwNmKv6wVsU1iTzRN6wmmk3MjxRP5tT7hz",
  "G5UZAVbAf46s7cKWoyKu8kYTip9DGTpbLZ2qa9Aq69dP",
].map((s) => new PublicKey(s));

export const MAYHEM_FEE_RECIPIENTS = [
  "GesfTA3X2arioaHp8bbKdjG9vJtskViWACZoYvxp4twS",
  "4budycTjhs9fD6xw62VBducVTNgMgJJ5BgtKq7mAZwn6",
  "8SBKzEQU4nLSzcwF4a74F2iaUDQyTfjGndn6qUWBnrpR",
  "4UQeTP1T39KZ9Sfxzo3WR5skgsaP6NZa87BAkuazLEKH",
  "8sNeir4QsLsJdYpc9RZacohhK1Y5FLU3nC5LXgYB4aa6",
  "Fh9HmeLNUMVCvejxCtCL2DbYaRyBFVJ5xrWkLnMH6fdk",
  "463MEnMeGyJekNZFQSTUABBEbLnvMTALbT6ZmsxAbAdq",
  "6AUH3WEHucYZyC61hqpqYUWVto5qA5hjHuNQ32GNnNxA",
].map((s) => new PublicKey(s));

export const BUYBACK_FEE_RECIPIENTS = [
  "5YxQFdt3Tr9zJLvkFccqXVUwhdTWJQc1fFg2YPbxvxeD",
  "9M4giFFMxmFGXtc3feFzRai56WbBqehoSeRE5GK7gf7",
  "GXPFM2caqTtQYC2cJ5yJRi9VDkpsYZXzYdwYpGnLmtDL",
  "3BpXnfJaUTiwXnJNe7Ej1rcbzqTTQUvLShZaWazebsVR",
  "5cjcW9wExnJJiqgLjq7DEG75Pm6JBgE1hNv4B2vHXUW6",
  "EHAAiTxcdDwQ3U4bU6YcMsQGaekdzLS3B5SmYo46kJtL",
  "5eHhjP8JaYkz83CWwvGU2uMUXefd3AazWGx4gpcuEEYD",
  "A7hAgCzFw14fejgCp387JUJRMNyz4j89JKnhtKU8piqW",
].map((s) => new PublicKey(s));

export function bondingCurvePda(mint) {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("bonding-curve"), new PublicKey(mint).toBuffer()],
    PUMP_PROGRAM_PK
  )[0];
}

export function creatorVaultPda(creator) {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("creator-vault"), new PublicKey(creator).toBuffer()],
    PUMP_PROGRAM_PK
  )[0];
}

export function globalVolumePda() {
  return PublicKey.findProgramAddressSync([Buffer.from("global_volume_accumulator")], PUMP_PROGRAM_PK)[0];
}

export function userVolumePda(user) {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("user_volume_accumulator"), new PublicKey(user).toBuffer()],
    PUMP_PROGRAM_PK
  )[0];
}

export function feeConfigPda() {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("fee_config"), PUMP_PROGRAM_PK.toBuffer()],
    PUMP_FEE_PROGRAM_PK
  )[0];
}

export function bondingCurveV2Pda(mint) {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("bonding-curve-v2"), new PublicKey(mint).toBuffer()],
    PUMP_PROGRAM_PK
  )[0];
}

export function parseBondingCurve(data) {
  if (!data || data.length < 49) return null;
  const u64 = (off) => data.readBigUInt64LE(off);
  const complete = data[48] === 1;
  const creator = data.length >= 81 ? new PublicKey(data.subarray(49, 81)).toBase58() : null;
  const isMayhem = data.length > 81 ? data[81] === 1 : false;
  return {
    virtualTokenReserves: u64(8),
    virtualSolReserves: u64(16),
    realTokenReserves: u64(24),
    realSolReserves: u64(32),
    tokenTotalSupply: u64(40),
    complete,
    onCurve: !complete,
    creator,
    isMayhem,
    virtualSol: Number(u64(16)) / 1e9,
  };
}

export function quoteTokensOut(curve, spendableLamports, feeBps = 130) {
  if (!curve || curve.complete || curve.virtualSolReserves === 0n) return 0n;
  const spendable = BigInt(spendableLamports);
  const net = (spendable * 10000n) / (10000n + BigInt(feeBps));
  if (net <= 1n) return 0n;
  const vt = curve.virtualTokenReserves;
  const vs = curve.virtualSolReserves;
  return ((net - 1n) * vt) / (vs + net - 1n);
}

export function quoteSolOut(curve, tokens, feeBps = 130) {
  if (!curve || curve.complete || !tokens) return 0n;
  const t = BigInt(tokens);
  if (t <= 0n) return 0n;
  const vt = curve.virtualTokenReserves;
  const vs = curve.virtualSolReserves;
  if (vs === 0n) return 0n;
  // Sell into the curve (tokens in, SOL out), then take protocol fee from proceeds.
  const gross = (t * vs) / (vt + t);
  return (gross * 10000n) / (10000n + BigInt(feeBps));
}

export function minTokensOut(tokens, slippageBps) {
  const bps = BigInt(Math.max(0, Math.min(9999, slippageBps)));
  return (tokens * (10000n - bps)) / 10000n;
}

export function maxSolCost(lamports, slippageBps) {
  const bps = BigInt(Math.max(0, slippageBps));
  return (BigInt(lamports) * (10000n + bps)) / 10000n;
}

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function encodeU64Pair(disc, a, b, optionBool) {
  const extra = optionBool === undefined ? 0 : 1;
  const data = Buffer.alloc(8 + 8 + 8 + extra);
  disc.copy(data, 0);
  data.writeBigUInt64LE(BigInt(a), 8);
  data.writeBigUInt64LE(BigInt(b), 16);
  if (extra) data.writeUInt8(optionBool ? 1 : 0, 24);
  return data;
}

function buyAccountMetas({ user, mint, creator, tokenProgram, mayhem }) {
  const mintPk = new PublicKey(mint);
  const userPk = new PublicKey(user);
  const curve = bondingCurvePda(mint);
  const tokenProg = tokenProgram;
  const associatedBonding = getAssociatedTokenAddressSync(mintPk, curve, true, tokenProg);
  const associatedUser = getAssociatedTokenAddressSync(mintPk, userPk, false, tokenProg);
  const creatorPk = creator ? new PublicKey(creator) : userPk;
  const feeRecipient = mayhem ? pick(MAYHEM_FEE_RECIPIENTS) : pick(FEE_RECIPIENTS);
  const buyback = pick(BUYBACK_FEE_RECIPIENTS);

  const keys = [
    { pubkey: PUMP_GLOBAL_PK, isSigner: false, isWritable: false },
    { pubkey: feeRecipient, isSigner: false, isWritable: true },
    { pubkey: mintPk, isSigner: false, isWritable: false },
    { pubkey: curve, isSigner: false, isWritable: true },
    { pubkey: associatedBonding, isSigner: false, isWritable: true },
    { pubkey: associatedUser, isSigner: false, isWritable: true },
    { pubkey: userPk, isSigner: true, isWritable: true },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    { pubkey: tokenProg, isSigner: false, isWritable: false },
    { pubkey: creatorVaultPda(creatorPk), isSigner: false, isWritable: true },
    { pubkey: PUMP_EVENT_AUTH_PK, isSigner: false, isWritable: false },
    { pubkey: PUMP_PROGRAM_PK, isSigner: false, isWritable: false },
    { pubkey: globalVolumePda(), isSigner: false, isWritable: false },
    { pubkey: userVolumePda(userPk), isSigner: false, isWritable: true },
    { pubkey: feeConfigPda(), isSigner: false, isWritable: false },
    { pubkey: PUMP_FEE_PROGRAM_PK, isSigner: false, isWritable: false },
    { pubkey: bondingCurveV2Pda(mint), isSigner: false, isWritable: true },
    { pubkey: buyback, isSigner: false, isWritable: true },
  ];
  return { keys, associatedUser, curve, mintPk, userPk, tokenProg };
}

export function buildBuyIx({ user, mint, creator, tokenProgram, tokenAmount, maxSol, mayhem = false }) {
  const { keys, associatedUser, curve } = buyAccountMetas({ user, mint, creator, tokenProgram, mayhem });
  const data = encodeU64Pair(BUY_DISC, tokenAmount, maxSol, 0);
  return {
    ix: new TransactionInstruction({ programId: PUMP_PROGRAM_PK, keys, data }),
    associatedUser,
    curve,
    dataLen: data.length,
    accountCount: keys.length,
  };
}

export function buildBuyExactSolInIx({ user, mint, creator, tokenProgram, spendableLamports, minOut, mayhem = false }) {
  const { keys, associatedUser, curve } = buyAccountMetas({ user, mint, creator, tokenProgram, mayhem });
  const data = encodeU64Pair(BUY_EXACT_SOL_IN_DISC, spendableLamports, minOut, 0);
  return {
    ix: new TransactionInstruction({ programId: PUMP_PROGRAM_PK, keys, data }),
    associatedUser,
    curve,
    dataLen: data.length,
    accountCount: keys.length,
  };
}

export function buildSellIx({ user, mint, creator, tokenProgram, tokenAmount, minSol, mayhem = false }) {
  const mintPk = new PublicKey(mint);
  const userPk = new PublicKey(user);
  const curve = bondingCurvePda(mint);
  const associatedBonding = getAssociatedTokenAddressSync(mintPk, curve, true, tokenProgram);
  const associatedUser = getAssociatedTokenAddressSync(mintPk, userPk, false, tokenProgram);
  const creatorPk = creator ? new PublicKey(creator) : userPk;
  const feeRecipient = mayhem ? pick(MAYHEM_FEE_RECIPIENTS) : pick(FEE_RECIPIENTS);
  const buyback = pick(BUYBACK_FEE_RECIPIENTS);

  const keys = [
    { pubkey: PUMP_GLOBAL_PK, isSigner: false, isWritable: false },
    { pubkey: feeRecipient, isSigner: false, isWritable: true },
    { pubkey: mintPk, isSigner: false, isWritable: false },
    { pubkey: curve, isSigner: false, isWritable: true },
    { pubkey: associatedBonding, isSigner: false, isWritable: true },
    { pubkey: associatedUser, isSigner: false, isWritable: true },
    { pubkey: userPk, isSigner: true, isWritable: true },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    { pubkey: creatorVaultPda(creatorPk), isSigner: false, isWritable: true },
    { pubkey: tokenProgram, isSigner: false, isWritable: false },
    { pubkey: PUMP_EVENT_AUTH_PK, isSigner: false, isWritable: false },
    { pubkey: PUMP_PROGRAM_PK, isSigner: false, isWritable: false },
    { pubkey: feeConfigPda(), isSigner: false, isWritable: false },
    { pubkey: PUMP_FEE_PROGRAM_PK, isSigner: false, isWritable: false },
    { pubkey: userVolumePda(userPk), isSigner: false, isWritable: true },
    { pubkey: bondingCurveV2Pda(mint), isSigner: false, isWritable: true },
    { pubkey: buyback, isSigner: false, isWritable: true },
  ];
  const data = encodeU64Pair(SELL_DISC, tokenAmount, minSol);
  return {
    ix: new TransactionInstruction({ programId: PUMP_PROGRAM_PK, keys, data }),
    associatedUser,
    dataLen: data.length,
    accountCount: keys.length,
  };
}

export function compileSignedTx({ payer, ixs, blockhash, jitoTipLamports = 0 }) {
  const user = payer.publicKey;
  const list = ixs.slice();
  if (jitoTipLamports > 0) {
    list.push(
      SystemProgram.transfer({
        fromPubkey: user,
        toPubkey: new PublicKey(JITO_TIP_ACCOUNTS[Math.floor(Math.random() * JITO_TIP_ACCOUNTS.length)]),
        lamports: jitoTipLamports,
      })
    );
  }
  const msg = new TransactionMessage({
    payerKey: user,
    recentBlockhash: blockhash,
    instructions: list,
  }).compileToV0Message();
  const tx = new VersionedTransaction(msg);
  tx.sign([payer]);
  return { tx, raw: Buffer.from(tx.serialize()), tipInTx: jitoTipLamports > 0 };
}

export function pumpBuyInstructions({
  user,
  mint,
  creator,
  tokenProgram,
  kind,
  spendableLamports,
  tokenAmount,
  minOut,
  maxSol,
  mayhem,
  computeUnits = 250_000,
  computePriceMicro = 50_000,
}) {
  const mintPk = new PublicKey(mint);
  const userPk = new PublicKey(user);
  const ata = getAssociatedTokenAddressSync(mintPk, userPk, false, tokenProgram);
  const built =
    kind === "buy"
      ? buildBuyIx({ user, mint, creator, tokenProgram, tokenAmount, maxSol, mayhem })
      : kind === "sell"
        ? buildSellIx({ user, mint, creator, tokenProgram, tokenAmount, minSol: minOut, mayhem })
        : buildBuyExactSolInIx({ user, mint, creator, tokenProgram, spendableLamports, minOut, mayhem });

  const ixs = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: computeUnits }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: computePriceMicro }),
  ];
  if (kind !== "sell") {
    ixs.push(createAssociatedTokenAccountIdempotentInstruction(userPk, ata, userPk, mintPk, tokenProgram));
  }
  ixs.push(built.ix);
  return { ixs, built, ata };
}

export function tokenProgramFromOwner(owner) {
  const s = typeof owner === "string" ? owner : owner.toBase58();
  if (s === TOKEN_2022_PROGRAM_ID.toBase58()) return TOKEN_2022_PROGRAM_ID;
  if (s === TOKEN_PROGRAM_ID.toBase58()) return TOKEN_PROGRAM_ID;
  return null;
}

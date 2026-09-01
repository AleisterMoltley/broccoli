import { Keypair, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";

export function loadKeypair(secret) {
  if (!secret) return null;
  const raw = String(secret).trim();
  try {
    if (raw.startsWith("[")) {
      const arr = Uint8Array.from(JSON.parse(raw));
      return Keypair.fromSecretKey(arr);
    }
    const decoded = bs58.decode(raw);
    return Keypair.fromSecretKey(decoded);
  } catch (err) {
    throw new Error(`Invalid PRIVATE_KEY: ${err.message}`);
  }
}

export function isPubkey(str) {
  try {
    new PublicKey(str);
    return true;
  } catch {
    return false;
  }
}

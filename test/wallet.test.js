import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@solana/web3.js";
import bs58 from "bs58";
import { loadKeypair } from "../src/wallet.js";

test("loadKeypair returns null for empty secret", () => {
  assert.equal(loadKeypair(""), null);
  assert.equal(loadKeypair(null), null);
});

test("loadKeypair accepts 64-byte JSON secret and 32-byte seed", () => {
  const kp = Keypair.generate();
  const fromJson = loadKeypair(JSON.stringify([...kp.secretKey]));
  assert.equal(fromJson.publicKey.toBase58(), kp.publicKey.toBase58());

  const seed = kp.secretKey.slice(0, 32);
  const fromSeed = loadKeypair(JSON.stringify([...seed]));
  assert.equal(fromSeed.publicKey.toBase58(), kp.publicKey.toBase58());
});

test("loadKeypair accepts base58 secret and 32-byte seed", () => {
  const kp = Keypair.generate();
  const fromB58 = loadKeypair(bs58.encode(kp.secretKey));
  assert.equal(fromB58.publicKey.toBase58(), kp.publicKey.toBase58());

  const fromSeed = loadKeypair(bs58.encode(kp.secretKey.slice(0, 32)));
  assert.equal(fromSeed.publicKey.toBase58(), kp.publicKey.toBase58());
});

test("loadKeypair throws on garbage", () => {
  assert.throws(() => loadKeypair("not-a-key"), /Invalid PRIVATE_KEY/);
});

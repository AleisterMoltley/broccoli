import { config as loadEnv } from "dotenv";
import { resolve } from "path";

loadEnv();

function num(name, fallback) {
  const v = process.env[name];
  if (v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function bool(name, fallback) {
  const v = process.env[name];
  if (v === undefined || v === "") return fallback;
  return ["1", "true", "yes", "on"].includes(v.toLowerCase());
}

const heliusKey = process.env.HELIUS_API_KEY || "";
const rpcFromEnv = process.env.RPC_URL || "";

export const config = {
  port: Number(process.env.PORT || 8080),
  dataDir: resolve(process.env.DATA_DIR || "./data"),
  adminToken: process.env.ADMIN_TOKEN || "",
  tradingMode: (process.env.TRADING_MODE || "paper").toLowerCase() === "live" ? "live" : "paper",
  privateKey: (process.env.PRIVATE_KEY || "").trim(),
  rpcUrl:
    rpcFromEnv ||
    (heliusKey ? `https://mainnet.helius-rpc.com/?api-key=${heliusKey}` : "https://api.mainnet-beta.solana.com"),
  heliusApiKey: heliusKey,
  buySol: num("BUY_SOL", 0.05),
  maxBuySol: num("MAX_BUY_SOL", 0.5),
  dailyMaxSol: num("DAILY_MAX_SOL", 2),
  slippageBps: num("SLIPPAGE_BPS", 1500),
  priorityFeeSol: num("PRIORITY_FEE_SOL", 0.001),
  jitoTipSol: num("JITO_TIP_SOL", 0.0005),
  jitoEnabled: bool("JITO_ENABLED", true),
  simulateBeforeSend: bool("SIMULATE_BEFORE_SEND", false),
  confirmTimeoutMs: num("CONFIRM_TIMEOUT_MS", 12_000),
  requireRevokedMint: bool("REQUIRE_REVOKED_MINT", false),
  requireRevokedFreeze: bool("REQUIRE_REVOKED_FREEZE", false),
  minLiqUsd: num("MIN_LIQ_USD", 0),
  maxMcUsd: num("MAX_MC_USD", 0),
  jupiterApiKey: process.env.JUPITER_API_KEY || "",
  jupiterQuoteUrl: process.env.JUPITER_QUOTE_URL || "https://lite-api.jup.ag/swap/v1/quote",
  jupiterSwapUrl: process.env.JUPITER_SWAP_URL || "https://lite-api.jup.ag/swap/v1/swap",
  twitterProvider: process.env.TWITTER_PROVIDER?.trim() || "auto",
  blipbirdApiKey: process.env.BLIPBIRD_API_KEY?.trim() || "",
  twitterapiIoKey: process.env.TWITTERAPI_IO_KEY || "",
  twitterBearer: process.env.TWITTER_BEARER_TOKEN || "",
  pollMs: Math.max(400, num("POLL_MS", 800)),
  exitMs: Math.max(400, num("EXIT_MS", 400)),
  discordWebhook: process.env.DISCORD_WEBHOOK_URL || "",
};

export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

export const PUMP_PROGRAM = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
export const PUMP_GLOBAL = "4wTV1YmiEkRvAtNtsSGPtUrqRYQMe5SKy2uB4Jjaxnjf";
export const PUMP_EVENT_AUTH = "Ce6TQqeHC9p8KetsN6JsjHK7UTZk7nasjjnr7XxXp9F1";
export const PUMP_FEE_PROGRAM = "pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ";

export const SKIP_MINTS = new Set([
  SOL_MINT,
  USDC_MINT,
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "11111111111111111111111111111111",
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  "ComputeBudget111111111111111111111111111111",
  "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
  "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
  PUMP_PROGRAM,
  PUMP_GLOBAL,
]);

export const JITO_TIP_ACCOUNTS = [
  "96gYZGLnJYVFmbjzopPSU6QiSLE5N7z7pysKmF7C6ZQU",
  "HFqU5x63VTqvQss8hp11i4wVV8bD44PvwucfZ2bU7gRe",
  "Cw8CFyM9FkoMi7K7Crf6HNQqf4uEMzpKw6QNghXLvLkY",
  "ADaUMid9yfUytqMBgopwUi6LiLezVfTGNmoLa3f5u1AH",
  "DfXygSm4jCyNCybVYYK6DwvWqjKee8pbDmJGcLWNDXjh",
  "ADuUkR4vqLUMWXxW9gh6D6L8pMSawimctcNZ5pGwDcEt",
  "DttWaMuVvTiduZRnguLF7jNxTgiMBZ1hyAumKUiL2KRL",
  "3AVi9Tg9Uo68tJfuvoKvqk4C6fGqksskoSzZ5e9RvHP",
];

export const JITO_TX_URL = process.env.JITO_TX_URL || "https://mainnet.block-engine.jito.wtf/api/v1/transactions";

export const SNIPER_TYPES = [
  {
    id: "ca",
    name: "CA Sniper",
    description: "Auto-buy when CA is detected from specific accounts",
    icon: "crosshair",
    tone: "orange",
  },
  {
    id: "keyword",
    name: "Keyword Sniper",
    description: "Buy when specific users mention a keyword (case insensitive)",
    icon: "target",
    tone: "blue",
  },
  {
    id: "image",
    name: "Image Sniper",
    description: "Buy when a watched account interacts with a specific image",
    icon: "image",
    tone: "pink",
  },
  {
    id: "interaction",
    name: "Interaction Sniper",
    description: "Buy when a watched account interacts with another user",
    icon: "chat",
    tone: "purple",
  },
  {
    id: "post_interaction",
    name: "Post Interaction Sniper",
    description: "Buy when a watched account interacts with a specific post",
    icon: "hash",
    tone: "magenta",
  },
  {
    id: "activity",
    name: "Activity Sniper",
    description: "Auto-buy when any activity is detected from specific accounts",
    icon: "bolt",
    tone: "teal",
  },
];

export const ACTIVITY_TYPES = [
  "tweet",
  "reply",
  "quote",
  "retweet",
  "like",
  "follow",
  "pfp",
  "banner",
  "pin",
  "bio",
];

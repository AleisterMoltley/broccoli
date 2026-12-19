# Broccoli — Solana social sniper

24/7 Railway service that snipes Solana tokens from X/Twitter **and** runs a fomo-style terminal: discover, charts, social feed, leaderboard, watchlist, theses, and one-click buy.

When a watched X account posts a contract address (or a keyword, image, interaction, …), the engine extracts the mint, applies optional safety filters, and routes the buy:

1. **Pump.fun bonding curve / PumpSwap** via PumpPortal `trade-local` (signed locally; the private key never leaves this server)
2. Fallback **Jupiter Swap v1** (`lite-api.jup.ag`) for migrated / AMM tokens
3. Optional **Jito** block engine

Default mode is **paper** — nothing is sent on-chain until `TRADING_MODE=live` and `PRIVATE_KEY` are set.

## What we took from fomo.family

fomo.family is a social trading app (feed of real trades, leaderboard, follow/alerts, token pages with charts and theses, trending, quick buy). Broccoli is the self-hosted competitor on **your** wallet and snipers — not their custodial gasless stack.

| fomo.family | Broccoli |
|---|---|
| Social feed of buys/sells | Live feed of your sniper fills + X signals |
| Leaderboard of traders | Leaderboard of watched X accounts (fills, quotes, PnL) |
| Follow + alerts | Follow creates a CA sniper on that handle |
| Token chart + trade markers | GeckoTerminal OHLCV canvas + Dexscreener embed + your markers |
| Theses on the chart | Local theses stored on `/data` |
| Trending tokens | Dexscreener Solana token-boosts |
| One-click buy | Quick buy from the chart (paper or live) |
| Apple Pay / gasless / perps / Base | Not copied — we stay self-custodial Solana |

## Status machine (the UI does not fake fills)

| Status | Meaning |
|---|---|
| `submitted` | Tx sent, **not** confirmed yet |
| `filled` | `getSignatureStatuses` with no `err` (processed/confirmed) |
| `failed` / `dropped` | Send error, on-chain `err`, or confirm timeout |
| `paper-quoted` | Quote / curve estimate only — **not** a fill |
| `paper-no-route` | No market — does not count as a buy |
| `skipped` | not-a-mint, already-bought, daily-max, in-flight |

Live buy: local `buy_exact_sol_in` + PumpPortal + Jupiter in parallel. Jito tip rides in the local Pump tx or as a bundle. `filled` only after confirm. `markSeen` only after land. First Twitter poll is warmup (no historical buys). `t.co` links are expanded. TP/SL/timeout tick on `EXIT_MS`.

## Sniper types

| Type | Trigger | Buy |
|---|---|---|
| **CA Sniper** | Watched account posts a Solana CA (pump.fun / Dexscreener / Axiom / Padre / GMGN links too) | that mint |
| **Keyword Sniper** | Account mentions a keyword (case-insensitive, exact/partial) | CA in the tweet **or** a fixed mint |
| **Image Sniper** | Account interacts with a reference image URL (twimg normalized) | CA or fixed mint |
| **Interaction Sniper** | Account replies / quotes / mentions a target user | CA or fixed mint |
| **Post Interaction Sniper** | Account replies / quotes / likes a specific post id | CA or fixed mint |
| **Activity Sniper** | Any activity (tweet, reply, quote, rt, like, follow, pfp, banner, pin, bio) | CA or fixed mint |

The server runs 24/7. The browser does not need to stay open.

## Railway deploy

Repo: `AleisterMoltley/broccoli`. Source is at the repo root (not a zip).

1. Railway **New Project → Deploy from GitHub** → this repo, root `/`.
2. Add a volume, mount `/data`.
3. Set variables (at least the ones below).
4. Healthcheck is `/health`.

```bash
# required
TRADING_MODE=paper          # paper | live
DATA_DIR=/data

# live trading
PRIVATE_KEY=                # base58 secret or JSON byte array
RPC_URL=https://mainnet.helius-rpc.com/?api-key=...
# or
HELIUS_API_KEY=

# X feed. Auto keeps the existing order (legacy key, then official bearer).
# TwitterAPI.io has shut down. Remove the old key to use an official bearer.
# For paid timeline polling set TWITTER_PROVIDER=blipbird and BLIPBIRD_API_KEY.
# Check POLL_MS in paper mode first. Each poll can bill a full page per handle,
# including previously seen posts. Missing selected key leaves ingest available.
TWITTER_PROVIDER=auto
BLIPBIRD_API_KEY=
TWITTERAPI_IO_KEY=
TWITTER_BEARER_TOKEN=
POLL_MS=2500

# optional
ADMIN_TOKEN=                # protects /api/* and /ws. UI stays public; pass /?token=...
DISCORD_WEBHOOK_URL=
JITO_ENABLED=false
JUPITER_API_KEY=
BUY_SOL=0.05
MAX_BUY_SOL=0.5
DAILY_MAX_SOL=2
SLIPPAGE_BPS=1500
PRIORITY_FEE_SOL=0.001
```

`Dockerfile` is Railway-ready. Nixpacks fallback exists (`nixpacks.toml`).

## Local

```bash
git clone https://github.com/AleisterMoltley/broccoli.git
cd broccoli
cp .env.example .env
npm install
npm test
npm start
# http://localhost:8080
```

UI: **Demo signal** creates a CA sniper on `@demo_kol` and fires WIF — in paper mode a Jupiter quote, not a fake fill. Discover / Chart / Feed / Leaderboard sit next to Snipers.

## Ingest without a Twitter API

```bash
curl -X POST localhost:8080/api/ingest \
  -H 'content-type: application/json' \
  -d '{
    "username": "ansem",
    "type": "tweet",
    "text": "https://pump.fun/coin/YourMintHere1111111111111111111111111111111"
  }'
```

Point nitter, twitterapi.io webhooks, your own scrapers, or Discord bridges at that endpoint.

## On-chain notes

- Mints are validated as real `PublicKey`s; SOL/USDC/USDT and system programs are dropped.
- Pump.fun curve PDA: `["bonding-curve", mint]` on `6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P`.
- Optional safety: mint/freeze authority, min liquidity, max market cap via Dexscreener (fail closed if Dexscreener is down).
- `Buy same CA only once` and `Disable after success` match the original sniper menu.
- Daily cap `DAILY_MAX_SOL` plus per-snipe `MAX_BUY_SOL`. Submitted live buys reserve the cap; failed/dropped releases it.
- Live mode **does not start** without a valid `PRIVATE_KEY`, and refuses public RPC unless `ALLOW_PUBLIC_RPC=1`.

No key is logged. For production: a dedicated sniper wallet, Helius/Triton RPC, `ADMIN_TOKEN` set.

Paper mode is for wiring and charts. Profit on live fills is **not** guaranteed — 15% default slippage is fill-first, not edge-first.

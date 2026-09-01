# Solana X Auto-Sniper

24/7 Railway-Service, der das Auto-Sniper-Menü (CA / Keyword / Image / Interaction / Post Interaction / Activity) nachbaut und auf **Solana mainnet** kauft.

Wenn ein getrackter X-Account eine Contract Address postet (oder ein Keyword, ein Bild, eine Interaktion, …), extrahiert der Engine die Mint, prüft optional Safety-Filter und routed den Buy:

1. **Pump.fun Bonding Curve / PumpSwap** über PumpPortal `trade-local` (lokal signiert, Key verlässt den Server nicht Richtung PumpPortal außer der Public Key)
2. Fallback **Jupiter Swap v1** (`lite-api.jup.ag`) für migrierte / AMM-Token
3. Optional **Jito** block engine

Default ist **paper** — es wird nichts on-chain gesendet, bis `TRADING_MODE=live` und `PRIVATE_KEY` gesetzt sind.

Status-Maschine (UI lügt nicht mehr):

| Status | Bedeutung |
|---|---|
| `submitted` | Tx gesendet, **noch nicht** bestätigt |
| `filled` | `getSignatureStatuses` ohne `err` (processed/confirmed) |
| `failed` / `dropped` | Send-Fehler, on-chain `err`, oder Confirm-Timeout |
| `paper-quoted` | Nur Quote/Curve-Estimate, **kein** Fill |
| `paper-no-route` | Kein Markt — zählt nicht als Buy |
| `skipped` | not-a-mint, already-bought, daily-max, in-flight |

Live-Buy: lokale `buy_exact_sol_in` + PumpPortal + Jupiter **parallel** (`Promise.any`). Jito-Tip liegt in der lokalen Pump-Tx bzw. als Bundle. Confirm erst dann `filled`. `markSeen` erst nach Land. Erster Twitter-Poll ist Warmup (keine Historie-Käufe). `t.co` wird expandiert. TP/SL/Timeout laufen alle 3s.

## Sniper-Typen

| Typ | Trigger | Buy |
|---|---|---|
| **CA Sniper** | Getrackter Account postet eine Solana-CA (auch pump.fun / Dexscreener / Axiom / Padre / GMGN Links) | diese Mint |
| **Keyword Sniper** | Account erwähnt Keyword (case-insensitive, exact/partial) | CA im Tweet **oder** fixe Mint |
| **Image Sniper** | Account interagiert mit einer Referenz-Image-URL (twimg normalisiert) | CA oder fixe Mint |
| **Interaction Sniper** | Account antwortet / quoted / mentioned einen Target-User | CA oder fixe Mint |
| **Post Interaction Sniper** | Account replied / quoted / liked eine konkrete Post-ID | CA oder fixe Mint |
| **Activity Sniper** | Beliebige Activity (tweet, reply, quote, rt, like, follow, pfp, banner, pin, bio) | CA oder fixe Mint |

24/7 läuft auf dem Server (Railway). Browser muss nicht offen bleiben.

## Railway Deploy

Repo: `AleisterMoltley/broccoli`. Source liegt im Repo-Root (nicht als Zip).

1. Railway **New Project → Deploy from GitHub** → dieses Repo, Root = `/`.
2. Volume anlegen, Mount `/data`.
3. Variables setzen (mindestens die unteren).
4. Healthcheck ist `/health`.

```bash
# Pflicht
TRADING_MODE=paper          # paper | live
DATA_DIR=/data

# Live-Trading
PRIVATE_KEY=                # base58 secret oder JSON-byte-array
RPC_URL=https://mainnet.helius-rpc.com/?api-key=...
# oder
HELIUS_API_KEY=

# X-Feed (eins davon). Ohne Key geht Ingest-Webhook + Demo-Signal.
TWITTERAPI_IO_KEY=
TWITTER_BEARER_TOKEN=
POLL_MS=2500

# Optional
ADMIN_TOKEN=                # schützt /api/* und /ws. UI bleibt öffentlich; Token via /?token=... 
DISCORD_WEBHOOK_URL=
JITO_ENABLED=false
JUPITER_API_KEY=
BUY_SOL=0.05
MAX_BUY_SOL=0.5
DAILY_MAX_SOL=2
SLIPPAGE_BPS=1500
PRIORITY_FEE_SOL=0.001
```

`Dockerfile` ist Railway-ready. Nixpacks fallback existiert (`nixpacks.toml`).

## Lokal

```bash
git clone https://github.com/AleisterMoltley/broccoli.git
cd broccoli
cp .env.example .env
npm install
npm test
npm start
# http://localhost:8080
```

UI: **Demo signal** legt einen CA-Sniper auf `@demo_kol` an und feuert WIF — in paper mode ein Paper-Fill über Jupiter-Quote.

## Ingest ohne Twitter-API

```bash
curl -X POST localhost:8080/api/ingest \
  -H 'content-type: application/json' \
  -d '{
    "username": "ansem",
    "type": "tweet",
    "text": "https://pump.fun/coin/YourMintHere1111111111111111111111111111111"
  }'
```

Damit kannst du nitter, twitterapi.io-Webhooks, eigene Scraper oder Discord-Bridges davorsetzen.

## On-chain Notes

- Mints werden als echte `PublicKey`s validiert; SOL/USDC/USDT und System-Programme werden verworfen.
- Pump.fun Curve-PDA: `["bonding-curve", mint]` auf `6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P`.
- Safety (optional): mint/freeze authority, min liquidity, max market cap via Dexscreener.
- `Buy same CA only once` und `Disable after success` wie im Original.
- Daily cap `DAILY_MAX_SOL` plus per-snipe `MAX_BUY_SOL`.
- Live-Mode startet **nicht** ohne gültigen `PRIVATE_KEY`.

Kein Key wird geloggt. Für Production: separates Sniper-Wallet, Helius/Triton RPC, `ADMIN_TOKEN` setzen.

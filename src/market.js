const DEX_TOKEN = "https://api.dexscreener.com/latest/dex/tokens/";
const DEX_SEARCH = "https://api.dexscreener.com/latest/dex/search?q=";
const DEX_BOOSTS = "https://api.dexscreener.com/token-boosts/top/v1";
const GECKO_OHLCV = (pair) =>
  `https://api.geckoterminal.com/api/v2/networks/solana/pools/${pair}/ohlcv/minute?aggregate=5&limit=120`;

const cache = new Map();

function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}

async function getJson(url, timeoutMs = 8000) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: { accept: "application/json" },
  });
  if (!res.ok) throw new Error(`http ${res.status}`);
  return res.json();
}

export function pickSolPair(json) {
  const pairs = (json?.pairs || []).filter((p) => String(p.chainId || "").toLowerCase() === "solana");
  if (!pairs.length) return null;
  pairs.sort((a, b) => Number(b.liquidity?.usd || 0) - Number(a.liquidity?.usd || 0));
  return pairs[0];
}

export function pairToCard(p, extra = {}) {
  if (!p) return null;
  const base = p.baseToken || {};
  return {
    mint: base.address || extra.mint || "",
    symbol: base.symbol || extra.symbol || "?",
    name: base.name || extra.name || "",
    priceUsd: Number(p.priceUsd || 0),
    marketCap: Number(p.marketCap || p.fdv || 0),
    liquidityUsd: Number(p.liquidity?.usd || 0),
    volume24h: Number(p.volume?.h24 || 0),
    priceChange24h: Number(p.priceChange?.h24 || 0),
    priceChange1h: Number(p.priceChange?.h1 || 0),
    pairAddress: p.pairAddress || "",
    dex: p.dexId || "",
    pairUrl: p.url || "",
    imageUrl: p.info?.imageUrl || extra.imageUrl || "",
    chartEmbed: p.pairAddress
      ? `https://dexscreener.com/solana/${p.pairAddress}?embed=1&theme=dark&trades=1&info=0`
      : "",
  };
}

export async function fetchTokenCard(mint) {
  return cached(`token:${mint}`, 15_000, async () => {
    try {
      const json = await getJson(DEX_TOKEN + encodeURIComponent(mint));
      const card = pairToCard(pickSolPair(json), { mint });
      return card || { mint, symbol: null, name: null, priceUsd: 0, marketCap: 0, liquidityUsd: 0, pairAddress: "" };
    } catch {
      return { mint, symbol: null, name: null, priceUsd: 0, marketCap: 0, liquidityUsd: 0, pairAddress: "" };
    }
  });
}

export async function fetchTrending(limit = 12) {
  return cached("trending", 30_000, async () => {
    try {
      const boosts = await getJson(DEX_BOOSTS);
      const sol = (Array.isArray(boosts) ? boosts : [])
        .filter((b) => String(b.chainId || "").toLowerCase() === "solana" && b.tokenAddress)
        .slice(0, limit);
      const cards = [];
      for (const b of sol) {
        const card = await fetchTokenCard(b.tokenAddress);
        if (card?.mint) {
          cards.push({
            ...card,
            imageUrl: card.imageUrl || b.icon || "",
            boostUrl: b.url || "",
            description: b.description || "",
          });
        }
      }
      return cards;
    } catch {
      return [];
    }
  });
}

export async function searchTokens(q, limit = 12) {
  const query = String(q || "").trim();
  if (query.length < 2) return [];
  try {
    const json = await getJson(DEX_SEARCH + encodeURIComponent(query));
    const seen = new Set();
    const out = [];
    for (const p of json.pairs || []) {
      if (String(p.chainId || "").toLowerCase() !== "solana") continue;
      const mint = p.baseToken?.address;
      if (!mint || seen.has(mint)) continue;
      seen.add(mint);
      const card = pairToCard(p, { mint });
      if (card) out.push(card);
      if (out.length >= limit) break;
    }
    return out;
  } catch {
    return [];
  }
}

export function parseOhlcvList(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((row) => ({
      t: Number(row[0]) * 1000,
      o: Number(row[1]),
      h: Number(row[2]),
      l: Number(row[3]),
      c: Number(row[4]),
      v: Number(row[5] || 0),
    }))
    .filter((b) => Number.isFinite(b.c) && b.c > 0);
}

export async function fetchOhlcv(mint) {
  const card = await fetchTokenCard(mint);
  if (!card?.pairAddress) return { mint, pairAddress: "", bars: [], card };
  try {
    const json = await getJson(GECKO_OHLCV(card.pairAddress), 10_000);
    const list = json?.data?.attributes?.ohlcv_list || [];
    return { mint, pairAddress: card.pairAddress, bars: parseOhlcvList(list), card };
  } catch {
    return { mint, pairAddress: card.pairAddress, bars: [], card };
  }
}

export function buildFeed({ events = [], trades = [], limit = 80 } = {}) {
  const items = [];
  for (const t of trades) {
    items.push({
      id: t.id,
      kind: "trade",
      ts: t.ts,
      username: t.username || "you",
      side: t.side,
      status: t.status,
      mint: t.mint,
      solIn: t.solIn,
      reason: t.reason,
      signature: t.signature,
      sniperType: t.sniperType,
      route: t.route,
    });
  }
  for (const e of events) {
    items.push({
      id: e.id,
      kind: "signal",
      ts: e.ts,
      username: e.username || "",
      text: e.text || "",
      tweetType: e.tweetType || e.kind,
      url: e.url || "",
    });
  }
  items.sort((a, b) => Date.parse(b.ts || 0) - Date.parse(a.ts || 0));
  return items.slice(0, limit);
}

export function buildLeaderboard({ trades = [], positions = [], snipers = [] } = {}) {
  const sniperById = new Map((snipers || []).map((s) => [s.id, s]));
  const map = new Map();

  function row(username) {
    const key = String(username || "you").replace(/^@/, "").toLowerCase() || "you";
    if (!map.has(key)) {
      map.set(key, {
        username: key,
        trades: 0,
        filled: 0,
        quotes: 0,
        failed: 0,
        solIn: 0,
        mints: new Set(),
        pnlPctSum: 0,
        pnlN: 0,
        following: false,
      });
    }
    return map.get(key);
  }

  for (const t of trades) {
    const r = row(t.username);
    r.trades += 1;
    if (t.status === "filled") r.filled += 1;
    if (t.status === "paper-quoted") r.quotes += 1;
    if (t.status === "failed" || t.status === "dropped") r.failed += 1;
    r.solIn += Number(t.solIn || 0);
    if (t.mint) r.mints.add(t.mint);
  }

  for (const p of positions) {
    const sniper = sniperById.get(p.sniperId);
    const handle = sniper?.accounts?.[0] || "you";
    const r = row(handle);
    if (p.mint) r.mints.add(p.mint);
    if (p.lastPnlPct != null && Number.isFinite(Number(p.lastPnlPct))) {
      r.pnlPctSum += Number(p.lastPnlPct);
      r.pnlN += 1;
    }
  }

  for (const s of snipers) {
    if (s.enabled === false) continue;
    for (const a of s.accounts || []) {
      const r = row(a);
      r.following = true;
    }
  }

  return [...map.values()]
    .map((r) => ({
      username: r.username,
      trades: r.trades,
      filled: r.filled,
      quotes: r.quotes,
      failed: r.failed,
      solIn: Number(r.solIn.toFixed(4)),
      tokens: r.mints.size,
      avgPnlPct: r.pnlN ? r.pnlPctSum / r.pnlN : 0,
      following: r.following,
      score: r.filled * 3 + r.quotes + r.solIn,
    }))
    .sort((a, b) => b.score - a.score || b.avgPnlPct - a.avgPnlPct)
    .slice(0, 40);
}

export function markersForMint(trades, mint) {
  return (trades || [])
    .filter((t) => t.mint === mint && (t.status === "filled" || t.status === "paper-quoted" || t.status === "paper-sold"))
    .map((t) => ({
      ts: Date.parse(t.ts || 0),
      side: t.side,
      status: t.status,
      username: t.username || "you",
      solIn: t.solIn,
    }));
}

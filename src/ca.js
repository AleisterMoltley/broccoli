import { PublicKey } from "@solana/web3.js";
import { SKIP_MINTS } from "./config.js";

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BASE58_RE = /[1-9A-HJ-NP-Za-km-z]{32,44}/g;

const URL_EXTRACTORS = [
  /pump\.fun\/(?:coin\/)?([1-9A-HJ-NP-Za-km-z]{32,44})/gi,
  /letsbonk\.fun\/token\/([1-9A-HJ-NP-Za-km-z]{32,44})/gi,
  /dexscreener\.com\/solana\/([1-9A-HJ-NP-Za-km-z]{32,44})/gi,
  /birdeye\.so\/token\/([1-9A-HJ-NP-Za-km-z]{32,44})/gi,
  /axiom\.trade\/(?:meme|t)\/([1-9A-HJ-NP-Za-km-z]{32,44})/gi,
  /padre\.gg\/(?:solana\/)?trade\/([1-9A-HJ-NP-Za-km-z]{32,44})/gi,
  /gmgn\.ai\/sol\/token\/(?:sol\/)?([1-9A-HJ-NP-Za-km-z]{32,44})/gi,
  /jup\.ag\/swap\/[^/\s-]+-([1-9A-HJ-NP-Za-km-z]{32,44})/gi,
  /solscan\.io\/token\/([1-9A-HJ-NP-Za-km-z]{32,44})/gi,
  /photon-sol\.tinyastro\.io\/en\/lp\/([1-9A-HJ-NP-Za-km-z]{32,44})/gi,
  /bullx\.io\/terminal\?chainId=1399811149&address=([1-9A-HJ-NP-Za-km-z]{32,44})/gi,
];

export function normalizeHandle(raw) {
  if (!raw) return "";
  return String(raw)
    .trim()
    .replace(/^@+/, "")
    .replace(/^https?:\/\/(x|twitter)\.com\//i, "")
    .split(/[/?#]/)[0]
    .toLowerCase();
}

export function extractTweetId(raw) {
  if (!raw) return "";
  const s = String(raw).trim();
  const m = s.match(/(?:status|statuses)\/(\d{8,})/);
  if (m) return m[1];
  if (/^\d{8,}$/.test(s)) return s;
  return "";
}

export function isValidMint(str) {
  if (!str || typeof str !== "string") return false;
  if (str.length < 32 || str.length > 44) return false;
  for (const ch of str) {
    if (!BASE58.includes(ch)) return false;
  }
  try {
    const pk = new PublicKey(str);
    const encoded = pk.toBase58();
    if (encoded !== str) return false;
    if (SKIP_MINTS.has(encoded)) return false;
    return true;
  } catch {
    return false;
  }
}

function collectFromText(text, into) {
  if (!text) return;
  const src = String(text);

  for (const re of URL_EXTRACTORS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(src))) {
      if (isValidMint(m[1])) into.add(m[1]);
    }
  }

  BASE58_RE.lastIndex = 0;
  let m;
  while ((m = BASE58_RE.exec(src))) {
    const cand = m[0];
    if (isValidMint(cand)) into.add(cand);
  }
}

export function extractCAs(eventOrText) {
  const found = new Set();
  if (!eventOrText) return [];
  if (typeof eventOrText === "string") {
    collectFromText(eventOrText, found);
    return [...found];
  }
  const e = eventOrText;
  collectFromText(e.text, found);
  collectFromText(e.quotedText, found);
  collectFromText(e.bio, found);
  collectFromText(e.url, found);
  if (Array.isArray(e.urls)) {
    for (const u of e.urls) collectFromText(typeof u === "string" ? u : u.expanded || u.url, found);
  }
  if (e.mint && isValidMint(e.mint)) found.add(e.mint);
  if (Array.isArray(e.cas)) {
    for (const c of e.cas) if (isValidMint(c)) found.add(c);
  }
  return [...found];
}

export function normalizeImageUrl(url) {
  if (!url) return "";
  try {
    const u = new URL(String(url));
    if (u.hostname.includes("twimg.com")) {
      const path = u.pathname.replace(/:(small|medium|large|orig|thumb|360x360)$/i, "");
      const media = path.split("/").pop() || "";
      const format = u.searchParams.get("format") || "";
      return `twimg:${media}${format ? "." + format : ""}`.toLowerCase();
    }
    u.hash = "";
    u.searchParams.delete("name");
    u.searchParams.delete("format");
    return u.toString().split("?")[0].toLowerCase();
  } catch {
    return String(url).trim().toLowerCase();
  }
}

export function mediaKeys(media = []) {
  const keys = new Set();
  for (const item of media) {
    if (!item) continue;
    if (typeof item === "string") {
      keys.add(normalizeImageUrl(item));
      continue;
    }
    if (item.mediaKey) keys.add(String(item.mediaKey).toLowerCase());
    if (item.media_key) keys.add(String(item.media_key).toLowerCase());
    if (item.url) keys.add(normalizeImageUrl(item.url));
    if (item.preview) keys.add(normalizeImageUrl(item.preview));
    if (item.src) keys.add(normalizeImageUrl(item.src));
    if (item.sha256) keys.add(`sha256:${item.sha256}`);
  }
  return [...keys].filter(Boolean);
}

const tcoCache = new Map();

export async function expandTco(url, timeoutMs = 1500) {
  const key = String(url);
  if (tcoCache.has(key)) return tcoCache.get(key);
  try {
    const res = await fetch(key, {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "User-Agent": "Mozilla/5.0" },
    });
    const finalUrl = res.url || key;
    tcoCache.set(key, finalUrl);
    if (tcoCache.size > 500) {
      const first = tcoCache.keys().next().value;
      tcoCache.delete(first);
    }
    return finalUrl;
  } catch {
    tcoCache.set(key, key);
    return key;
  }
}

export async function expandEventUrls(event) {
  if (!event) return event;
  const found = new Set();
  const blob = `${event.text || ""} ${event.quotedText || ""} ${(event.urls || []).join(" ")}`;
  for (const m of blob.matchAll(/https?:\/\/t\.co\/[A-Za-z0-9]+/g)) found.add(m[0]);
  if (!found.size) return event;
  const expanded = await Promise.all([...found].map((u) => expandTco(u)));
  const extra = expanded.filter((u) => u && !u.includes("t.co/"));
  if (!extra.length) return event;
  return {
    ...event,
    text: `${event.text || ""} ${extra.join(" ")}`,
    urls: [...(event.urls || []), ...extra],
  };
}

export function keywordHit(text, keywords, matchMode = "partial") {
  if (!text || !keywords?.length) return false;
  const hay = String(text).toLowerCase();
  const mode = (matchMode || "partial").toLowerCase();
  for (const raw of keywords) {
    const needle = String(raw || "")
      .trim()
      .toLowerCase();
    if (!needle) continue;
    if (mode === "exact") {
      const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`(^|[^a-z0-9_$])${escaped}([^a-z0-9_$]|$)`, "i");
      if (re.test(hay)) return true;
    } else if (hay.includes(needle)) {
      return true;
    }
  }
  return false;
}

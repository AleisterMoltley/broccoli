import { extractCAs, extractTweetId, keywordHit, mediaKeys, normalizeHandle, normalizeImageUrl } from "./ca.js";

function actorOf(event) {
  return normalizeHandle(event.username || event.author?.username || event.author?.handle || event.user);
}

function accountSet(sniper) {
  return new Set((sniper.accounts || []).map(normalizeHandle).filter(Boolean));
}

function activityOk(sniper, event) {
  const allowed = sniper.activityTypes;
  if (!allowed || !allowed.length) return true;
  const t = event.type || "tweet";
  return allowed.includes(t);
}

function eventTargets(event) {
  const out = new Set();
  const add = (v) => {
    const h = normalizeHandle(v);
    if (h) out.add(h);
  };
  add(event.inReplyToUser);
  add(event.inReplyToHandle);
  add(event.replyTo);
  add(event.quotedUser);
  add(event.retweetedUser);
  add(event.followedUser);
  add(event.likedUser);
  if (Array.isArray(event.mentions)) event.mentions.forEach(add);
  const text = `${event.text || ""} ${event.quotedText || ""}`;
  for (const m of text.matchAll(/@([A-Za-z0-9_]{1,15})/g)) add(m[1]);
  return out;
}

function imageHit(event, sniper) {
  const want = new Set();
  if (sniper.imageUrl) want.add(normalizeImageUrl(sniper.imageUrl));
  if (sniper.imageSha256) want.add(`sha256:${sniper.imageSha256}`);
  if (sniper.imageKey) want.add(String(sniper.imageKey).toLowerCase());
  if (Array.isArray(sniper.imageKeys)) {
    for (const k of sniper.imageKeys) want.add(String(k).toLowerCase());
  }
  if (!want.size) return false;
  const got = mediaKeys(event.media || []);
  if (event.imageUrl) got.push(normalizeImageUrl(event.imageUrl));
  if (event.pfpUrl) got.push(normalizeImageUrl(event.pfpUrl));
  if (event.bannerUrl) got.push(normalizeImageUrl(event.bannerUrl));
  return got.some((k) => want.has(k));
}

function postIdsOf(event) {
  const ids = new Set();
  const add = (v) => {
    const id = extractTweetId(v) || (v && /^\d{8,}$/.test(String(v)) ? String(v) : "");
    if (id) ids.add(id);
  };
  add(event.inReplyTo);
  add(event.inReplyToId);
  add(event.quotedId);
  add(event.retweetedId);
  add(event.likedId);
  add(event.conversationId);
  add(event.postId);
  return ids;
}

export function matchSniper(sniper, event) {
  if (!sniper || !event) return { ok: false, reason: "missing" };
  if (sniper.enabled === false) return { ok: false, reason: "disabled" };

  const actor = actorOf(event);
  const accounts = accountSet(sniper);

  if (!actor) return { ok: false, reason: "no-actor" };
  if (accounts.size && !accounts.has(actor)) return { ok: false, reason: "account" };
  if (!activityOk(sniper, event)) return { ok: false, reason: "activity" };

  const blacklist = sniper.blacklistKeywords || [];
  if (blacklist.length && keywordHit(`${event.text || ""} ${event.quotedText || ""}`, blacklist, "partial")) {
    return { ok: false, reason: "blacklist" };
  }

  switch (sniper.type) {
    case "ca": {
      const cas = extractCAs(event);
      if (!cas.length) return { ok: false, reason: "no-ca" };
      return { ok: true, cas };
    }
    case "keyword": {
      const text = `${event.text || ""} ${event.quotedText || ""} ${event.bio || ""}`;
      if (!keywordHit(text, sniper.keywords || [], sniper.matchMode || "partial")) {
        return { ok: false, reason: "keyword" };
      }
      const cas = sniper.mint ? [sniper.mint] : extractCAs(event);
      if (!cas.length) return { ok: false, reason: "no-ca" };
      return { ok: true, cas };
    }
    case "image": {
      if (!imageHit(event, sniper)) return { ok: false, reason: "image" };
      const cas = sniper.mint ? [sniper.mint] : extractCAs(event);
      if (!cas.length) return { ok: false, reason: "no-ca" };
      return { ok: true, cas };
    }
    case "interaction": {
      const target = normalizeHandle(sniper.targetUser);
      if (!target) return { ok: false, reason: "no-target" };
      const hitTarget =
        eventTargets(event).has(target) ||
        (event.type === "follow" && normalizeHandle(event.followedUser) === target);
      if (!hitTarget) return { ok: false, reason: "target" };
      const cas = sniper.mint ? [sniper.mint] : extractCAs(event);
      if (!cas.length) return { ok: false, reason: "no-ca" };
      return { ok: true, cas };
    }
    case "post_interaction": {
      const postId = extractTweetId(sniper.postId || sniper.postUrl);
      if (!postId) return { ok: false, reason: "no-post" };
      if (!postIdsOf(event).has(postId) && extractTweetId(event.id) !== postId) {
        return { ok: false, reason: "post" };
      }
      const cas = sniper.mint ? [sniper.mint] : extractCAs(event);
      if (!cas.length) return { ok: false, reason: "no-ca" };
      return { ok: true, cas };
    }
    case "activity": {
      const cas = sniper.mint ? [sniper.mint] : extractCAs(event);
      if (!cas.length) return { ok: false, reason: "no-ca" };
      return { ok: true, cas };
    }
    default:
      return { ok: false, reason: "unknown-type" };
  }
}

export function watchedHandles(snipers) {
  const set = new Set();
  for (const s of snipers || []) {
    if (s.enabled === false) continue;
    for (const a of s.accounts || []) {
      const h = normalizeHandle(a);
      if (h) set.add(h);
    }
  }
  return [...set];
}

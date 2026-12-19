import { normalizeHandle, extractTweetId } from "./ca.js";

export function mapTweet(t, username) {
  const text = t.text || t.full_text || t.fullText || "";
  const id = String(t.id || t.id_str || t.tweetId || t.rest_id || "");
  const type =
    t.isRetweet || t.retweeted_status
      ? "retweet"
      : t.isQuoted || t.quoted_status || t.quotedTweet
        ? "quote"
        : t.isReply || t.inReplyToStatusId || t.in_reply_to_status_id_str || t.inReplyToId
          ? "reply"
          : "tweet";

  const media = [];
  const entities = t.extendedEntities || t.extended_entities || t.entities || {};
  const mediaArr = entities.media || t.media || t.mediaItems || [];
  for (const m of mediaArr) {
    media.push({
      url: m.media_url_https || m.media_url || m.url || m.preview_image_url,
      mediaKey: m.media_key || m.mediaKey || m.id_str,
      type: m.type,
    });
  }

  const mentions = [];
  const userMentions = entities.user_mentions || t.mentions || [];
  for (const u of userMentions) mentions.push(u.screen_name || u.username || u);

  const urls = (entities.urls || t.urls || []).map((u) => u.expanded_url || u.expanded || u.url);

  return {
    id,
    type,
    username: normalizeHandle(username || t.author?.userName || t.author?.username || t.user?.screen_name),
    text,
    quotedText: t.quoted_status?.full_text || t.quotedTweet?.text || t.quoted_status?.text || "",
    createdAt: t.createdAt || t.created_at || new Date().toISOString(),
    inReplyTo: t.inReplyToStatusId || t.in_reply_to_status_id_str || t.inReplyToId || "",
    inReplyToUser: t.inReplyToScreenName || t.in_reply_to_screen_name || t.inReplyToUsername || t.inReplyToUser || "",
    conversationId: t.conversationId || t.conversation_id || "",
    quotedId: t.quoted_status_id_str || t.quotedTweet?.id || "",
    quotedUser: t.quoted_status?.user?.screen_name || t.quotedTweet?.author?.userName || "",
    retweetedId: t.retweeted_status?.id_str || "",
    retweetedUser: t.retweeted_status?.user?.screen_name || "",
    mentions,
    urls,
    media,
    url: id ? `https://x.com/${normalizeHandle(username)}/status/${id}` : "",
  };
}

function selectProvider(config) {
  if (config.twitterProvider === "blipbird") return config.blipbirdApiKey ? "blipbird" : "ingest-only";
  if (config.twitterProvider && config.twitterProvider !== "auto") return "ingest-only";
  if (config.twitterapiIoKey) return "twitterapi.io";
  return config.twitterBearer ? "twitter-v2" : "ingest-only";
}

async function fetchTimeline(username, provider, config) {
  const useBlipbird = provider === "blipbird";
  const base = useBlipbird ? "https://api.blipbird.com" : "https://api.twitterapi.io";
  const apiKey = useBlipbird ? config.blipbirdApiKey : config.twitterapiIoKey;
  const url = `${base}/twitter/user/last_tweets?userName=${encodeURIComponent(username)}&includeReplies=true`;
  const res = await fetch(url, {
    headers: { "X-API-Key": apiKey },
    redirect: "error",
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error(`${provider} ${res.status}`);
  const json = await res.json();
  if (useBlipbird && (json.status === "error" || !Array.isArray(json.data?.tweets))) {
    throw new Error("Invalid Blipbird timeline");
  }
  const tweets = json.tweets || json.data?.tweets || json.data || [];
  return tweets.map((t) => mapTweet(t, username));
}

async function fetchTwitterV2(username, bearer) {
  const userRes = await fetch(`https://api.twitter.com/2/users/by/username/${encodeURIComponent(username)}`, {
    headers: { Authorization: `Bearer ${bearer}` },
    signal: AbortSignal.timeout(12_000),
  });
  if (!userRes.ok) throw new Error(`twitter v2 user ${userRes.status}`);
  const userJson = await userRes.json();
  const uid = userJson.data?.id;
  if (!uid) return [];
  const params = new URLSearchParams({
    max_results: "10",
    "tweet.fields": "created_at,entities,referenced_tweets,conversation_id,text,in_reply_to_user_id,attachments,author_id",
    expansions: "attachments.media_keys,referenced_tweets.id,in_reply_to_user_id,author_id,referenced_tweets.id.author_id",
    "media.fields": "url,preview_image_url,type,media_key",
    "user.fields": "username",
  });
  const twRes = await fetch(`https://api.twitter.com/2/users/${uid}/tweets?${params}`, {
    headers: { Authorization: `Bearer ${bearer}` },
    signal: AbortSignal.timeout(12_000),
  });
  if (!twRes.ok) throw new Error(`twitter v2 tweets ${twRes.status}`);
  const tw = await twRes.json();
  const mediaMap = new Map();
  for (const m of tw.includes?.media || []) mediaMap.set(m.media_key, m);
  const users = new Map();
  for (const u of tw.includes?.users || []) users.set(u.id, u.username);

  return (tw.data || []).map((t) => {
    const ref = t.referenced_tweets || [];
    const replied = ref.find((r) => r.type === "replied_to");
    const quoted = ref.find((r) => r.type === "quoted");
    const rt = ref.find((r) => r.type === "retweeted");
    const mediaKeys = t.attachments?.media_keys || [];
    const media = mediaKeys.map((k) => mediaMap.get(k)).filter(Boolean);
    return mapTweet(
      {
        id: t.id,
        text: t.text,
        created_at: t.created_at,
        inReplyToStatusId: replied?.id,
        in_reply_to_screen_name: t.in_reply_to_user_id ? users.get(t.in_reply_to_user_id) : "",
        conversationId: t.conversation_id || "",
        quoted_status_id_str: quoted?.id,
        retweeted_status: rt ? { id_str: rt.id } : null,
        entities: t.entities,
        media,
      },
      username
    );
  });
}

export function createTwitterPoller({ config, onTweets }) {
  const provider = selectProvider(config);
  const seen = new Map();
  const warmed = new Set();
  let timer = null;
  let running = false;
  const lastError = { value: null };
  const stats = { polls: 0, tweets: 0, errors: 0, warmed: 0 };

  async function pollHandle(handle) {
    if (provider === "twitter-v2") return fetchTwitterV2(handle, config.twitterBearer);
    if (provider !== "ingest-only") return fetchTimeline(handle, provider, config);
    return [];
  }

  async function tick(handles) {
    if (!handles.length) return;
    if (provider === "ingest-only") return;
    stats.polls += 1;
    for (const handle of handles) {
      try {
        const tweets = await pollHandle(handle);
        const fresh = [];
        const firstSeen = !warmed.has(handle);
        for (const t of tweets) {
          if (!t.id) continue;
          const key = `${handle}:${t.id}`;
          if (seen.has(key)) continue;
          seen.set(key, Date.now());
          if (!firstSeen) fresh.push(t);
        }
        if (firstSeen) {
          warmed.add(handle);
          stats.warmed += 1;
        }
        if (seen.size > 5000) {
          const cutoff = Date.now() - 36e5 * 6;
          for (const [k, ts] of seen) if (ts < cutoff) seen.delete(k);
        }
        if (fresh.length) {
          stats.tweets += fresh.length;
          await onTweets(fresh);
        }
        lastError.value = null;
      } catch (err) {
        stats.errors += 1;
        lastError.value = err.message;
        console.warn("[twitter]", handle, err.message);
      }
    }
  }

  return {
    stats,
    lastError,
    provider,
    hasProvider() {
      return provider !== "ingest-only";
    },
    start(getHandles) {
      if (running) return;
      running = true;
      const loop = async () => {
        if (!running) return;
        try {
          await tick(getHandles());
        } finally {
          timer = setTimeout(loop, config.pollMs);
        }
      };
      loop();
    },
    stop() {
      running = false;
      if (timer) clearTimeout(timer);
      timer = null;
    },
    ingest(raw) {
      const event = normalizeIngest(raw);
      const key = `${event.username}:${event.id || event.ts || Date.now()}`;
      if (event.id && seen.has(key)) return null;
      if (event.id) seen.set(key, Date.now());
      return event;
    },
  };
}

export function normalizeIngest(raw) {
  if (!raw || typeof raw !== "object") throw new Error("invalid event");
  const username = normalizeHandle(raw.username || raw.user || raw.handle || raw.author?.username);
  if (!username) throw new Error("username required");
  const id = String(raw.id || raw.tweetId || raw.statusId || Date.now());
  return {
    id,
    type: raw.type || "tweet",
    username,
    text: raw.text || raw.body || raw.content || "",
    quotedText: raw.quotedText || "",
    createdAt: raw.createdAt || new Date().toISOString(),
    inReplyTo: extractTweetId(raw.inReplyTo || raw.inReplyToId || "") || raw.inReplyTo || "",
    inReplyToUser: normalizeHandle(raw.inReplyToUser || ""),
    conversationId: extractTweetId(raw.conversationId || "") || raw.conversationId || "",
    quotedId: extractTweetId(raw.quotedId || "") || raw.quotedId || "",
    quotedUser: normalizeHandle(raw.quotedUser || ""),
    retweetedId: raw.retweetedId || "",
    retweetedUser: normalizeHandle(raw.retweetedUser || ""),
    likedId: raw.likedId || "",
    followedUser: normalizeHandle(raw.followedUser || ""),
    mentions: raw.mentions || [],
    urls: raw.urls || [],
    media: raw.media || [],
    imageUrl: raw.imageUrl || "",
    pfpUrl: raw.pfpUrl || "",
    bannerUrl: raw.bannerUrl || "",
    bio: raw.bio || "",
    mint: raw.mint || "",
    url: raw.url || (id ? `https://x.com/${username}/status/${id}` : ""),
  };
}

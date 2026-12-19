import { test } from "node:test";
import assert from "node:assert/strict";
import { createTwitterPoller, mapTweet } from "../src/twitter.js";

test("mapTweet reads twitterapi.io reply fields", () => {
  const ev = mapTweet(
    {
      id: "99",
      text: "yo",
      isReply: true,
      inReplyToId: "12345678901",
      inReplyToUsername: "ElonMusk",
      conversationId: "12345678901",
      author: { userName: "ansem" },
    },
    "ansem"
  );
  assert.equal(ev.type, "reply");
  assert.equal(ev.inReplyTo, "12345678901");
  assert.equal(ev.inReplyToUser, "ElonMusk");
  assert.equal(ev.conversationId, "12345678901");
  assert.equal(ev.username, "ansem");
});

test("mapTweet treats isReply without ids as reply", () => {
  const ev = mapTweet({ id: "1", text: "x", isReply: true }, "a");
  assert.equal(ev.type, "reply");
});

test("the separate timeline key never changes auto selection", () => {
  const provider = (config) => createTwitterPoller({ config, onTweets: () => {} }).provider;
  const keys = { blipbirdApiKey: "new", twitterBearer: "official", twitterapiIoKey: "old" };
  assert.equal(provider(keys), "twitterapi.io");
  assert.equal(provider({ ...keys, twitterapiIoKey: "" }), "twitter-v2");
  assert.equal(provider({ blipbirdApiKey: "new" }), "ingest-only");
  assert.equal(provider({ ...keys, twitterProvider: "blipbird", blipbirdApiKey: "" }), "ingest-only");
});

test("opt-in timeline warms without emitting and ignores previously seen IDs", async (t) => {
  const config = { twitterProvider: "blipbird", blipbirdApiKey: "new", twitterapiIoKey: "old", pollMs: 2500 };
  const received = [];
  const poller = createTwitterPoller({ config, onTweets: (tweets) => received.push(...tweets) });
  const pages = [[{ id: "1" }], [{ id: "2", isReply: true }, { id: "1" }]];
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ data: { tweets: pages.shift() } }));
  const timer = t.mock.method(globalThis, "setTimeout", () => null);
  t.after(() => poller.stop());
  poller.start(() => ["demo"]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(poller.provider, "blipbird");
  assert.equal(poller.stats.warmed, 1);
  assert.deepEqual(received, []);
  await timer.mock.calls[0].arguments[0]();
  assert.deepEqual(received.map((tweet) => [tweet.id, tweet.type]), [["2", "reply"]]);
  for (const call of fetch.mock.calls) {
    const [url, options] = call.arguments;
    assert.equal(url, "https://api.blipbird.com/twitter/user/last_tweets?userName=demo&includeReplies=true");
    assert.equal(options.headers["X-API-Key"], "new");
    assert.equal(options.redirect, "error");
  }
});

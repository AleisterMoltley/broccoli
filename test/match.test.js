import { test } from "node:test";
import assert from "node:assert/strict";
import { matchSniper } from "../src/match.js";

const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";

const tweet = (over = {}) => ({
  id: "1",
  type: "tweet",
  username: "ansem",
  text: `sending ${WIF}`,
  ...over,
});

test("CA sniper fires on watched account + mint", () => {
  const r = matchSniper({ type: "ca", accounts: ["ansem"], enabled: true }, tweet());
  assert.equal(r.ok, true);
  assert.deepEqual(r.cas, [WIF]);
});

test("CA sniper ignores other accounts", () => {
  const r = matchSniper({ type: "ca", accounts: ["notansem"], enabled: true }, tweet());
  assert.equal(r.ok, false);
});

test("keyword sniper case-insensitive", () => {
  const r = matchSniper(
    { type: "keyword", accounts: ["ansem"], keywords: ["SENDING"], matchMode: "partial", enabled: true },
    tweet()
  );
  assert.equal(r.ok, true);
});

test("keyword sniper without CA fails unless mint set", () => {
  const r = matchSniper(
    { type: "keyword", accounts: ["ansem"], keywords: ["hello"], enabled: true },
    tweet({ text: "hello world" })
  );
  assert.equal(r.ok, false);
  assert.equal(r.reason, "no-ca");
});

test("interaction sniper requires target mention/reply", () => {
  const sniper = { type: "interaction", accounts: ["ansem"], targetUser: "elonmusk", enabled: true };
  assert.equal(matchSniper(sniper, tweet({ text: `yo @elonmusk ${WIF}` })).ok, true);
  assert.equal(matchSniper(sniper, tweet()).ok, false);
});

test("post interaction matches reply to post id", () => {
  const sniper = { type: "post_interaction", accounts: ["ansem"], postId: "12345678901", enabled: true };
  const r = matchSniper(sniper, tweet({ type: "reply", inReplyTo: "12345678901" }));
  assert.equal(r.ok, true);
});

test("image sniper matches normalized media url", () => {
  const url = "https://pbs.twimg.com/media/HELLO?format=jpg&name=large";
  const sniper = { type: "image", accounts: ["ansem"], imageUrl: url, mint: WIF, enabled: true };
  const r = matchSniper(sniper, tweet({ text: "pic", media: [{ url: url.replace("large", "small") }] }));
  assert.equal(r.ok, true);
});

test("activity sniper any tweet from account", () => {
  const r = matchSniper({ type: "activity", accounts: ["ansem"], enabled: true }, tweet());
  assert.equal(r.ok, true);
});

test("blacklist keywords block", () => {
  const r = matchSniper(
    { type: "ca", accounts: ["ansem"], blacklistKeywords: ["sending"], enabled: true },
    tweet()
  );
  assert.equal(r.ok, false);
  assert.equal(r.reason, "blacklist");
});

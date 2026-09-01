import { test } from "node:test";
import assert from "node:assert/strict";
import { mapTweet } from "../src/twitter.js";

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

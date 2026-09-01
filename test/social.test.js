import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFeed, buildLeaderboard, markersForMint } from "../src/social.js";

test("feed merges trades and signals newest first", () => {
  const feed = buildFeed({
    events: [{ id: "e1", ts: "2026-01-01T00:00:00.000Z", username: "a", text: "hi", kind: "signal" }],
    trades: [{ id: "t1", ts: "2026-01-01T01:00:00.000Z", username: "a", side: "buy", status: "paper-quoted", mint: "M" }],
    limit: 10,
  });
  assert.equal(feed[0].kind, "trade");
  assert.equal(feed[1].kind, "signal");
});

test("leaderboard ranks followed accounts and scores fills", () => {
  const board = buildLeaderboard({
    trades: [
      { username: "ansem", status: "filled", solIn: 0.2, mint: "A" },
      { username: "ansem", status: "paper-quoted", solIn: 0.05, mint: "B" },
      { username: "other", status: "failed", solIn: 0, mint: "A" },
    ],
    positions: [{ sniperId: "s1", mint: "A", lastPnlPct: 12 }],
    snipers: [{ id: "s1", enabled: true, accounts: ["ansem"] }],
  });
  assert.equal(board[0].username, "ansem");
  assert.equal(board[0].following, true);
  assert.equal(board[0].filled, 1);
  assert.equal(board[0].quotes, 1);
  assert.equal(board[0].avgPnlPct, 12);
});

test("markersForMint keeps fills and paper quotes", () => {
  const ms = markersForMint(
    [
      { mint: "M", status: "paper-quoted", side: "buy", ts: "2026-01-01T00:00:00.000Z", username: "x" },
      { mint: "M", status: "skipped", side: "buy", ts: "2026-01-01T00:00:01.000Z" },
      { mint: "Z", status: "filled", side: "buy", ts: "2026-01-01T00:00:02.000Z" },
    ],
    "M"
  );
  assert.equal(ms.length, 1);
  assert.equal(ms[0].username, "x");
});

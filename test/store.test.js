import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStore } from "../src/store.js";

function tmpStore() {
  return createStore(mkdtempSync(join(tmpdir(), "broccoli-store-")));
}

test("daily cap reserves on submitted and releases on failed, no double-count on fill", () => {
  const s = tmpStore();
  const a = s.addTrade({ side: "buy", status: "submitted", solIn: 1, mint: "m1" });
  assert.equal(s.dailySpent(), 1);
  s.updateTrade(a.id, { status: "filled" });
  assert.equal(s.dailySpent(), 1);

  const b = s.addTrade({ side: "buy", status: "submitted", solIn: 0.5, mint: "m2" });
  assert.equal(s.dailySpent(), 1.5);
  s.updateTrade(b.id, { status: "failed" });
  assert.equal(s.dailySpent(), 1);
});

test("paper quotes do not count as daily spend", () => {
  const s = tmpStore();
  s.addTrade({ side: "buy", status: "paper-quoted", solIn: 0.05, mint: "m" });
  assert.equal(s.dailySpent(), 0);
});

test("dropped submitted buy releases the reserve", () => {
  const s = tmpStore();
  const t = s.addTrade({ side: "buy", status: "submitted", solIn: 1, mint: "m" });
  s.updateTrade(t.id, { status: "dropped" });
  assert.equal(s.dailySpent(), 0);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { formatPumpPortalAmount, dexFilterReason } from "../src/buy.js";

test("PumpPortal sell amount is a percent string, not a token count", () => {
  assert.equal(formatPumpPortalAmount("sell", { percent: 100 }), "100%");
  assert.equal(formatPumpPortalAmount("sell", { percent: 25 }), "25%");
  assert.equal(formatPumpPortalAmount("sell", { percent: 0 }), "0%");
  assert.equal(formatPumpPortalAmount("sell", { percent: 250 }), "100%");
  assert.equal(formatPumpPortalAmount("buy", { solAmount: 0.05 }), 0.05);
});

test("dex filters fail closed when Dexscreener is down", () => {
  const sniper = { minLiqUsd: 1000 };
  const global = { minLiqUsd: 0, maxMcUsd: 0 };
  assert.equal(dexFilterReason(null, sniper, global, false), "dex-unavailable");
  assert.equal(dexFilterReason({ liquidityUsd: 50, marketCap: 10 }, sniper, global, false), "liq 50 < 1000");
  assert.equal(dexFilterReason({ liquidityUsd: 50, marketCap: 10 }, sniper, global, true), null);
  assert.equal(
    dexFilterReason({ liquidityUsd: 5000, marketCap: 9e9 }, { maxMcUsd: 1e6 }, global, false),
    "mc 9000000000 > 1000000"
  );
});

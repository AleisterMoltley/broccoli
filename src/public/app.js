const TOKEN = (() => {
  const q = new URLSearchParams(location.search).get("token");
  if (q) localStorage.setItem("snipe_token", q);
  return q || localStorage.getItem("snipe_token") || "";
})();

const ICONS = {
  crosshair: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="8"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none"/></svg>`,
  target: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/></svg>`,
  image: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="8.5" cy="10" r="1.4" fill="currentColor" stroke="none"/><path d="M7 17l4.2-4.2a1 1 0 0 1 1.3 0L21 17"/></svg>`,
  chat: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 16.5A7.5 7.5 0 1 1 12.8 20L5 21l1.2-4.1Z"/></svg>`,
  hash: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M10 4L7 20M17 4l-3 16M5 9h15M4 15h15"/></svg>`,
  bolt: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M13 2 4 14h7l-1 8 10-13h-7l0-7z"/></svg>`,
};

const TONE = { orange: "orange", blue: "blue", pink: "pink", purple: "purple", magenta: "magenta", teal: "teal" };

let state = null;

function headers(json = true) {
  const h = {};
  if (json) h["Content-Type"] = "application/json";
  if (TOKEN) h["x-admin-token"] = TOKEN;
  return h;
}

async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { ...headers(Boolean(opts.body)), ...(opts.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

function shortPk(pk) {
  if (!pk) return "no wallet";
  return pk.slice(0, 4) + "…" + pk.slice(-4);
}

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function renderTypes() {
  const root = document.getElementById("typeList");
  root.innerHTML = (state.types || [])
    .map(
      (t) => `
    <div class="sniper-row">
      <div class="ico ${TONE[t.tone] || "blue"}">${ICONS[t.icon] || ICONS.target}</div>
      <div class="meta">
        <h3>${esc(t.name)}</h3>
        <p>${esc(t.description)}</p>
      </div>
      <button class="add" data-add="${t.id}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 5v14M5 12h14"/></svg>
        Add
      </button>
    </div>`
    )
    .join("");
  root.querySelectorAll("[data-add]").forEach((btn) => btn.addEventListener("click", () => openModal(btn.dataset.add)));
}

function renderStats() {
  const s = state.stats || {};
  const w = state.wallet || {};
  document.getElementById("stats").innerHTML = [
    ["Signals", s.signals || 0],
    ["Landed", s.buys || 0],
    ["Fails", s.fails || 0],
    ["Paper quotes", s.paperQuotes || 0],
  ]
    .map(([k, v]) => `<div class="stat"><div class="k">${k}</div><div class="v mono">${v}</div></div>`)
    .join("");

  const mode = (w.mode || "paper").toUpperCase();
  const pill = document.getElementById("modePill");
  pill.classList.toggle("live", mode === "LIVE");
  document.getElementById("modeLabel").textContent = mode;
  document.getElementById("balPill").textContent =
    w.sol == null ? `${shortPk(w.pubkey)}` : `${Number(w.sol).toFixed(3)} SOL · ${shortPk(w.pubkey)}`;
  document.getElementById("watchPill").textContent = `watching ${state.twitter?.watching?.length || 0}`;
}

function renderTasks() {
  const list = state.snipers || [];
  const root = document.getElementById("taskList");
  if (!list.length) {
    root.innerHTML = `<div class="empty">No tasks yet. Hit + Add on a sniper type — 24/7 execution runs on this server.</div>`;
    return;
  }
  root.innerHTML = list
    .map((s) => {
      const type = (state.types || []).find((t) => t.id === s.type);
      return `<div class="task">
        <div class="ico ${TONE[type?.tone] || "blue"}" style="width:34px;height:34px;flex-basis:34px">${ICONS[type?.icon] || ""}</div>
        <div class="grow">
          <h4>${esc(s.name || type?.name)} ${s.enabled === false ? "<span class='tag'>off</span>" : "<span class='tag ok'>24/7</span>"}</h4>
          <p>@${esc((s.accounts || []).join(" @"))} · ${(s.buySol || state.settings.buySol || 0)} SOL · fires ${s.fires || 0}</p>
        </div>
        <button class="icon-btn" data-toggle="${s.id}">${s.enabled === false ? "Enable" : "Pause"}</button>
        <button class="icon-btn danger" data-del="${s.id}">Delete</button>
      </div>`;
    })
    .join("");
  root.querySelectorAll("[data-toggle]").forEach((b) =>
    b.addEventListener("click", async () => {
      const id = b.dataset.toggle;
      const cur = state.snipers.find((x) => x.id === id);
      await api(`/api/snipers/${id}`, { method: "PATCH", body: JSON.stringify({ enabled: cur.enabled === false }) });
      await refresh();
    })
  );
  root.querySelectorAll("[data-del]").forEach((b) =>
    b.addEventListener("click", async () => {
      if (!confirm("Delete this sniper?")) return;
      await api(`/api/snipers/${b.dataset.del}`, { method: "DELETE" });
      await refresh();
    })
  );
}

function renderFeed() {
  const events = state.events || [];
  document.getElementById("feed").innerHTML = events.length
    ? events
        .map(
          (e) => `<div class="item">
            <div class="row"><span>@${esc(e.username || "system")} · ${esc(e.tweetType || e.kind)}</span><span>${esc((e.ts || "").slice(11, 19))}</span></div>
            <div class="txt">${esc(e.text || e.kind)}</div>
          </div>`
        )
        .join("")
    : `<div class="empty">Waiting for X activity. Add a sniper, or fire a demo signal.</div>`;

  const trades = state.trades || [];
  document.getElementById("trades").innerHTML = trades.length
    ? trades
        .map((t) => {
          const tag =
            t.status === "filled"
              ? "ok"
              : t.status === "submitted"
                ? "sent"
                : t.status === "paper-quoted" || t.status === "paper-sold"
                  ? "quote"
                  : t.status === "failed" || t.status === "dropped"
                    ? "fail"
                    : "skip";
          return `<div class="item">
            <div class="row">
              <span><span class="tag ${tag}">${esc(t.status)}</span> ${esc(t.side)} ${esc(t.sniperType || "")}</span>
              <span>${esc((t.ts || "").slice(11, 19))}</span>
            </div>
            <div class="txt mono">${esc(t.mint)}</div>
            <div class="row"><span>${t.solIn ? t.solIn + " SOL" : ""} ${t.reason ? "· " + esc(t.reason) : ""}</span>
              <span>${t.signature ? `<a href="https://solscan.io/tx/${t.signature}" target="_blank">tx</a>` : ""}</span></div>
          </div>`;
        })
        .join("")
    : `<div class="empty">No executions yet.</div>`;

  const pos = state.positions || [];
  document.getElementById("pos").innerHTML = pos.length
    ? pos
        .map(
          (p) => `<div class="item pos">
            <div>
              <div><b>${esc(p.symbol || "token")}</b></div>
              <div class="mono" style="color:var(--muted);font-size:12px">${esc(p.mint)}</div>
              <div style="color:var(--muted);font-size:12px">${p.solIn} SOL in · ${esc(p.status || "")}${p.lastPnlPct != null ? " · " + Number(p.lastPnlPct).toFixed(1) + "%" : ""}</div>
            </div>
            <button class="add" style="height:32px" data-sell="${esc(p.mint)}">Sell</button>
          </div>`
        )
        .join("")
    : `<div class="empty">No open positions.</div>`;
  document.querySelectorAll("[data-sell]").forEach((b) =>
    b.addEventListener("click", async () => {
      try {
        await api("/api/sell", { method: "POST", body: JSON.stringify({ mint: b.dataset.sell, percent: 100 }) });
        await refresh();
      } catch (err) {
        alert(err.message);
      }
    })
  );
}

function showFields(type) {
  document.querySelectorAll("[data-show]").forEach((el) => {
    const ids = el.dataset.show.split(",");
    el.style.display = ids.includes(type) ? "block" : "none";
  });
}

function openModal(type) {
  const meta = (state.types || []).find((t) => t.id === type);
  const form = document.getElementById("form");
  form.reset();
  form.type.value = type;
  form.buySol.value = state.settings.buySol ?? 0.05;
  form.slippageBps.value = state.settings.slippageBps ?? 1500;
  form.priorityFeeSol.value = state.settings.priorityFeeSol ?? 0.001;
  form.jitoTipSol.value = state.settings.jitoTipSol ?? 0.0005;
  form.buySameOnce.checked = true;
  document.getElementById("modalTitle").textContent = meta?.name || "New sniper";
  document.getElementById("modalSub").textContent = meta?.description || "";
  const acts = state.activityTypes || [];
  document.getElementById("actChecks").innerHTML = acts
    .map((a) => `<label><input type="checkbox" name="act" value="${a}" ${["tweet","reply","quote","retweet"].includes(a) ? "checked" : ""}/> ${a}</label>`)
    .join("");
  showFields(type);
  document.getElementById("overlay").classList.add("open");
}

function closeModal() {
  document.getElementById("overlay").classList.remove("open");
}

document.getElementById("cancelBtn").onclick = closeModal;
document.getElementById("overlay").addEventListener("click", (e) => {
  if (e.target.id === "overlay") closeModal();
});

document.getElementById("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target;
  const split = (v) =>
    String(v || "")
      .split(/[\s,]+/)
      .map((x) => x.trim())
      .filter(Boolean);
  const body = {
    type: f.type.value,
    name: f.name.value,
    accounts: split(f.accounts.value),
    keywords: split(f.keywords.value),
    matchMode: f.matchMode.value,
    imageUrl: f.imageUrl.value,
    targetUser: f.targetUser.value,
    postUrl: f.postUrl.value,
    mint: f.mint.value,
    buySol: Number(f.buySol.value),
    slippageBps: Number(f.slippageBps.value),
    priorityFeeSol: Number(f.priorityFeeSol.value),
    jitoTipSol: Number(f.jitoTipSol.value),
    tpPct: Number(f.tpPct.value || 0),
    slPct: Number(f.slPct.value || 0),
    timeoutSec: Number(f.timeoutSec.value || 0),
    minLiqUsd: Number(f.minLiqUsd.value || 0),
    maxMcUsd: Number(f.maxMcUsd.value || 0),
    blacklistKeywords: split(f.blacklistKeywords.value),
    buySameOnce: f.buySameOnce.checked,
    disableAfterSuccess: f.disableAfterSuccess.checked,
    activityTypes: [...f.querySelectorAll("[name=act]:checked")].map((x) => x.value),
  };
  try {
    await api("/api/snipers", { method: "POST", body: JSON.stringify(body) });
    closeModal();
    await refresh();
  } catch (err) {
    alert(err.message);
  }
});

document.getElementById("settingsBtn").onclick = () => {
  const f = document.getElementById("settingsForm");
  const s = state.settings || {};
  f.buySol.value = s.buySol;
  f.slippageBps.value = s.slippageBps;
  f.priorityFeeSol.value = s.priorityFeeSol;
  f.jitoTipSol.value = s.jitoTipSol;
  f.jitoEnabled.checked = Boolean(s.jitoEnabled);
  f.discordWebhook.value = s.discordWebhook || "";
  document.getElementById("settingsOverlay").classList.add("open");
};
document.getElementById("settingsCancel").onclick = () => document.getElementById("settingsOverlay").classList.remove("open");
document.getElementById("settingsOverlay").addEventListener("click", (e) => {
  if (e.target.id === "settingsOverlay") e.currentTarget.classList.remove("open");
});
document.getElementById("settingsForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target;
  await api("/api/settings", {
    method: "POST",
    body: JSON.stringify({
      buySol: Number(f.buySol.value),
      slippageBps: Number(f.slippageBps.value),
      priorityFeeSol: Number(f.priorityFeeSol.value),
      jitoTipSol: Number(f.jitoTipSol.value),
      jitoEnabled: f.jitoEnabled.checked,
      discordWebhook: f.discordWebhook.value,
    }),
  });
  document.getElementById("settingsOverlay").classList.remove("open");
  await refresh();
});

document.getElementById("demoBtn").onclick = async () => {
  try {
    const has = (state.snipers || []).some((s) => (s.accounts || []).includes("demo_kol") && s.enabled !== false);
    if (!has) {
      await api("/api/snipers", {
        method: "POST",
        body: JSON.stringify({
          type: "ca",
          name: "Demo CA",
          accounts: ["demo_kol"],
          buySol: state.settings.buySol,
          slippageBps: state.settings.slippageBps,
          buySameOnce: false,
        }),
      });
    }
    await api("/api/simulate", {
      method: "POST",
      body: JSON.stringify({
        username: "demo_kol",
        text: "sending EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
      }),
    });
    await refresh();
  } catch (err) {
    alert(err.message);
  }
};

document.querySelectorAll(".tabs button").forEach((b) => {
  b.addEventListener("click", () => {
    document.querySelectorAll(".tabs button").forEach((x) => x.classList.remove("on"));
    b.classList.add("on");
    const tab = b.dataset.tab;
    ["feed", "trades", "pos"].forEach((id) => {
      document.getElementById(id).style.display = id === tab ? "flex" : "none";
    });
  });
});

async function refresh() {
  state = await api("/api/state");
  renderTypes();
  renderStats();
  renderTasks();
  renderFeed();
}

function connectWs() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const q = TOKEN ? `?token=${encodeURIComponent(TOKEN)}` : "";
  const ws = new WebSocket(`${proto}://${location.host}/ws${q}`);
  ws.onmessage = () => refresh().catch(() => {});
  ws.onclose = () => setTimeout(connectWs, 2500);
}

refresh().catch((err) => {
  const hint =
    /unauthorized/i.test(err.message)
      ? " — open this page as /?token=YOUR_ADMIN_TOKEN"
      : "";
  document.getElementById("typeList").innerHTML = `<div class="empty">${esc(err.message)}${hint}</div>`;
});
connectWs();
setInterval(() => refresh().catch(() => {}), 15000);

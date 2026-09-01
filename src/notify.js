export async function notifyDiscord(webhook, payload) {
  const url = webhook || "";
  if (!url) return;
  try {
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });
  } catch (err) {
    console.warn("[discord]", err.message);
  }
}

export function tradeEmbed({ title, sniper, mint, status, sol, sig, reason, username }) {
  const color =
    status === "filled" ? 0x22c55e : status === "paper-quoted" || status === "submitted" ? 0x3b82f6 : status === "failed" || status === "dropped" ? 0xef4444 : 0xeab308;
  return {
    username: "Solana X-Sniper",
    embeds: [
      {
        title,
        color,
        fields: [
          { name: "Sniper", value: sniper || "—", inline: true },
          { name: "Account", value: username ? `@${username}` : "—", inline: true },
          { name: "Mint", value: `\`${mint || "—"}\``, inline: false },
          { name: "SOL", value: String(sol ?? "—"), inline: true },
          { name: "Status", value: status || "—", inline: true },
          ...(sig ? [{ name: "Tx", value: `https://solscan.io/tx/${sig}`, inline: false }] : []),
          ...(reason ? [{ name: "Reason", value: String(reason).slice(0, 400), inline: false }] : []),
        ],
        timestamp: new Date().toISOString(),
      },
    ],
  };
}

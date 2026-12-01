// Next Candle — le robot (keeper). Règle chaque ronde fermée avec l'ouverture et la clôture de la vraie
// bougie HYPE de 5 minutes de Hyperliquid. Appelé chaque minute (cron) par la route /api/keeper, ou en local par
// app/scripts/keeper-once.mjs. Il ne touche jamais aux mises : il dépose seulement deux prix.
import { createPublicClient, createWalletClient, http, defineChain } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const ROUND = 300;
const WINDOW = 3600;     // au-delà d'une heure, le contrat refuse le règlement : remboursement automatique
const HL_API = "https://api.hyperliquid.xyz/info";

export const ABI = [
  { type: "function", name: "rounds", stateMutability: "view", inputs: [{ type: "uint256" }],
    outputs: [{ type: "uint128", name: "green" }, { type: "uint128", name: "red" }, { type: "uint64", name: "openPrice" },
      { type: "uint64", name: "closePrice" }, { type: "uint8", name: "result" }, { type: "uint16", name: "feeBps" }, { type: "uint128", name: "fee" }] },
  { type: "function", name: "settle", stateMutability: "nonpayable",
    inputs: [{ type: "uint256", name: "round" }, { type: "uint64", name: "openPrice" }, { type: "uint64", name: "closePrice" }], outputs: [] },
];

export function chainFrom(env) {
  return defineChain({
    id: Number(env.NC_CHAIN_ID), name: env.NC_CHAIN_NAME || "Elysium",
    nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
    rpcUrls: { default: { http: [env.NC_RPC] } },
  });
}

/** Prix Hyperliquid (chaîne de caractères) → entier x 1e6, sans erreur d'arrondi flottant. */
export function toMicro(px) {
  const [i, f = ""] = String(px).split(".");
  return BigInt(i) * 1_000_000n + BigInt((f + "000000").slice(0, 6));
}

async function hlCandles(coin, fromSec, toSec, tries = 3) {
  for (let i = 1; ; i++) {
    try { return await hlOnce(coin, fromSec, toSec); }
    catch (e) { if (i >= tries) throw e; await new Promise((r) => setTimeout(r, 600 * i)); }   // Hyperliquid occupé : on réessaie
  }
}
async function hlOnce(coin, fromSec, toSec) {
  const r = await fetch(HL_API, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "candleSnapshot", req: { coin, interval: "5m", startTime: fromSec * 1000, endTime: toSec * 1000 } }) });
  if (!r.ok) throw new Error("Hyperliquid " + r.status);
  return r.json();
}

/**
 * Un passage du robot : regarde les rondes fermées de la dernière heure ; règle celles qui ont des mises.
 * @returns {Promise<Array<{round:number, action:string, open?:string, close?:string, tx?:string, error?:string}>>}
 */
export async function runKeeper(env, { log = () => {} } = {}) {
  const chain = chainFrom(env);
  const pub = createPublicClient({ chain, transport: http(env.NC_RPC) });
  const account = privateKeyToAccount(env.NC_KEEPER_KEY);
  const wallet = createWalletClient({ chain, transport: http(env.NC_RPC), account });
  const address = env.NC_CONTRACT;
  const coin = env.NC_COIN || "HYPE";

  const block = await pub.getBlock();
  const now = Number(block.timestamp);
  const lastClosed = Math.floor(now / ROUND) * ROUND - ROUND;            // dernière bougie entièrement fermée
  const rounds = [];
  for (let r = lastClosed; r > now - ROUND - WINDOW + 30; r -= ROUND) rounds.push(r);

  // état des 12 rondes de la dernière heure, lues en parallèle (marche sur toute chaîne, sans Multicall)
  const states = await Promise.all(rounds.map((r) => pub.readContract({ address, abi: ABI, functionName: "rounds", args: [BigInt(r)] })));
  const todo = rounds.filter((r, i) => { const [g, d, , , res] = states[i]; return res === 0 && g + d > 0n; });
  if (!todo.length) return [];

  const candles = await hlCandles(coin, Math.min(...todo) - ROUND, Math.floor(Date.now() / 1000));   // jamais dans le futur
  const byOpen = new Map(candles.map((k) => [Math.round(k.t / 1000), k]));
  const out = [];
  let nonce = await pub.getTransactionCount({ address: account.address, blockTag: "pending" });
  for (const r of todo.sort((a, b) => a - b)) {
    const k = byOpen.get(r);
    // la bougie doit être vraiment close sur Hyperliquid : 10 s après sa fin à l'heure réelle, et la suivante déjà ouverte
    const closed = k && Date.now() / 1000 >= Math.ceil(k.T / 1000) + 10 && byOpen.has(r + ROUND);
    if (!closed) { out.push({ round: r, action: "wait", error: "candle not final on Hyperliquid yet" }); continue; }
    try {
      const hash = await wallet.writeContract({ address, abi: ABI, functionName: "settle", args: [BigInt(r), toMicro(k.o), toMicro(k.c)], nonce: nonce++ });
      out.push({ round: r, action: "settled", open: k.o, close: k.c, tx: hash });
      log(`ronde ${r} réglée : ouverture ${k.o}, clôture ${k.c}, tx ${hash}`);
    } catch (e) {
      out.push({ round: r, action: "error", error: String(e.shortMessage || e.message || e) });
      nonce = await pub.getTransactionCount({ address: account.address, blockTag: "pending" });
    }
  }
  // on attend les reçus pour rendre un état exact
  await Promise.all(out.filter((o) => o.tx).map((o) => pub.waitForTransactionReceipt({ hash: o.tx, timeout: 20_000 })
    .then((rc) => { o.status = rc.status; }).catch(() => { o.status = "pending"; })));
  return out;
}

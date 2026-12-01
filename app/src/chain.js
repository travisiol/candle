// Next Candle — lien entre le site et le contrat (empaqueté avec viem dans site/js/chain.bundle.js : npm run build).
import { createPublicClient, createWalletClient, custom, http, defineChain, parseEther, formatEther, getAddress, parseAbiItem } from "viem";

export const BET_LOCK = 15;   // les mises ferment 15 s avant l'ouverture (comme le contrat)
const BET_EVENT = parseAbiItem("event Bet(uint256 indexed round, address indexed player, bool green, uint256 amount)");

export const ABI = [
  { type: "function", name: "rounds", stateMutability: "view", inputs: [{ type: "uint256" }],
    outputs: [{ type: "uint128" }, { type: "uint128" }, { type: "uint64" }, { type: "uint64" }, { type: "uint8" }, { type: "uint16" }, { type: "uint128" }] },
  { type: "function", name: "claimed", stateMutability: "view", inputs: [{ type: "uint256" }, { type: "address" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "greenOf", stateMutability: "view", inputs: [{ type: "uint256" }, { type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "redOf", stateMutability: "view", inputs: [{ type: "uint256" }, { type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "claimable", stateMutability: "view", inputs: [{ type: "uint256" }, { type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "feeBps", stateMutability: "view", inputs: [], outputs: [{ type: "uint16" }] },
  { type: "function", name: "minBet", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "maxBet", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "paused", stateMutability: "view", inputs: [], outputs: [{ type: "bool" }] },
  { type: "function", name: "bet", stateMutability: "payable", inputs: [{ type: "uint256" }, { type: "bool" }], outputs: [] },
  { type: "function", name: "claim", stateMutability: "nonpayable", inputs: [{ type: "uint256[]" }], outputs: [] },
];

let cfg, chain, pub, wallet, account, provider;
const listeners = new Set();
const emit = () => listeners.forEach((f) => f(state()));
export const state = () => ({ account, chainOk: !!wallet, configured: !!(cfg && cfg.contract), net: cfg && cfg.net });
export const onChange = (f) => { listeners.add(f); return () => listeners.delete(f); };

export function init(c) {
  cfg = c;
  chain = defineChain({ id: c.id, name: c.name, nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
    rpcUrls: { default: { http: [c.rpc] } }, blockExplorers: c.explorer ? { default: { name: "Explorer", url: c.explorer } } : undefined });
  pub = createPublicClient({ chain, transport: http(c.rpc) });
  return state();
}
export const txUrl = (h) => cfg.explorer ? cfg.explorer + (cfg.txPath || "/tx/") + h : "";
export const fmt = (wei, d = 2) => { const n = Number(formatEther(wei)); return n.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: n > 0 && n < 1 ? 2 : 0 }); };

/* ---------- wallets (EIP-6963 : tous les wallets installés se présentent) ---------- */
const found = new Map();
if (typeof window !== "undefined") {
  window.addEventListener("eip6963:announceProvider", (e) => { found.set(e.detail.info.uuid, e.detail); });
  window.dispatchEvent(new Event("eip6963:requestProvider"));
}
export function wallets() {
  const list = [...found.values()];
  if (!list.length && typeof window !== "undefined" && window.ethereum) list.push({ info: { uuid: "injected", name: "Browser wallet", icon: "" }, provider: window.ethereum });
  return list;
}

async function ensureChain(p) {
  const hex = "0x" + cfg.id.toString(16);
  const cur = await p.request({ method: "eth_chainId" });
  if (cur === hex) return;
  try { await p.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] }); }
  catch (e) {
    if (e && (e.code === 4902 || /unrecognized|not added|unknown chain/i.test(e.message || ""))) {
      await p.request({ method: "wallet_addEthereumChain", params: [{ chainId: hex, chainName: cfg.name,
        nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 }, rpcUrls: [cfg.rpc], blockExplorerUrls: cfg.explorer ? [cfg.explorer] : [] }] });
    } else throw e;
  }
}

export async function connect(detail) {
  provider = detail.provider;
  const [addr] = await provider.request({ method: "eth_requestAccounts" });
  await ensureChain(provider);
  account = getAddress(addr);
  wallet = createWalletClient({ chain, transport: custom(provider), account });
  provider.on?.("accountsChanged", (a) => { account = a[0] ? getAddress(a[0]) : undefined; if (!account) wallet = undefined; emit(); });
  provider.on?.("chainChanged", () => { emit(); });
  localStorage.setItem("nc-wallet", detail.info.uuid);
  emit();
  return account;
}
export function disconnect() { account = undefined; wallet = undefined; localStorage.removeItem("nc-wallet"); emit(); }

/* ---------- lectures ---------- */
const read = (functionName, args = []) => pub.readContract({ address: cfg.contract, abi: ABI, functionName, args });
export async function settings() {
  if (!cfg.contract) return null;
  const [feeBps, minBet, maxBet, paused] = await Promise.all([read("feeBps"), read("minBet"), read("maxBet"), read("paused")]);
  return { feeBps: Number(feeBps), minBet, maxBet, paused };
}
export async function pot(round) { if (!cfg.contract) return null; const r = await read("rounds", [BigInt(round)]); return { green: r[0], red: r[1], result: r[4], feeBps: Number(r[5]) }; }
export async function mine(round, addr = account) {
  const [g, r] = await Promise.all([read("greenOf", [BigInt(round), addr]), read("redOf", [BigInt(round), addr])]);
  return { green: g, red: r };
}
export const balance = (addr = account) => pub.getBalance({ address: addr });

/* ---------- mes rondes (gardées dans ce navigateur) ---------- */
const key = () => "nc-rounds-" + cfg.id + "-" + (account || "").toLowerCase();
export const myRounds = () => JSON.parse(localStorage.getItem(key()) || "[]");
/** Retrouve les rondes jouées par ce wallet sur la chaîne (événements Bet), même depuis un autre appareil. */
export async function syncRounds() {
  if (!cfg.contract || !account) return myRounds();
  try {
    const latest = await pub.getBlockNumber();
    const from = cfg.fromBlock ? BigInt(cfg.fromBlock) : (latest > 400_000n ? latest - 400_000n : 0n);   // ~11 h de blocs Elysium
    const logs = await pub.getLogs({ address: cfg.contract, event: BET_EVENT, args: { player: account }, fromBlock: from, toBlock: latest });
    logs.forEach((l) => remember(Number(l.args.round)));
  } catch (e) { /* RPC qui limite la plage : on garde la liste locale */ }
  return myRounds();
}
const remember = (round) => { const s = new Set(myRounds()); s.add(Number(round)); localStorage.setItem(key(), JSON.stringify([...s].sort((a, b) => b - a).slice(0, 200))); };
/** L'historique des rondes jouées depuis ce navigateur : côté, mise, résultat, prix déposés (la preuve), gain. */
export async function history(limit = 12) {
  if (!cfg.contract || !account) return [];
  const rs = (await syncRounds()).slice(0, limit);
  return Promise.all(rs.map(async (r) => {
    const R = BigInt(r);
    const [rd, g, d, due, done] = await Promise.all([read("rounds", [R]), read("greenOf", [R, account]), read("redOf", [R, account]), read("claimable", [R, account]), read("claimed", [R, account])]);
    return { round: r, green: g, red: d, result: Number(rd[4]), open: Number(rd[2]) / 1e6, close: Number(rd[3]) / 1e6, claimable: due, claimed: done };
  }));
}

export async function claims() {
  if (!cfg.contract || !account) return [];
  const rs = await syncRounds();
  const amts = await Promise.all(rs.map((r) => read("claimable", [BigInt(r), account])));
  return rs.map((r, i) => ({ round: r, amount: amts[i] })).filter((x) => x.amount > 0n);
}

/* ---------- écritures ---------- */
function niceError(e) {
  const m = String(e?.shortMessage || e?.message || e);
  if (/User rejected|denied|4001/i.test(m)) return "You cancelled in your wallet. Nothing was sent.";
  if (/BetsClosed|BadRound/.test(m)) return "Bets on this round just closed. Nothing was taken: try again on the next round.";
  if (/Paused/.test(m)) return "Bets are paused for a moment. Your HYPE stayed in your wallet.";
  if (/BadAmount/.test(m)) return "This amount is outside the limits of a round.";
  if (/insufficient funds/i.test(m)) return "Not enough HYPE on Elysium for this bet plus gas.";
  return m.split("\n")[0].slice(0, 160);
}

/** Miser. onStep(étape) : "sign" → "confirm" → "done". */
export async function placeBet(round, green, amountHype, onStep = () => {}) {
  if (!wallet) throw new Error("Connect a wallet first.");
  if (Date.now() / 1000 > Number(round) - BET_LOCK) throw new Error("Bets on this round just closed. Nothing was taken: try again on the next round.");
  const value = parseEther(String(amountHype));
  const bal = await balance();
  if (bal < value) throw new Error(`You need ${fmt(value, 4)} HYPE on Elysium plus a little gas. This wallet holds ${fmt(bal, 4)} HYPE.`);
  try {
    onStep("sign");
    const hash = await wallet.writeContract({ address: cfg.contract, abi: ABI, functionName: "bet", args: [BigInt(round), green], value });
    remember(round);                 // dès le hash : la ronde reste suivie même si l'onglet se ferme
    onStep("confirm", hash);
    const rc = await pub.waitForTransactionReceipt({ hash });
    if (rc.status !== "success") throw new Error("The transaction failed on Elysium. Your HYPE was not taken.");
    onStep("done", hash);
    return hash;
  } catch (e) { throw new Error(niceError(e)); }
}

export async function claimAll(onStep = () => {}) {
  const list = await claims();
  if (!list.length) throw new Error("Nothing to claim yet.");
  try {
    onStep("sign");
    const hash = await wallet.writeContract({ address: cfg.contract, abi: ABI, functionName: "claim", args: [list.map((x) => BigInt(x.round))] });
    onStep("confirm", hash);
    const rc = await pub.waitForTransactionReceipt({ hash });
    if (rc.status !== "success") throw new Error("The claim failed on Elysium. Nothing moved.");
    onStep("done", hash);
    return { hash, total: list.reduce((s, x) => s + x.amount, 0n) };
  } catch (e) { throw new Error(niceError(e)); }
}

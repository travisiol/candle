// Test de bout en bout en local : contrat déployé sur une chaîne Hardhat qui vit 40 minutes dans le passé,
// trois joueurs misent, la bougie se ferme, le VRAI robot règle avec les VRAIES bougies de Hyperliquid,
// puis les gagnants réclament. Lancer : (chaîne locale sur 8546) puis node scripts/e2e-local.mjs
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, http, parseEther, formatEther, defineChain } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { runKeeper, toMicro } from "../../site/api/_lib/keeper.js";

const RPC = "http://127.0.0.1:8546";
const chain = defineChain({ id: 31337, name: "local", nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
// comptes de test publics de Hardhat (n'ont de valeur nulle part)
const KEYS = ["0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80", "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a", "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
  "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a", "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba"];
const [owner, keeper, treasury, alice, bob, carol] = KEYS.map((k) => privateKeyToAccount(k));
const pub = createPublicClient({ chain, transport: http(RPC) });
const w = (a) => createWalletClient({ chain, transport: http(RPC), account: a });
const art = JSON.parse(readFileSync(new URL("../artifacts/contracts/NextCandle.sol/NextCandle.json", import.meta.url)));
const send = (m, p = []) => fetch(RPC, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: m, params: p }) }).then((r) => r.json());
const ok = (cond, msg) => { if (!cond) { console.error("ÉCHEC :", msg); process.exit(1); } console.log("✔", msg); };

const hash = await w(owner).deployContract({ abi: art.abi, bytecode: art.bytecode, args: [keeper.address, treasury.address, 300, parseEther("0.1"), parseEther("100")] });
const address = (await pub.waitForTransactionReceipt({ hash })).contractAddress;
ok(!!address, "contrat déployé " + address);
const C = { address, abi: art.abi };

const t0 = Number((await pub.getBlock()).timestamp);
const round = (Math.floor(t0 / 300) + 1) * 300;
console.log("heure de la chaîne", new Date(t0 * 1000).toISOString(), "· ronde", new Date(round * 1000).toISOString());
for (const [a, green, amt] of [[alice, true, "10"], [bob, true, "30"], [carol, false, "20"]]) {
  const h = await w(a).writeContract({ ...C, functionName: "bet", args: [BigInt(round), green], value: parseEther(amt) });
  await pub.waitForTransactionReceipt({ hash: h });
}
ok(true, "3 mises posées (vert 10 + 30, rouge 20)");

await send("evm_setNextBlockTimestamp", [round + 300 + 20]); await send("evm_mine");
const env = { NC_RPC: RPC, NC_CHAIN_ID: "31337", NC_CONTRACT: address, NC_KEEPER_KEY: KEYS[1] };
const out = await runKeeper(env, { log: console.log });
ok(out.length === 1 && out[0].action === "settled" && out[0].status === "success", "le robot a réglé la ronde avec la vraie bougie Hyperliquid");

const r = await pub.readContract({ ...C, functionName: "rounds", args: [BigInt(round)] });
const hl = await (await fetch("https://api.hyperliquid.xyz/info", { method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ type: "candleSnapshot", req: { coin: "HYPE", interval: "5m", startTime: round * 1000, endTime: (round + 300) * 1000 } }) })).json();
const k = hl.find((x) => x.t === round * 1000);
ok(r[2] === toMicro(k.o) && r[3] === toMicro(k.c), `prix déposés = bougie Hyperliquid (ouverture ${k.o}, clôture ${k.c})`);
const expected = k.c === k.o ? 3 : (+k.c > +k.o ? 1 : 2);
ok(r[4] === expected, "résultat " + ["", "vert", "rouge", "nul"][r[4]]);

const again = await runKeeper(env);
ok(again.length === 0, "un 2e passage du robot ne refait rien");

for (const a of [alice, bob, carol]) {
  const due = await pub.readContract({ ...C, functionName: "claimable", args: [BigInt(round), a.address] });
  console.log("  à réclamer", a.address.slice(0, 8), formatEther(due), "HYPE");
  if (due > 0n) await pub.waitForTransactionReceipt({ hash: await w(a).writeContract({ ...C, functionName: "claim", args: [[BigInt(round)]] }) });
}
if (r[4] !== 3) await pub.waitForTransactionReceipt({ hash: await w(carol).writeContract({ ...C, functionName: "sweepFees" }) });
ok((await pub.getBalance({ address })) === 0n, "contrat vide après les paiements : rien de bloqué");
console.log("trésorerie", formatEther(await pub.getBalance({ address: treasury.address })), "HYPE (10000 au départ + frais)");

// Un passage du robot depuis ce PC (même code que la route Vercel /api/keeper). Usage :
//   node scripts/keeper-once.mjs testnet           (un passage)
//   node scripts/keeper-once.mjs testnet --loop    (toutes les 30 s, pour tester sans Vercel)
import { readFileSync } from "node:fs";
import { runKeeper } from "../../site/api/_lib/keeper.js";

const NETS = { testnet: { id: 99801, rpc: "https://testnet-rpc.elysium.kinetiq.xyz", name: "Elysium Testnet" }, mainnet: { id: 99901, rpc: "https://rpc.elysium.kinetiq.xyz", name: "Elysium" } };
const net = process.argv[2] || "testnet";
const env = Object.fromEntries(readFileSync(new URL("../.env.local", import.meta.url), "utf8").split(/\r?\n/).filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const dep = JSON.parse(readFileSync(new URL("../deployments.json", import.meta.url)));
const E = { NC_RPC: NETS[net].rpc, NC_CHAIN_ID: String(NETS[net].id), NC_CHAIN_NAME: NETS[net].name, NC_CONTRACT: dep[net].address, NC_KEEPER_KEY: env.NC_KEEPER_KEY };
const once = async () => { const out = await runKeeper(E, { log: console.log }); console.log(new Date().toISOString(), out.length ? JSON.stringify(out) : "rien à régler"); };
await once();
if (process.argv.includes("--loop")) setInterval(() => once().catch((e) => console.error(e.shortMessage || e.message)), 30_000);

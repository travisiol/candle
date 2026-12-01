// Déploie le contrat Next Candle. Usage :
//   node scripts/deploy.mjs testnet            (Elysium Testnet, chain 99801)
//   node scripts/deploy.mjs mainnet --yes      (Elysium, chain 99901 : HYPE réels, --yes obligatoire)
// Réglages lus dans app/.env.local : NC_DEPLOYER_KEY, NC_KEEPER_KEY, NC_TREASURY (sinon le déployeur),
// NC_FEE_BPS (défaut 300 = 3 %, plafonné à 5 % dans le contrat), NC_MIN_BET (défaut 0.1), NC_MAX_BET (défaut 100).
// Écrit l'adresse dans site/js/config.js (CONTRACTS[net]) et dans app/deployments.json.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createPublicClient, createWalletClient, http, defineChain, parseEther, formatEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const NETS = {
  testnet: { id: 99801, name: "Elysium Testnet", rpc: "https://testnet-rpc.elysium.kinetiq.xyz", explorer: "https://explorer-elysium-testnet.t.conduit.xyz/address/" },
  mainnet: { id: 99901, name: "Elysium", rpc: "https://rpc.elysium.kinetiq.xyz", explorer: "https://elysium.kinetiq.xyz/address/" },
};
const net = process.argv[2];
if (!NETS[net]) { console.error("Réseau : testnet ou mainnet"); process.exit(1); }
if (net === "mainnet" && !process.argv.includes("--yes")) { console.error("Mainnet = vrais HYPE. Relancer avec --yes une fois les frais et la trésorerie validés."); process.exit(1); }

const env = Object.fromEntries(readFileSync(new URL("../.env.local", import.meta.url), "utf8").split(/\r?\n/).filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const N = NETS[net];
const chain = defineChain({ id: N.id, name: N.name, nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 }, rpcUrls: { default: { http: [N.rpc] } } });
const deployer = privateKeyToAccount(env.NC_DEPLOYER_KEY);
const keeper = privateKeyToAccount(env.NC_KEEPER_KEY);
const treasury = env.NC_TREASURY || deployer.address;
const fee = Number(env.NC_FEE_BPS || 300), minBet = parseEther(env.NC_MIN_BET || "0.1"), maxBet = parseEther(env.NC_MAX_BET || "100");
const pub = createPublicClient({ chain, transport: http(N.rpc) });
const wallet = createWalletClient({ chain, transport: http(N.rpc), account: deployer });

const live = Number(await pub.getChainId());
if (live !== N.id) { console.error(`Le RPC répond chain ${live}, attendu ${N.id}. Arrêt.`); process.exit(1); }
const bal = await pub.getBalance({ address: deployer.address });
console.log(`${N.name} · déployeur ${deployer.address} · solde ${formatEther(bal)} HYPE`);
if (bal === 0n) { console.error("Le déployeur n'a pas de HYPE pour le gaz. Envoyez-en un peu à l'adresse ci-dessus."); process.exit(2); }

const art = JSON.parse(readFileSync(new URL("../artifacts/contracts/NextCandle.sol/NextCandle.json", import.meta.url)));
const hash = await wallet.deployContract({ abi: art.abi, bytecode: art.bytecode, args: [keeper.address, treasury, fee, minBet, maxBet] });
console.log("transaction", hash);
const rc = await pub.waitForTransactionReceipt({ hash });
if (rc.status !== "success") { console.error("Déploiement échoué."); process.exit(1); }
const address = rc.contractAddress;
console.log(`contrat ${address}\n${N.explorer}${address}`);

// le robot a besoin d'un peu de gaz : 0,05 HYPE si son solde est vide
const kb = await pub.getBalance({ address: keeper.address });
if (kb < parseEther("0.01") && bal > parseEther("0.1")) {
  const h = await wallet.sendTransaction({ to: keeper.address, value: parseEther("0.05") });
  await pub.waitForTransactionReceipt({ hash: h });
  console.log("0,05 HYPE envoyés au robot pour son gaz");
}

const dep = existsSync(new URL("../deployments.json", import.meta.url)) ? JSON.parse(readFileSync(new URL("../deployments.json", import.meta.url))) : {};
dep[net] = { address, chainId: N.id, keeper: keeper.address, treasury, feeBps: fee, minBet: formatEther(minBet), maxBet: formatEther(maxBet), tx: hash, at: new Date().toISOString() };
writeFileSync(new URL("../deployments.json", import.meta.url), JSON.stringify(dep, null, 2));
const cfgFile = new URL("../../site/js/config.js", import.meta.url);
const cfg = readFileSync(cfgFile, "utf8").replace(new RegExp(`(${net}: )"[^"]*"`), `$1"${address}"`);
writeFileSync(cfgFile, cfg);
console.log("adresse écrite dans site/js/config.js et app/deployments.json");

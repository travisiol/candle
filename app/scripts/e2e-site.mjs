// Parcours complet du site sur la chaîne locale, dans un vrai Chrome sans fenêtre, avec un wallet simulé (EIP-6963)
// qui relaie au nœud Hardhat (comptes de test déverrouillés). Joueur A mise sur la vraie page ; joueur B mise en face par script.
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createPublicClient, createWalletClient, http, parseEther, formatEther, defineChain } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { runKeeper } from "file:///C:/Users/wowo2/Desktop/Tech%20Maker/projets/NextCandle/site/api/_lib/keeper.js";

const RPC = "http://127.0.0.1:8546", SITE = "http://localhost:3407";
const OUT = process.argv[2];
const chain = defineChain({ id: 31337, name: "local", nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const K = ["0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80", "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a", "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
  "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a"];
const [owner, keeper, treasury, playerA, playerB] = K.map((k) => privateKeyToAccount(k));
const pub = createPublicClient({ chain, transport: http(RPC) });
const w = (a) => createWalletClient({ chain, transport: http(RPC), account: a });
const rpc = (m, p = []) => fetch(RPC, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: m, params: p }) }).then((r) => r.json());
let snapId = null;
const ok = async (c, m) => { if (!c) { console.error("ÉCHEC :", m); if (snapId) await fetch("http://127.0.0.1:8546", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "evm_revert", params: [snapId] }) }); process.exit(1); } console.log("✔", m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const snap = (await rpc("evm_snapshot")).result; snapId = snap;   // remis à la fin : la chaîne ne garde pas d'avance sur l'heure réelle
// 1. la chaîne locale à l'heure réelle, contrat neuf
const nowSec = Math.floor(Date.now() / 1000);
const tChain = Number((await pub.getBlock()).timestamp);
if (tChain < nowSec) { await rpc("evm_setNextBlockTimestamp", [nowSec]); await rpc("evm_mine"); }
await rpc("evm_setAutomine", [true]);
const art = JSON.parse(readFileSync("C:/Users/wowo2/Desktop/Tech Maker/projets/NextCandle/app/artifacts/contracts/NextCandle.sol/NextCandle.json"));
const dh = await w(owner).deployContract({ abi: art.abi, bytecode: art.bytecode, args: [keeper.address, treasury.address, 300, parseEther("0.1"), parseEther("100")] });
const address = (await pub.waitForTransactionReceipt({ hash: dh })).contractAddress;
await ok(address, "contrat local " + address);

// 2. Chrome sans fenêtre
const CH = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const port = 9700 + Math.floor(Math.random() * 200), prof = process.cwd() + "/prof-e" + port; mkdirSync(prof, { recursive: true });
const proc = spawn(CH, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, "about:blank"], { stdio: "ignore" });
let ver; for (let i = 0; i < 100; i++) { try { ver = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); if (ver.length) break; } catch {} await sleep(250); }
const ws = new WebSocket(ver.find((t) => t.type === "page").webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
let id = 0; const pend = new Map(); const logs = [];
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } if (d.method === "Runtime.consoleAPICalled") logs.push(d.params.args.map((a) => a.value).join(" ")); if (d.method === "Runtime.exceptionThrown") logs.push("EXC " + JSON.stringify(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text)); };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (e) => { const r = await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true }); return r.result?.result?.value; };
const shot = async (name) => { const s = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(`${OUT}/${name}.png`, Buffer.from(s.result.data, "base64")); };
const waitFor = async (expr, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(expr)) return true; await sleep(300); } return false; };

await send("Runtime.enable"); await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
// le wallet simulé : s'annonce en EIP-6963 et relaie au nœud local, compte = joueur A
await send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
  const ACC = "${playerA.address}";
  const provider = { _l: {}, on(e, f) { (this._l[e] ||= []).push(f); }, removeListener() {},
    async request({ method, params }) {
      if (method === "eth_requestAccounts" || method === "eth_accounts") return [ACC];
      if (method === "eth_chainId") return "0x7a69";
      if (method === "wallet_switchEthereumChain" || method === "wallet_addEthereumChain") return null;
      const r = await fetch("${RPC}", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: params || [] }) }).then((x) => x.json());
      if (r.error) { const e = new Error(r.error.message); e.code = r.error.code; throw e; }
      return r.result;
    } };
  const detail = Object.freeze({ info: { uuid: "sim-1", name: "Test wallet", icon: "", rdns: "test.wallet" }, provider });
  window.addEventListener("eip6963:requestProvider", () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail })));
})();` });
await send("Page.navigate", { url: `${SITE}/?net=local&contract=${address}&v=e2e${Date.now()}` });
await sleep(4000);

// 3. ouvrir le ticket, connecter, miser 2 HYPE sur vert
await ev(`document.querySelector('.hero .btn-green').click(); true`);
await ok(await waitFor(`document.querySelector('[data-slip-pot]') && !document.querySelector('[data-slip-pot]').hidden`), "le ticket lit la cagnotte en direct sur le contrat");
await ev(`document.querySelector('[data-chips] [data-v="5"]').click(); true`);
await ev(`document.querySelector('[data-slip-go]').click(); true`);   // 1er clic : connexion
await ok(await waitFor(`!document.querySelector('[data-slip-who]').hidden`), "wallet connecté : " + (await ev(`document.querySelector('[data-slip-who]').textContent`)));
// pas dans les 20 dernières secondes avant l'ouverture (les mises ferment 15 s avant) : sinon on attend la ronde suivante
while ((Math.ceil(Date.now() / 300000) * 300000) - Date.now() < 20000) await sleep(1000);
const round = await ev(`Math.ceil(Date.now()/300000)*300`);
await ev(`document.querySelector('[data-slip-go]').click(); true`);   // 2e clic : mise
await ok(await waitFor(`document.querySelector('[data-slip-note]').classList.contains('is-ok')`, 30000), "mise confirmée : " + (await ev(`document.querySelector('[data-slip-note]').textContent`)));
await shot("1-mise");
const mineA = await pub.readContract({ address, abi: art.abi, functionName: "greenOf", args: [BigInt(round), playerA.address] });
await ok(mineA === parseEther("5"), "le contrat a bien 5 HYPE de A sur vert pour la ronde " + round);

// 4. B mise rouge en face (script), la cagnotte du ticket se met à jour
await pub.waitForTransactionReceipt({ hash: await w(playerB).writeContract({ address, abi: art.abi, functionName: "bet", args: [BigInt(round), false], value: parseEther("3") }) });
await ok(await waitFor(`/3 HYPE/.test(document.querySelector('[data-slip-pot]').textContent)`, 10000), "cagnotte mise à jour dans le ticket : " + (await ev(`document.querySelector('[data-slip-pot]').textContent`)));
await ok(await waitFor(`!document.querySelector('[data-hero-pot]').hidden && /3 HYPE/.test(document.querySelector('[data-hero-pot]').textContent)`, 12000), "cagnotte dans le hero : " + (await ev(`document.querySelector('[data-hero-pot]').textContent`)));
await ok(/bets open/.test(await ev(`document.querySelector('[data-slip-hist]').textContent`)), "historique : " + (await ev(`document.querySelector('[data-slip-hist]').textContent`)));
await shot("2-cagnotte");

// 5. on avance la chaîne après la clôture (bougie rejouée : on règle avec des prix choisis, verte)
await rpc("evm_setNextBlockTimestamp", [round + 330]); await rpc("evm_mine");
await pub.waitForTransactionReceipt({ hash: await w(keeper).writeContract({ address, abi: art.abi, functionName: "settle", args: [BigInt(round), 70_000_000n, 70_100_000n] }) });
await ok(true, "ronde réglée verte (prix fictifs : la bougie réelle n'est pas encore fermée)");

// 6. rouvrir le ticket : les gains apparaissent, A réclame depuis la page
await ev(`document.querySelector('[data-slip-close]').click(); true`); await sleep(600);
const before = await pub.getBalance({ address: playerA.address });
await ev(`document.querySelector('.hero .btn-green').click(); true`);
await ok(await waitFor(`!document.querySelector('[data-slip-claim]').hidden`, 15000), "gains affichés : " + (await ev(`document.querySelector('[data-slip-mine-line]').textContent`)));
await shot("3-gains");
await ev(`document.querySelector('[data-slip-claim]').click(); true`);
await ok(await waitFor(`/sent to your wallet/.test(document.querySelector('[data-slip-note]').textContent)`, 20000), "réclamé depuis la page : " + (await ev(`document.querySelector('[data-slip-note]').textContent`)));
const after = await pub.getBalance({ address: playerA.address });
console.log("  solde de A :", formatEther(after - before), "HYPE reçus (moins le gaz)");
await ok(after > before + parseEther("7.8"), "A a reçu ~7,91 HYPE (5 + 3 − 3 %)");
await shot("4-reclame");
await ok(await waitFor(`/won · claimed/.test(document.querySelector('[data-slip-hist]').textContent)`, 10000), "historique après réclamation : " + (await ev(`document.querySelector('[data-slip-hist]').textContent`)));
await ev(`window.open = () => null; document.querySelector('[data-share]').click(); true`);
await ok(await waitFor(`/card is downloaded/.test(document.querySelector('[data-slip-note]').textContent)`, 10000), "carte de partage générée");
const card = await ev(`(async () => { const r = await fetch('img/hero-stage-20-green.webp'); return r.ok })()`);
await ok(card, "image de fin disponible pour la carte");

// 6 bis. autre appareil : mémoire du navigateur vidée, les rondes reviennent depuis la chaîne (événements Bet)
await ev(`localStorage.removeItem(Object.keys(localStorage).find(k => k.startsWith('nc-rounds')) || 'x'); true`);
await send("Page.reload"); await sleep(4500);
await ev(`document.querySelector('.hero .btn-green').click(); true`);
await ev(`document.querySelector('[data-slip-go]').click(); true`);
await ok(await waitFor(`/won · claimed/.test(document.querySelector('[data-slip-hist]').textContent)`, 20000), "rondes retrouvées sur la chaîne sans mémoire locale : " + (await ev(`document.querySelector('[data-slip-hist]').textContent`)));

// 7. le ticket défile (molette) sur un petit écran
await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 640, deviceScaleFactor: 1, mobile: true });
await sleep(500);
const sc = await ev(`(async () => { const s = document.querySelector('.slip'); s.scrollTop = 0; const h = s.scrollHeight - s.clientHeight; s.dispatchEvent(new WheelEvent('wheel', { deltaY: 400, bubbles: true })); await new Promise(r=>setTimeout(r,300)); s.scrollBy(0, 400); await new Promise(r=>setTimeout(r,300)); return JSON.stringify({ scrollable: h, top: s.scrollTop, lenisStopped: !!(window.lenis && window.lenis.isStopped) }); })()`);
console.log("  défilement du ticket :", sc);
await ok(JSON.parse(sc).top > 0, "le ticket défile sur petit écran");
await shot("5-mobile-defile");
console.log("journal de la page :", logs.filter((l) => /EXC|error/i.test(l)).slice(0, 5));
await rpc("evm_revert", [snap]);
ws.close(); proc.kill(); process.exit(0);

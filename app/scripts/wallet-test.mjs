// Teste la connexion du wallet sur la page telle que l'utilisateur la voit (réseau principal, contrat pas encore déployé).
// Wallet simulé façon Rabby/MetaMask : s'annonce en EIP-6963, démarre sur Ethereum (0x1), accepte l'ajout et le passage sur Elysium,
// lit les soldes sur le vrai RPC d'Elysium. Adresse de lecture seule : le déployeur du projet (aucune clé utilisée).
import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
const OUT = process.argv[2], W = +process.argv[3] || 1440, H = +process.argv[4] || 900;
const CH = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const port = 9800 + Math.floor(Math.random() * 150), prof = process.cwd() + "/prof-w" + port; mkdirSync(prof, { recursive: true });
const proc = spawn(CH, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ver; for (let i = 0; i < 100; i++) { try { ver = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); if (ver.length) break; } catch {} await sleep(250); }
const ws = new WebSocket(ver.find((t) => t.type === "page").webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
let id = 0; const pend = new Map(); const logs = [];
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } if (d.method === "Runtime.exceptionThrown") logs.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text); if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") logs.push(d.params.args.map((a) => a.value || a.description).join(" ")); };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (e) => (await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true })).result?.result?.value;
const shot = async (n) => { const s = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(`${OUT}/${n}.png`, Buffer.from(s.result.data, "base64")); };
const waitFor = async (e, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(e)) return true; await sleep(300); } return false; };
const ok = (c, m) => { console.log(c ? "✔" : "✘", m); if (!c) process.exitCode = 1; };

await send("Runtime.enable"); await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: W < 600 });
await send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
  const ACC = "0x83FAdA6B74c1282186cEEb6EE92fFD91F7fc0EF6"; let chain = "0x1"; const known = new Set(["0x1"]);
  window.__calls = [];
  const provider = { _l: {}, on(e, f) { (this._l[e] ||= []).push(f); }, removeListener() {},
    async request({ method, params }) {
      window.__calls.push(method);
      if (method === "eth_requestAccounts" || method === "eth_accounts") return [ACC];
      if (method === "eth_chainId") return chain;
      if (method === "wallet_switchEthereumChain") { const c = params[0].chainId; if (!known.has(c)) { const e = new Error("Unrecognized chain ID"); e.code = 4902; throw e; } chain = c; return null; }
      if (method === "wallet_addEthereumChain") { window.__added = params[0]; known.add(params[0].chainId); chain = params[0].chainId; return null; }
      const r = await fetch(window.__added ? window.__added.rpcUrls[0] : "", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: params || [] }) }).then((x) => x.json());
      if (r.error) throw new Error(r.error.message); return r.result;
    } };
  const detail = Object.freeze({ info: { uuid: "sim-rabby", name: "Rabby Wallet", icon: "", rdns: "io.rabby" }, provider });
  window.addEventListener("eip6963:requestProvider", () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail })));
})();` });
await send("Page.navigate", { url: "http://localhost:3407/?w=" + Date.now() });
await sleep(4000);

// 1. depuis l'accueil : bouton de l'en-tête
ok((await ev(`document.querySelector('[data-hdr-wallet]').textContent.trim()`)) === "Connect wallet", "bouton « Connect wallet » dans l'en-tête");
await ev(`document.querySelector('[data-hdr-wallet]').click(); true`);
ok(await waitFor(`document.querySelector('[data-hdr-wallet]').classList.contains('is-on')`), "connecté depuis l'accueil : " + (await ev(`document.querySelector('[data-hdr-wallet]').textContent.trim()`)));
ok(await waitFor(`/HYPE/.test(document.querySelector('[data-hdr-wallet]').textContent)`), "solde lu sur Elysium : " + (await ev(`document.querySelector('[data-hdr-wallet]').textContent.trim()`)));
const added = await ev(`JSON.stringify(window.__added)`);
ok(added && /99901/.test(String(parseInt(JSON.parse(added).chainId, 16))), "réseau ajouté au wallet : " + added);
await shot("w1-entete");

// 2. le ticket : connecté, et le bouton dit honnêtement que les mises attendent le contrat
await ev(`document.querySelector('.hero .btn-green').click(); true`);
ok(await waitFor(`!document.querySelector('[data-slip-who]').hidden`), "ticket : " + (await ev(`document.querySelector('[data-slip-who]').textContent`)));
await ev(`document.querySelector('[data-slip-go]').click(); true`);
ok(await waitFor(`/connected/i.test(document.querySelector('[data-slip-note]').textContent)`), "clic sur le bouton : " + (await ev(`document.querySelector('[data-slip-note]').textContent`)));
await shot("w2-ticket");

// 3. déconnexion puis reconnexion depuis le ticket
await ev(`document.querySelector('[data-slip-who] [data-out]').click(); true`);
ok(await waitFor(`!document.querySelector('[data-hdr-wallet]').classList.contains('is-on')`), "déconnecté");
await ev(`document.querySelector('[data-slip-go]').click(); true`);
ok(await waitFor(`!document.querySelector('[data-slip-who]').hidden`), "reconnecté depuis le ticket");
console.log("appels au wallet :", await ev(`JSON.stringify([...new Set(window.__calls)])`));
console.log("erreurs de la page :", logs.slice(0, 5));
ws.close(); proc.kill(); process.exit(process.exitCode || 0);

/* Next Candle — le ticket de pari, branché sur le contrat d'Elysium.
   S'ouvre depuis chaque bouton Green / Red. Le module de chaîne (viem, ~370 Ko) ne se charge qu'à la première ouverture. */
(() => {
  const MS = 5 * 60 * 1000;
  const $ = (s) => document.querySelector(s);
  const slip = $(".slip"), scrim = $(".slip-scrim");
  const amount = $("[data-slip-amount]"), line = $("[data-slip-line]"), note = $("[data-slip-note]");
  const potEl = $("[data-slip-pot]"), who = $("[data-slip-who]"), walletsEl = $("[data-slip-wallets]");
  const mineEl = $("[data-slip-mine]"), mineLine = $("[data-slip-mine-line]"), claimBtn = $("[data-slip-claim]"), histEl = $("[data-slip-hist]");
  const go = $("[data-slip-go]"), goTitle = go.querySelector("b"), goSub = go.querySelector("small");
  const sides = [...document.querySelectorAll(".side")], chips = [...document.querySelectorAll("[data-chips] button")];
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const CFG = window.NC_CONFIG || {};
  let side = "green", opener = null, timer = 0, potTimer = 0, busy = false;
  let C = null, settings = null, lastPot = null, lastMine = null, potRound = 0;   // module de chaîne, réglages, dernière cagnotte lue

  const nextOpen = () => Math.ceil(Date.now() / MS) * MS;
  const roundSec = () => nextOpen() / 1000;
  const roundNo = (openMs) => "/" + (Math.floor((openMs % 86400000) / MS) + 1);
  const mmss = (ms) => { const s = Math.ceil(ms / 1000); return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0"); };
  const short = (a) => a.slice(0, 6) + "…" + a.slice(-4);
  const amt = () => parseFloat(String(amount.value).replace(",", ".")) || 0;
  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const LOCK = 15000;   // les mises ferment 15 s avant l'ouverture (comme le contrat)
  const say = (html, kind = "") => { note.hidden = !html; note.className = "slip-note" + (kind ? " is-" + kind : ""); note.innerHTML = html || ""; };
  const num = (wei) => Number(wei) / 1e18;

  /* ---------- le texte du ticket ---------- */
  function render() {
    slip.dataset.side = side;
    sides.forEach((b) => b.setAttribute("aria-checked", String(b.dataset.side === side)));
    const v = amt();
    chips.forEach((c) => c.classList.toggle("is-on", +c.dataset.v === v));
    const other = side === "green" ? "red" : "green";
    const fee = lastPot && lastPot.feeBps && (lastPot.green + lastPot.red > 0n) ? lastPot.feeBps / 100 : settings ? settings.feeBps / 100 : null;
    let est = "";
    if (lastPot && v > 0) {
      // ma mise déjà posée est comptée dans la cagnotte : on ne l'ajoute pas deux fois
      const already = lastMine ? num(lastMine[side]) : 0;
      const mineSide = num(lastPot[side]) + v, otherSide = num(lastPot[other]);
      const stake = v + already;
      if (otherSide > 0) est = ` With the pot as it is now, ${already ? `your ${stake} HYPE on ${side}` : "that"} would come back as about <b>${(stake + (stake * otherSide * (1 - (fee || 0) / 100)) / mineSide).toFixed(2)} HYPE</b>.`;
    }
    line.innerHTML = v > 0
      ? `If HYPE closes <b class="${side === "green" ? "up" : "down"}">${side}</b>, your <b>${v} HYPE</b> come back with a share of the ${other} pot, in proportion to your bet${fee != null ? `, minus a ${fee}% fee taken from the ${other} pot` : ""}.${est} If it closes ${other}, they go to the ${other} side.`
      : "Enter how much HYPE you want to bet.";
    renderButton();
  }
  function renderButton() {
    if (busy) return;
    const st = C ? C.state() : { configured: !!CFG.contract };
    goTitle.textContent = "Light your candle";
    if (!st.account) { goSub.textContent = "Connect a wallet to place this bet"; return; }
    if (!st.configured) { goSub.textContent = "Connected · bets open when the contract is live"; return; }
    goSub.textContent = `Bet ${amt() || 0} HYPE on ${side} · round ${roundNo(nextOpen())}`;
  }
  function tick() {
    const open = nextOpen();
    $("[data-slip-round]").textContent = roundNo(open);
    const left = open - LOCK - Date.now();
    $("[data-slip-clock]").textContent = left > 0 ? mmss(left) : "closed";
    if (C && potRound && open / 1000 !== potRound) { potRound = open / 1000; lastPot = lastMine = null; refreshPot(); }   // nouvelle ronde : on relit sa cagnotte
  }

  /* ---------- la chaîne ---------- */
  let loading = null;
  function loadChain() { return loading || (loading = doLoad()); }
  async function doLoad() {
    if (C) return C;
    try {
      const mod = await import("./chain.bundle.js");
      mod.init(CFG);
      C = mod;
      window.NC_CHAIN = mod;
      try { settings = await mod.settings(); } catch (e) { settings = null; }
      C.onChange(() => { renderButton(); renderWho(); refreshMine(); renderHeader(); });
      // reconnexion silencieuse au wallet déjà choisi (sans fenêtre)
      const saved = localStorage.getItem("nc-wallet");
      const w = C.wallets().find((x) => x.info.uuid === saved);
      if (w) { try { const [a] = await w.provider.request({ method: "eth_accounts" }); if (a) await C.connect(w); } catch (e) {} }
    } catch (e) { loading = null; say(`${CFG.name || "Elysium"} is not answering right now. Try again in a moment.`, "err"); }
    renderHeader();
    return C;
  }
  async function refreshPot() {
    if (!C) return;
    try {
      const r = roundSec();
      const p = await C.pot(r); lastPot = p; potRound = r;
      try { settings = await C.settings(); } catch (e) {}   // pause et frais relus à chaque fois
      lastMine = C.state().account ? await C.mine(r) : null;
      potEl.hidden = false;
      potEl.innerHTML = p.green + p.red > 0n
        ? `Pot of round ${roundNo(nextOpen())}: <b class="up">${C.fmt(p.green)} HYPE</b> on green · <b class="down">${C.fmt(p.red)} HYPE</b> on red`
        : `Round ${roundNo(nextOpen())} has no bets yet. Be the first.`;
      render();
    } catch (e) {}
  }
  function renderWho() {
    const st = C && C.state();
    if (!st || !st.account) { who.hidden = true; return; }
    C.balance().then((b) => {
      who.hidden = false;
      who.innerHTML = `${short(st.account)} · ${C.fmt(b, 3)} HYPE on ${CFG.name} · <button type="button" data-out>Disconnect</button>`;
      who.querySelector("[data-out]").onclick = () => C.disconnect();
    }).catch(() => {});
  }
  async function refreshMine() {
    if (!C || !C.state().account) { mineEl.hidden = true; return; }
    try {
      const played = (await C.syncRounds()).length;   // la chaîne d'abord : les rondes reviennent même sur un autre appareil
      if (!played) { mineEl.hidden = true; return; }
      const hist = await C.history();
      mineEl.hidden = false;
      const total = hist.reduce((s, x) => s + x.claimable, 0n);
      mineLine.textContent = total > 0n
        ? `${C.fmt(total, 4)} HYPE waiting for you.`
        : `${played} round${played > 1 ? "s" : ""} played from this browser.`;
      claimBtn.hidden = total === 0n;
      // une ligne par ronde : mon côté, le résultat, les prix déposés (la preuve, à comparer au graphique de Hyperliquid)
      const RES = ["", "green", "red", "void"];
      const nowS = Date.now() / 1000;
      histEl.innerHTML = hist.map((h) => {
        const mySide = h.green > 0n ? "green" : "red", stake = h.green + h.red;
        const res = RES[h.result];
        let status;
        if (!h.result) status = nowS < h.round ? "bets open" : nowS < h.round + 300 ? "burning…" : "closing…";
        else if (res === "void") status = h.claimed ? "refunded" : `refund ${C.fmt(h.claimable, 3)}`;
        else if (res === mySide) status = h.claimed ? "won · claimed" : `won · ${C.fmt(h.claimable, 3)} to claim`;
        else status = "lost";
        const proof = h.result ? ` · ${h.open} → ${h.close}` : "";
        const share = res === mySide && h.result ? ` <button type="button" class="hist-share" data-share="${h.round}" data-side="${res}" data-move="${(((h.close - h.open) / h.open) * 100).toFixed(2)}">Share</button>` : "";
        return `<li class="hist-${res || "open"}"><span class="half" aria-hidden="true"></span><span><b>Round ${roundNo(h.round * 1000)}</b> · ${C.fmt(stake, 3)} on ${mySide}${proof}<br><em>${status}</em>${share}</span></li>`;
      }).join("");
      histEl.querySelectorAll("[data-share]").forEach((b) => (b.onclick = () => shareCard(+b.dataset.share, b.dataset.side, b.dataset.move)));
    } catch (e) {}
  }
  function showWallets(where = walletsEl) {
    const list = C.wallets();
    if (!list.length) { if (where !== walletsEl) openSlip("green", hdr); say(`No wallet found in this browser. Install <a href="https://rabby.io" target="_blank" rel="noopener">Rabby</a> or <a href="https://metamask.io" target="_blank" rel="noopener">MetaMask</a>, then come back.`, "err"); return; }
    if (list.length === 1) return connectWith(list[0]);
    where.hidden = false;
    where.innerHTML = list.map((w, i) => `<button type="button" data-i="${i}">${/^data:image\/(png|svg\+xml|webp|jpeg);/.test(w.info.icon || "") ? `<img src="${esc(w.info.icon)}" alt="" width="20" height="20">` : ""}${esc(w.info.name)}</button>`).join("");
    where.querySelectorAll("button").forEach((b) => (b.onclick = () => { where.hidden = true; connectWith(list[+b.dataset.i]); }));
  }
  async function connectWith(w) {
    say("Approve the connection in your wallet…");
    try { await C.connect(w); say(""); refreshPot(); refreshMine(); renderWho(); renderHeader(); }
    catch (e) { say(/reject|denied|4001/i.test(String(e.message)) ? "Connection cancelled." : `Your wallet could not switch to ${CFG.name}. Add it in your wallet, then try again.`, "err"); }
  }

  /* ---------- le bouton : connecter, puis miser ---------- */
  async function onGo() {
    if (busy) return;
    await loadChain(); if (!C) return;
    if (!C.state().account) return showWallets();
    if (!CFG.contract) { say(`Your wallet is connected on ${CFG.name}. Bets open as soon as the Next Candle contract is live: nothing is sent until then.`); return; }
    const v = amt();
    if (!(v > 0)) { say("Enter how much HYPE you want to bet.", "err"); amount.focus(); return; }
    if (settings && settings.paused) { say("Bets are paused for a moment. Nothing was sent.", "err"); return; }
    busy = true; slip.classList.add("is-busy");
    const round = roundSec();
    if (Date.now() > round * 1000 - LOCK) { busy = false; slip.classList.remove("is-busy"); say(`Bets on round ${roundNo(round * 1000)} are closed. The next round opens in a few seconds.`, "err"); return; }
    try {
      await C.placeBet(round, side === "green", v, (step, hash) => {
        if (step === "sign") { goTitle.textContent = "Sign in your wallet"; goSub.textContent = `${v} HYPE on ${side} · round ${roundNo(round * 1000)}`; }
        if (step === "confirm") { goTitle.textContent = "Lighting…"; goSub.textContent = `Waiting for ${CFG.name} to confirm`; }
        if (step === "done") {
          const link = C.txUrl(hash);
          say(`Your candle is lit: <b>${v} HYPE on ${side}</b>, round ${roundNo(round * 1000)}.${link ? ` <a href="${link}" target="_blank" rel="noopener">See it on ${CFG.name}</a>` : ""}`, "ok");
        }
      });
    } catch (e) { say(esc(e.message), "err"); }
    busy = false; slip.classList.remove("is-busy"); render(); refreshPot(); refreshMine(); renderWho();
  }
  async function onClaim() {
    if (busy || !C) return;
    busy = true; claimBtn.disabled = true; claimBtn.textContent = "Sign in your wallet…";
    try {
      const { hash, total } = await C.claimAll((step) => { if (step === "confirm") claimBtn.textContent = "Claiming…"; });
      const link = C.txUrl(hash);
      say(`${C.fmt(total, 4)} HYPE sent to your wallet.${link ? ` <a href="${link}" target="_blank" rel="noopener">See it on ${CFG.name}</a>` : ""}`, "ok");
    } catch (e) { say(esc(e.message), "err"); }
    busy = false; claimBtn.disabled = false; claimBtn.textContent = "Claim"; refreshMine(); renderWho();
  }

  /* ---------- ouvrir / fermer ---------- */
  function openSlip(s, from) {
    side = s; opener = from; say(""); render(); tick();
    clearInterval(timer); timer = setInterval(tick, 250);
    slip.hidden = scrim.hidden = false;
    document.documentElement.classList.add("slip-open");
    if (window.lenis) window.lenis.stop();
    if (!reduce && window.gsap) {
      const mobile = innerWidth <= 820;
      gsap.fromTo(slip, mobile ? { yPercent: 100 } : { xPercent: 100 }, { xPercent: 0, yPercent: 0, duration: .55, ease: "expo.out" });
      gsap.fromTo(scrim, { opacity: 0 }, { opacity: 1, duration: .3, ease: "power1.out" });
      gsap.fromTo(".slip-scene img", { scale: 1.06, opacity: 0 }, { scale: 1, opacity: 1, duration: .9, ease: "power2.out", delay: .1 });
    }
    sides.find((b) => b.dataset.side === side).focus();
    loadChain().then(() => { render(); renderWho(); refreshPot(); refreshMine(); clearInterval(potTimer); if (C) potTimer = setInterval(refreshPot, 4000); });
  }
  function closeSlip() {
    if (slip.hidden) return;
    const done = () => { slip.hidden = scrim.hidden = true; document.documentElement.classList.remove("slip-open"); if (window.lenis) window.lenis.start(); clearInterval(timer); clearInterval(potTimer); opener && opener.focus(); };
    if (!reduce && window.gsap) {
      const mobile = innerWidth <= 820;
      gsap.to(slip, { ...(mobile ? { yPercent: 100 } : { xPercent: 100 }), duration: .3, ease: "power2.in", onComplete: done });
      gsap.to(scrim, { opacity: 0, duration: .25 });
    } else done();
  }

  /* ---------- la carte à partager après une ronde gagnée ---------- */
  const loadImg = (src) => new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = src; });
  async function shareCard(round, res, move) {
    const W = 1200, H = 630, cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const g = cv.getContext("2d");
    g.fillStyle = "#030303"; g.fillRect(0, 0, W, H);
    try {
      const scene = await loadImg(`img/hero-stage-20-${res}.webp`);
      // la bougie consumée au centre droit de la carte ; les bords de l'image se perdent dans le noir (aucun bord visible)
      const h = H * 1.15, w = h * 1.5, x = 860 - .578 * w, y = H * .5 - .6 * h;
      g.drawImage(scene, x, y, w, h);
      const left = g.createLinearGradient(0, 0, 640, 0); left.addColorStop(0, "rgba(3,3,3,1)"); left.addColorStop(.72, "rgba(3,3,3,.92)"); left.addColorStop(1, "rgba(3,3,3,0)");
      g.fillStyle = left; g.fillRect(0, 0, 640, H);
      const right = g.createLinearGradient(W - 140, 0, W, 0); right.addColorStop(0, "rgba(3,3,3,0)"); right.addColorStop(1, "rgba(3,3,3,1)");
      g.fillStyle = right; g.fillRect(W - 140, 0, 140, H);
      const bottom = g.createLinearGradient(0, H - 110, 0, H); bottom.addColorStop(0, "rgba(3,3,3,0)"); bottom.addColorStop(1, "rgba(3,3,3,1)");
      g.fillStyle = bottom; g.fillRect(0, H - 110, W, 110);
      const title = await loadImg("img/title-wax.webp"); const tw = 330; g.drawImage(title, 64, 56, tw, tw * title.height / title.width);
    } catch (e) {}
    await document.fonts.ready;
    const col = res === "green" ? "#03CB71" : "#F2445A";
    g.fillStyle = "#A7A296"; g.font = "800 30px 'Big Shoulders Display', Impact, sans-serif"; g.fillText(`ROUND ${roundNo(round * 1000)} · HYPE 5-MIN CANDLE`, 64, 318);
    g.fillStyle = col; g.font = "900 150px 'Big Shoulders Display', Impact, sans-serif"; g.fillText(res.toUpperCase(), 58, 458);
    g.fillStyle = "#F3EFE6"; g.font = "500 40px 'JetBrains Mono', monospace"; g.fillText(`${+move >= 0 ? "+" : ""}${move}%`, 64, 520);
    g.fillStyle = "#F3EFE6"; g.font = "800 34px 'Big Shoulders Display', Impact, sans-serif"; g.fillText("I CALLED IT.", 64, 576);
    cv.toBlob(async (blob) => {
      const file = new File([blob], `next-candle-round-${round}.png`, { type: "image/png" });
      const text = `I called the HYPE candle ${res} on Next Candle (${+move >= 0 ? "+" : ""}${move}%).`;
      if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], text }); return; } catch (e) {} }
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = file.name; a.click();
      window.open("https://x.com/intent/post?text=" + encodeURIComponent(text), "_blank", "noopener");
      say("Your card is downloaded: attach it to your post.", "ok");
    }, "image/png");
  }

  window.NC_shareCard = shareCard;   // aussi appelable depuis la console (tests)

  /* ---------- le bouton wallet de l'en-tête ---------- */
  const hdr = $("[data-hdr-wallet]"), hdrTxt = hdr && hdr.querySelector("span:last-child"), hdrList = $("[data-hdr-list]");
  function renderHeader() {
    if (!hdr) return;
    const st = C && C.state();
    if (!st || !st.account) { hdr.classList.remove("is-on"); hdrTxt.textContent = "Connect wallet"; return; }
    hdr.classList.add("is-on");
    hdrTxt.textContent = short(st.account);
    C.balance().then((b) => { hdrTxt.textContent = short(st.account) + " · " + C.fmt(b, 2) + " HYPE"; }).catch(() => {});
  }
  if (hdr) hdr.addEventListener("click", async () => {
    await loadChain(); if (!C) return;
    if (C.state().account) { openSlip("green", hdr); return; }       // déjà connecté : le ticket (gains, déconnexion)
    showWallets(hdrList);
  });
  addEventListener("click", (e) => { if (hdrList && !hdrList.hidden && !e.target.closest("[data-hdr-list],[data-hdr-wallet]")) hdrList.hidden = true; });
  // reconnexion silencieuse dès l'arrivée si ce wallet a déjà été autorisé
  if (localStorage.getItem("nc-wallet")) setTimeout(loadChain, 1500);

  document.querySelectorAll("[data-bet]").forEach((b) => b.addEventListener("click", (e) => { e.preventDefault(); e.stopImmediatePropagation(); openSlip(b.dataset.bet, b); }));
  document.querySelectorAll("[data-slip-close]").forEach((b) => b.addEventListener("click", closeSlip));
  addEventListener("keydown", (e) => { if (e.key === "Escape") closeSlip(); });
  sides.forEach((b) => b.addEventListener("click", () => { side = b.dataset.side; render(); }));
  chips.forEach((c) => c.addEventListener("click", () => { amount.value = c.dataset.v; render(); }));
  amount.addEventListener("input", render);
  go.addEventListener("click", onGo);
  claimBtn.addEventListener("click", onClaim);
})();

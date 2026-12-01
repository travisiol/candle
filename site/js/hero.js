/* Next Candle — hero : la vraie bougie HYPE de 5 minutes de Hyperliquid, en direct.
   Règle de jeu affichée : on mise sur la PROCHAINE bougie ; les mises ferment quand elle s'ouvre (= quand la bougie en cours ferme).
   Pendant la ronde : la couleur qui mène domine (néons), le compte à rebours prend sa couleur dans les 10 dernières secondes.
   À la clôture : l'image du résultat (verte ou rouge) se fond par-dessus, le mot GREEN / RED s'affiche 8 s. */
(() => {
  const BRAND = { coin: "HYPE", interval: "5m", ms: 5 * 60 * 1000, resultHold: 8000, fullMove: .0015 };
  const API = "https://api.hyperliquid.xyz/info";
  const WS = "wss://api.hyperliquid.xyz/ws";

  const hero = document.querySelector(".hero");
  const clockBox = document.querySelector(".clock");
  const $ = (s) => document.querySelector(s);
  const el = { label: $("[data-label]"), clock: $("[data-clock]"), live: $("[data-live]"), say: $("[data-announce]") };
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const finalClock = document.querySelector("[data-final-clock]");
  const root = document.documentElement.style;

  // position de la flamme à chaque étape, relevée sur les images (x, y de la mèche, hauteur de la flamme, en % de l'image)
  const STAGES = [[58.07, 20.0, 9.4], [58.24, 28.9, 9.0], [58.14, 37.1, 8.5], [58.04, 43.9, 6.3], [58.0, 48.9, 6.6], [57.75, 56.5, 5.2]];
  const stageImgs = [...document.querySelectorAll(".stage-img")];
  const wick = document.querySelector(".wick");
  let stage = -1, underTimer = 0;
  function setStage(i) {
    if (i === stage) return;
    const first = stage === -1;
    const prev = stageImgs[stage];
    const back = !first && i < stage;   // nouvelle bougie : elle est déjà là dessous, c'est l'ancienne qui s'efface
    stageImgs.forEach((im) => im.classList.remove("on", "under"));
    if (prev && !first && !back && !reduce) prev.classList.add("under");
    if (first || reduce || back) stageImgs[i].style.transition = "none";
    stageImgs[i].classList.add("on");
    if (first || reduce || back) { void stageImgs[i].offsetWidth; stageImgs[i].style.transition = ""; }
    const [x, y, h] = STAGES[i];
    if (first) { wick.style.transition = "none"; }
    wick.style.setProperty("--wx", x + "%"); wick.style.setProperty("--wy", y + "%"); wick.style.setProperty("--fh", h + "%");
    if (first) { void wick.offsetWidth; wick.style.transition = ""; }
    clearTimeout(underTimer);
    underTimer = setTimeout(() => prev && prev.classList.remove("under"), 1600);
    stage = i;
  }

  let candle = null;        // bougie en cours {t, T, o, c}
  let result = null;        // {side, d, until}
  let lastPoll = 0, lastShown = "";

  const fmtPrice = (p) => "$" + Number(p).toFixed(p >= 100 ? 2 : 3);
  const fmtPct = (x) => (x >= 0 ? "+" : "−") + Math.abs(x * 100).toFixed(2) + "%";
  const mmss = (ms) => { const s = Math.ceil(ms / 1000); return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0"); };
  // chiffres à largeur fixe (la police d'affiche n'a pas de chiffres tabulaires)
  const digits = (txt) => txt.split("").map((ch) => /\d/.test(ch) ? `<span class="d"><i>${ch}</i></span>` : ch === ":" ? `<span class="c">:</span>` : ch).join("");
  // numéro réel et court : la ronde du jour (UTC), de 1 à 288
  const roundNo = (openMs) => "/" + (Math.floor((openMs % 86400000) / BRAND.ms) + 1);
  // les chiffres qui changent roulent (le nouveau monte de 100 % à 0 en 200 ms)
  function setClock(txt) {
    const cells = el.clock.querySelectorAll(".d");
    if (cells.length !== 4 || !lastShown) { el.clock.innerHTML = digits(txt); return; }
    const now = txt.replace(":", ""), before = lastShown.replace(":", "");
    [...now].forEach((ch, i) => {
      if (ch === before[i]) return;
      cells[i].innerHTML = `<i>${ch}</i>`;
      if (!reduce && window.gsap) gsap.from(cells[i].firstChild, { yPercent: -100, duration: .2, ease: "power2.out" });   // un décompte se lit par le haut
    });
  }

  function setCandle(k) {
    const c = { t: +k.t, T: +k.T, o: +k.o, c: +k.c };
    if (candle && c.t > candle.t) showResult(candle);   // la bougie en cours vient de fermer
    if (!candle || c.t >= candle.t) candle = c;
    paintLights();
  }

  function showResult(prev) {
    const d = (prev.c - prev.o) / prev.o;
    const side = prev.c >= prev.o ? "green" : "red";
    result = { side, d, until: Date.now() + BRAND.resultHold };
    hero.classList.remove("is-green", "is-red");
    hero.classList.add("is-" + side);
    el.label.innerHTML = `Round <span class="rn">${roundNo(prev.t)}</span> closed`;
    el.clock.textContent = side.toUpperCase();
    el.say.textContent = "The HYPE candle closed " + side + ", " + fmtPct(d) + ".";
    document.dispatchEvent(new CustomEvent("nc:close", { detail: { t: prev.t, o: prev.o, c: prev.c } }));   // le registre se met à jour
    lastShown = "";
    if (!reduce && window.gsap) gsap.fromTo(el.clock, { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: .45, ease: "power3.out" });
  }

  function paintLights() {
    if (!candle) return;
    const d = (candle.c - candle.o) / candle.o;
    // calé sur les vrais écarts d'une bougie HYPE de 5 min : plein vert vers +0,15 %, plein rouge vers −0,15 %
    const g = Math.max(0, Math.min(1, .5 + d / (2 * BRAND.fullMove)));
    // la couleur qui mène écrase l'autre (pas d'égalité vert / ivoire / rouge qui ferait drapeau)
    const lead = Math.abs(g - .5) * 2, win = .55 + .45 * lead, lose = Math.max(.05, .55 - .5 * lead);
    root.setProperty("--g", (g >= .5 ? win : lose).toFixed(3));
    root.setProperty("--r", (g >= .5 ? lose : win).toFixed(3));
  }

  function tick() {
    const now = Date.now();
    if (result && now > result.until) {
      result = null;
      hero.classList.remove("is-green", "is-red");
    }
    if (!candle) return;
    const left = Math.max(0, candle.T + 1 - now);
    const d = (candle.c - candle.o) / candle.o;
    // le chrono de la section finale suit le même compte à rebours
    if (finalClock) { const f = mmss(left); if (finalClock.textContent !== f) finalClock.textContent = f; }
    // la bougie fond avec le temps : 6 étapes sur les 5 minutes (une toutes les 50 s) ; pendant le résultat, elle reste consumée
    setStage(result ? STAGES.length - 1 : Math.min(STAGES.length - 1, Math.floor((BRAND.ms - left) / (BRAND.ms / STAGES.length))));
    if (result) {
      // pendant le résultat, la ronde suivante continue de compter dans la ligne du bas
      el.live.innerHTML = `HYPE <span class="${result.d >= 0 ? "up" : "down"}">${fmtPct(result.d)}</span>. Bets on round ${roundNo(candle.T + 1)} close in <b>${mmss(left)}</b>`;
      return;
    }
    if (left === 0) {
      if (lastShown !== "00:00") { setClock("00:00"); lastShown = "00:00"; }
      el.label.innerHTML = `Round <span class="rn">${roundNo(candle.T + 1)}</span> · closing…`;
      if (now - lastPoll > 1000) poll();
      return;
    }
    const txt = mmss(left);
    if (txt !== lastShown) {
      setClock(txt);
      lastShown = txt;
      // 10 dernières secondes : le chrono prend la couleur qui mène et bat à chaque seconde
      const final = left <= 10000;
      const rn = `Round <span class="rn">${roundNo(candle.T + 1)}</span>`;
      el.label.innerHTML = final ? `${rn} · ${d >= 0 ? '<span class="up">green</span>' : '<span class="down">red</span>'} leads` : `${rn} · bets close in`;
      if (final && !reduce && window.gsap) gsap.fromTo(el.clock, { scale: 1.05 }, { scale: 1, duration: .35, ease: "power2.out", transformOrigin: innerWidth <= 820 ? "center center" : "left center" });
    }
    el.live.innerHTML = `HYPE <b>${fmtPrice(candle.c)}</b>, <span class="${d > 0 ? "up" : d < 0 ? "down" : ""}">${fmtPct(d)}</span> on the live candle`;
  }

  async function poll() {
    lastPoll = Date.now();
    try {
      const end = Date.now();
      const r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "candleSnapshot", req: { coin: BRAND.coin, interval: BRAND.interval, startTime: end - 3 * BRAND.ms, endTime: end } }) });
      const list = await r.json();
      if (Array.isArray(list) && list.length) {
        if (candle) list.filter((k) => +k.t >= candle.t).forEach(setCandle);   // d'abord la clôture finale, puis la nouvelle bougie
        else setCandle(list[list.length - 1]);
      }
    } catch (e) { if (!candle) el.live.textContent = "Reconnecting to Hyperliquid…"; }
  }

  function connect() {
    let ws;
    try { ws = new WebSocket(WS); } catch (e) { return; }
    ws.onopen = () => ws.send(JSON.stringify({ method: "subscribe", subscription: { type: "candle", coin: BRAND.coin, interval: BRAND.interval } }));
    ws.onmessage = (m) => { try { const d = JSON.parse(m.data); if (d.channel === "candle" && d.data) setCandle(d.data); } catch (e) {} };
    ws.onclose = () => setTimeout(connect, 2000);
  }

  // Arrivée : titre lisible tout de suite (< 300 ms), la scène s'allume juste derrière
  function intro() {
    if (reduce || !window.gsap) return;
    gsap.from(".stage", { opacity: 0, duration: .8, ease: "power2.out" });
    gsap.from(".title-wax img", { y: 24, opacity: 0, duration: .7, ease: "power3.out" });
    gsap.from(".lede, .picks, .clock", { y: 14, opacity: 0, duration: .6, ease: "power3.out", stagger: .07, delay: .15 });
    flameLife();
  }

  // La flamme vit : elle se balance lentement, vacille et s'étire, comme une vraie flamme dans l'air calme (F-159)
  function flameLife() {
    if (reduce || !window.gsap) return;
    const f = ".flame-img";
    gsap.set(f, { transformOrigin: "50% 96%" });
    gsap.set(".halo", { xPercent: -50, yPercent: -50 });   // centrage relatif : reste collé à la mèche quand la flamme change de taille
    const sway = () => gsap.to(f, { rotation: gsap.utils.random(-3.5, 3.5), skewX: gsap.utils.random(-4, 4),
      duration: gsap.utils.random(.6, 1.4), ease: "sine.inOut", onComplete: sway });
    const flick = () => gsap.to(f, { scaleY: gsap.utils.random(.93, 1.08), scaleX: gsap.utils.random(.92, 1.05), opacity: gsap.utils.random(.88, 1),
      duration: gsap.utils.random(.08, .22), ease: "sine.inOut", onComplete: flick });
    const halo = () => gsap.to(".halo", { opacity: gsap.utils.random(.75, 1), scale: gsap.utils.random(.96, 1.04),
      duration: gsap.utils.random(.15, .4), ease: "sine.inOut", onComplete: halo });
    sway(); flick(); halo();
  }

  // La cagnotte de la prochaine ronde, lue directement sur le contrat (une requête eth_call, sans le module lourd).
  // Rien ne s'affiche tant que le contrat n'est pas déployé ou que la ronde n'a pas de mise.
  const CFG = window.NC_CONFIG || {};
  const potLine = document.querySelector("[data-hero-pot]");
  async function heroPot() {
    if (!CFG.contract || !potLine) return;
    try {
      const round = Math.ceil(Date.now() / BRAND.ms) * 300;
      const data = "0x8c65c81f" + round.toString(16).padStart(64, "0");
      const r = await fetch(CFG.rpc, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: CFG.contract, data }, "latest"] }) }).then((x) => x.json());
      if (!r.result || r.result.length < 130) return;
      const green = Number(BigInt("0x" + r.result.slice(2, 66))) / 1e18, red = Number(BigInt("0x" + r.result.slice(66, 130))) / 1e18;
      const f = (x) => x.toLocaleString("en-US", { maximumFractionDigits: x < 10 ? 2 : 0 });
      potLine.hidden = green + red === 0;
      potLine.innerHTML = `Next pot: <b class="up">${f(green)} HYPE</b> green · <b class="down">${f(red)} HYPE</b> red`;
    } catch (e) {}
  }
  heroPot(); setInterval(heroPot, 5000);

  intro();
  poll();
  connect();
  setInterval(tick, 200);
  setInterval(() => { if (Date.now() - lastPoll > 15000) poll(); }, 5000);   // filet de sécurité si le WS se tait
})();

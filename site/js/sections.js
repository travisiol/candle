/* Next Candle — les sections sous le hero (plan : TRANSITIONS.md).
   Défilement doux (Lenis) + ScrollTrigger. Desktop : scènes épinglées ; mobile et « mouvement réduit » : tout à plat. */
(() => {
  const API = "https://api.hyperliquid.xyz/info";
  const MS = 5 * 60 * 1000, SHELF = 12;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const hasGsap = !!(window.gsap && window.ScrollTrigger);
  if (hasGsap) gsap.registerPlugin(ScrollTrigger);

  const fmtPct = (x) => (x >= 0 ? "+" : "−") + Math.abs(x * 100).toFixed(2) + "%";
  const hhmm = (ms) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  /* ---------- Défilement doux ---------- */
  let lenis = null;
  if (!reduce && window.Lenis && hasGsap) {
    lenis = window.lenis = new Lenis({ duration: 1.1, smoothWheel: true });
    lenis.on("scroll", ScrollTrigger.update);
    gsap.ticker.add((t) => lenis.raf(t * 1000));
    gsap.ticker.lagSmoothing(0);
    // les liens internes passent par Lenis (seulement les liens « # », F-044)
    document.querySelectorAll('a[href^="#"]:not([data-bet])').forEach((a) => a.addEventListener("click", (e) => {
      const id = a.getAttribute("href"); if (id.length < 2) return;
      const target = document.querySelector(id); if (!target) return;
      e.preventDefault(); lenis.scrollTo(target, { offset: 0 });
    }));
  }

  /* ---------- Les dernières vraies clôtures HYPE : la série sous le chrono du hero ---------- */
  // (le registre en rangée de bougies a été retiré : « surement une mauvaise idée de page », retour du 1er déc.)
  const streak = document.querySelector("[data-streak]");
  let closes = [];
  function paintStreak() {
    if (!streak) return;
    streak.innerHTML = closes.slice(-8).map((k) => {
      const d = (k.c - k.o) / k.o, up = d >= 0;
      return `<li class="${up ? "is-g" : "is-r"}" title="${hhmm(k.t)} → ${hhmm(k.t + MS)} · ${fmtPct(d)}"><span class="half" aria-hidden="true"></span><span class="sr">${hhmm(k.t)} ${up ? "green" : "red"} ${fmtPct(d)}</span></li>`;
    }).join("");
  }
  async function loadCloses() {
    try {
      const end = Date.now();
      const r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "candleSnapshot", req: { coin: "HYPE", interval: "5m", startTime: end - (SHELF + 2) * MS, endTime: end } }) });
      closes = (await r.json()).filter((k) => +k.T < Date.now()).slice(-SHELF).map((k) => ({ t: +k.t, o: +k.o, c: +k.c }));
      paintStreak();
    } catch (e) { setTimeout(loadCloses, 5000); }
  }
  loadCloses();
  document.addEventListener("nc:close", (e) => {
    const k = e.detail; if (!k || closes.some((x) => x.t === k.t)) return;
    closes.push({ t: k.t, o: k.o, c: k.c }); closes = closes.slice(-SHELF); paintStreak();
  });

  // titres de section : découpés en mots (chaque mot dans son masque, jamais coupé, F-116)
  document.querySelectorAll(".h2").forEach((h) => {
    h.innerHTML = h.innerHTML.split(/(<br>)/).map((part) => part === "<br>" ? part :
      part.split(" ").filter(Boolean).map((w) => `<span class="wm"><span class="wi">${w}</span></span>`).join(" ")).join("");
  });

  // la bougie du milieu de la section finale s'allume à l'arrivée (puis vacille comme celle du hero)
  const fin = document.querySelector(".final");
  if (fin) new IntersectionObserver((es, io) => es.forEach((e) => { if (e.isIntersecting) { fin.classList.add("is-lit"); io.disconnect(); } }), { threshold: .45 }).observe(fin);

  if (!hasGsap || reduce) return;

  /* ---------- Desktop : scènes épinglées ---------- */
  const mm = gsap.matchMedia();
  mm.add("(min-width: 821px)", () => {
    // 1 → 2 : la caméra descend. Le texte du hero monte et s'efface, la scène glisse plus lentement.
    // (la scène ne bouge pas : la déplacer la ferait couper net par le bas du hero ; elle s'éteint dans le noir)
    gsap.timeline({ scrollTrigger: { trigger: ".hero", start: "top top", end: "bottom top", scrub: true } })
      .to(".hero-fg", { y: -90, opacity: 0, ease: "none", duration: .45 }, 0)
      .to(".stage-wrap", { opacity: .15, ease: "none", duration: 1 }, 0)
      .to(".hero .glow", { autoAlpha: 0, ease: "none", duration: .8 }, 0);
    // la bougie du hero devient celle de « comment ça marche » : même image, une seule scène continue

    // 3. Comment ça marche : 3 temps pilotés par la molette. Au 2e, la bougie fond en continu (fondu proportionnel au scroll,
    //    la flamme réelle suit la mèche) ; au 3e, elle ferme verte et la lumière verte inonde la page.
    const imgs = [...document.querySelectorAll(".how-img")], steps = [...document.querySelectorAll(".step")];
    const win = imgs.pop(), wick = document.querySelector(".how-wick");
    const ST = [[58.07, 20.0, 9.4], [58.24, 28.9, 9.0], [58.14, 37.1, 8.5], [58.04, 43.9, 6.3], [58.0, 48.9, 6.6], [57.75, 56.5, 5.2]];
    const clamp = (v) => Math.max(0, Math.min(1, v));
    let current = -1;
    ScrollTrigger.create({ trigger: ".how", start: "top top", end: "+=240%", pin: ".how-pin", scrub: true,
      onUpdate: (st) => {
        const p = st.progress;
        const step = p < .2 ? 0 : p < .76 ? 1 : 2;
        if (step !== current) { steps.forEach((s, i) => s.classList.toggle("is-on", i === step)); current = step; }
        const f = step === 0 ? 0 : step === 1 ? clamp((p - .2) / .56) * 5 : 5;   // 0 → 5 : étape de fonte, en continu
        // La cire fond par le haut : la bougie suivante (plus courte) apparaît au-dessus d'une ligne qui descend
        // du sommet de la bougie actuelle jusqu'au sommet de la suivante ; la flamme animée suit cette ligne.
        // Jamais deux bougies en fondu l'une sur l'autre (F-161).
        const k = Math.min(4, Math.floor(f)), fr = f >= 5 ? 1 : f - k;
        const yA = ST[k][1], yB = ST[k + 1][1], line = yA + (yB - yA) * fr;
        imgs.forEach((im, i) => {
          if (i <= k) { im.style.opacity = 1; im.style.webkitMaskImage = im.style.maskImage = ""; }
          else if (i === k + 1) {
            const m = `linear-gradient(180deg,#000 ${(line - .6).toFixed(2)}%,transparent ${(line + .6).toFixed(2)}%)`;
            im.style.opacity = 1; im.style.webkitMaskImage = im.style.maskImage = fr >= 1 ? "" : m;
          } else { im.style.opacity = 0; }
        });
        const hA = ST[k][2], hB = ST[k + 1][2];
        wick.style.setProperty("--wx", (ST[k][0] + (ST[k + 1][0] - ST[k][0]) * fr).toFixed(2) + "%");
        wick.style.setProperty("--wy", line.toFixed(2) + "%");
        wick.style.setProperty("--fh", (hA + (hB - hA) * fr).toFixed(2) + "%");
        const w = step === 2 ? clamp((p - .76) / .1) : 0;
        win.style.opacity = w.toFixed(3);
        // le voile vert monte au 3e temps puis s'éteint avant la fin de l'épinglage : aucun bord net à la sortie (F-161)
        gsap.set(".how-flood", { opacity: step === 2 ? clamp((p - .8) / .08) * (1 - clamp((p - .92) / .07)) : 0 });
        wick.classList.toggle("is-win", w > .5);
      } });

    return () => {};
  });

  /* ---------- Apparitions (desktop et mobile) ---------- */
  // 4. La cagnotte : les chiffres montent, la barre se remplit
  ScrollTrigger.create({ trigger: ".pot", start: "top 70%", once: true, onEnter: () => {
    // les chiffres montent dans leur masque (pas de compteur : il faisait trembler les chiffres)
    gsap.from(".pot-in", { yPercent: 105, duration: .8, ease: "power4.out", stagger: .12 });
    gsap.from(".pot-cap", { opacity: 0, duration: .5, delay: .4, stagger: .12 });
    gsap.from(".pot-result", { y: 16, opacity: 0, duration: .7, delay: .6, ease: "power3.out" });
  } });
  // 5. Les règles : une ligne après l'autre
  gsap.from(".rule", { clipPath: "inset(0 100% 0 0)", duration: .9, ease: "power3.inOut", stagger: .12,
    scrollTrigger: { trigger: ".rule-list", start: "top 80%", once: true } });
  document.querySelectorAll(".h2").forEach((h) => {
    gsap.from(h.querySelectorAll(".wi"), { yPercent: 105, duration: .8, ease: "power4.out", stagger: .06,
      scrollTrigger: { trigger: h, start: "top 85%", once: true } });
  });
  // surtitres : chaque texte qui entre a son apparition (retour Backed du 1er déc.)
  document.querySelectorAll(".kicker:not(.slip-kicker)").forEach((k) =>
    gsap.from(k, { x: -16, opacity: 0, duration: .6, ease: "power3.out", scrollTrigger: { trigger: k, start: "top 88%", once: true } }));
  // 6. Final : le chrono arrive
  gsap.from(".final-clock", { scale: .92, opacity: 0, duration: .8, ease: "power3.out", scrollTrigger: { trigger: ".final", start: "top 70%", once: true } });
})();

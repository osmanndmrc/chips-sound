(() => {
  const S = window.STRINGS, L = window.LANGS;
  const KEY = "chips-sound-site:lang";
  const pick = () => {
    const saved = localStorage.getItem(KEY);
    if (saved && S[saved]) return saved;
    for (const l of navigator.languages || [navigator.language]) {
      const c = String(l).slice(0, 2).toLowerCase();
      if (S[c]) return c;
    }
    return "en";
  };
  const langBox = document.querySelector(".lang");
  function apply(lang) {
    const t = (k) => S[lang][k] ?? S.en[k] ?? "";
    document.documentElement.lang = lang;
    document.querySelectorAll("[data-i18n]").forEach((el) => { el.textContent = t(el.dataset.i18n); });
    document.querySelectorAll("[data-i18n-attr]").forEach((el) => {
      const [attr, key] = el.dataset.i18nAttr.split(":");
      el.setAttribute(attr, t(key));
    });
    document.querySelectorAll("img[data-shot]").forEach((img) => {
      img.src = `shots/${img.dataset.shot}-${lang === "tr" ? "tr" : "en"}.png`;
    });
    langBox.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.lang === lang)));
  }
  langBox.innerHTML = Object.keys(L).map((c) => `<button data-lang="${c}" title="${L[c]}" aria-pressed="false">${c}</button>`).join("");
  langBox.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-lang]");
    if (!b) return;
    localStorage.setItem(KEY, b.dataset.lang);
    apply(b.dataset.lang);
  });
  apply(pick());

  /* signal path: hover a device to light its channels */
  const grid = document.querySelector(".pgrid");
  const light = (dev) => {
    grid.classList.toggle("focus", !!dev);
    grid.querySelectorAll("[data-dev]").forEach((el) => el.classList.toggle("on", el.dataset.dev === dev));
  };
  grid.querySelectorAll(".dev").forEach((d) => {
    d.addEventListener("mouseenter", () => light(d.dataset.dev));
    d.addEventListener("focus", () => light(d.dataset.dev));
    d.addEventListener("click", () => light(grid.classList.contains("focus") && d.classList.contains("on") ? null : d.dataset.dev));
    d.addEventListener("blur", () => light(null));
  });
  grid.addEventListener("mouseleave", () => light(null));

  /* synthetic speech-like levels: host and guest take turns, the room hears both */
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const noise = (seed) => { let s = seed; return () => ((s = (s * 16807) % 2147483647) / 2147483647); };
  function talk(t, who) {
    // 7 s turns: host talks, then guest
    const turn = Math.floor(t / 7) % 2;
    const r = noise(Math.floor(t * 12) + who * 999)();
    const syll = 0.55 + 0.45 * Math.abs(Math.sin(t * 9.3 + who)) * (0.6 + 0.4 * r);
    const pause = Math.sin(t * 1.7 + who * 2) > -0.75 ? 1 : 0.08;
    return { host: turn === 0 ? syll * pause : 0, guest: turn === 1 ? syll * pause : 0, r };
  }
  function level(voice, t, clean) {
    const v = talk(t, 0), w = talk(t, 1);
    const floor = clean ? 0.012 : 0.08 + 0.05 * v.r;
    switch (voice) {
      case 0: return Math.max(v.host, clean ? 0 : v.guest * 0.3, floor);
      case 1: return Math.max(w.guest, clean ? 0 : w.host * 0.3, floor);
      case 2: return Math.max(v.host * 0.45, w.guest * 0.42, 0.09 + 0.04 * v.r);
      default: return Math.max(v.host * 0.2, w.guest * 0.2, 0.05 + 0.03 * v.r) * 0.9;
    }
  }
  function draw(canvas, voice, t0, color, opts = {}) {
    const dpr = window.devicePixelRatio || 1;
    const r = canvas.getBoundingClientRect();
    const W = Math.max(1, Math.round(r.width * dpr)), H = Math.max(1, Math.round(r.height * dpr));
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, W, H);
    const step = 3 * dpr, bars = Math.floor(W / step), span = opts.span ?? 10;
    ctx.fillStyle = color;
    for (let b = 0; b < bars; b++) {
      const t = t0 - span + (b / bars) * span;
      const a = level(voice, t, opts.clean);
      const h = Math.max(dpr, a * H * 0.94);
      ctx.globalAlpha = opts.fade ? 0.35 + 0.65 * (b / bars) : 0.9;
      ctx.fillRect(b * step, (H - h) / 2, 2 * dpr, h);
    }
    ctx.globalAlpha = 1;
  }
  const lanes = [...document.querySelectorAll(".lane canvas")].map((c) => ({
    c, v: Number(c.dataset.voice), color: getComputedStyle(c.closest(".lane")).getPropertyValue("--k").trim(),
  }));
  const ab = [document.getElementById("ab-a"), document.getElementById("ab-b")];
  let clean = true;
  document.querySelectorAll("[data-ab]").forEach((b) => b.addEventListener("click", () => {
    clean = b.dataset.ab === "clean";
    document.querySelectorAll("[data-ab]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    drawAb();
  }));
  function drawAb() {
    draw(ab[0], 0, 23.5, "#e3cf4f", { clean, span: 14 });
    draw(ab[1], 1, 23.5, "#3fb6c9", { clean, span: 14 });
  }
  const start = performance.now();
  function frame(now) {
    const t = 20 + (now - start) / 1000;
    for (const l of lanes) draw(l.c, l.v, t, l.color, { fade: true });
    if (!still) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  drawAb();
  window.addEventListener("resize", () => { drawAb(); if (still) frame(performance.now()); });
})();

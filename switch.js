// =====================================================================================
// Ned's Sheds & Sleds · moving between Planning, Routing and Service.
// Order: panel flips, tools and legend flip, clock drops in (or lifts out), map fades, header wipes.
// A small pop-up plays over it. The whole thing stays under 5 seconds even if the map is slow.
// =====================================================================================
(function () {
  const $ = (id) => document.getElementById(id), wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const PARTS = { planning: { panel: "panel", tools: ["tools", "key"], map: ["map", "boot"], rest: ["panelToggle", "alerts", "guide"] }, routing: { panel: "rpanel", tools: ["rtools", "rkey"], map: ["rmap", "rboot"], rest: ["rpanelToggle", "ralerts", "rguide"], clock: "clock" }, service: { panel: "spanel", tools: ["stools", "skey"], map: ["smap", "sboot"], rest: ["spanelToggle", "salerts", "sguide"] } };
  const VIEWS = ["planning", "routing", "service"], THEME = { planning: "dark", routing: "sand", service: "snow" }, GLOW = { planning: "", routing: "lit", service: "frost" };
  const dress = (name) => { for (const h of [$("top"), $("showTop")]) for (const v of VIEWS) h.classList.toggle(THEME[v], v === name); };
  const glow = (name) => { for (const v of ["routing", "service"]) document.body.classList.toggle(GLOW[v], v === name); };
  const LATEST_FADE = 3250;                                        // the map fades by now, ready or not

  const MOST = 4750;                                               // everything is over by about now

  // ---- pictures ----
  const spark = (x, y, dx, dy, d, c) => `<path class="ho-spark" style="--x:${dx}px;--y:${dy}px;--d:${d}" d="M${x} ${y - 7}l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="${c}"/>`;
  const beam = (x, c) => `<defs><linearGradient id="hog" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c}" stop-opacity=".05"/><stop offset="1" stop-color="${c}" stop-opacity=".8"/></linearGradient></defs><path class="ho-beam" d="M${x - 60} 0h120l34 172h-188z" fill="url(#hog)"/>`;
  const HAT = `<svg viewBox="0 0 430 206" aria-hidden="true">${beam(215, "#4fb3e8")}
    <ellipse cx="215" cy="176" rx="122" ry="15" fill="#2c414d"/><ellipse cx="215" cy="173" rx="100" ry="10" fill="#3a5665"/><ellipse class="ho-ring" cx="215" cy="174" rx="120" ry="14" fill="none" stroke="#8fd4ff" stroke-width="3"/>
    <g class="ho-hat">
      <path d="M205 44c52-4 98 24 104 82l2 32c-30 8-72 11-108 9z" fill="#7a4e2d"/>
      <g stroke="#46290f" stroke-width="1.6" opacity=".75" fill="none"><path d="M232 45c14 34 20 78 20 121M258 54c14 30 21 72 22 108M284 76c9 24 14 56 15 84"/><path d="M226 66c28 0 50 4 66 14M228 88c32 0 58 5 74 12M230 110c32 1 60 4 78 10M231 132c32 1 60 3 79 7M231 152c30 1 58 1 79 0"/></g>
      <path d="M128 164c-8-66 22-116 80-120 20 20 31 66 28 122-36 4-76 4-108-2z" fill="#f6efe2"/>
      <path d="M208 44c20 20 31 66 28 122" fill="none" stroke="#d8ccb6" stroke-width="2"/><path d="M168 57c-10 28-13 66-10 108" fill="none" stroke="#e4dac7" stroke-width="2"/>
      <circle cx="209" cy="44" r="6.5" fill="#7a4e2d"/>
      <g class="ho-bill"><path d="M132 150c34 8 72 10 104 6 2 8 0 14-6 17-44 10-92 12-140 2-9-2-13-8-8-13 11-8 30-13 50-12z" fill="#5f3a1e"/><path d="M82 166c42 9 94 10 150 1" fill="none" stroke="#c99a6b" stroke-width="2" stroke-dasharray="5 4"/></g>
      <text x="183" y="122" text-anchor="middle" textLength="92" lengthAdjust="spacingAndGlyphs" font-family="Arial Black,Arial,sans-serif" font-weight="900" font-size="24" fill="#1d1a16" transform="rotate(-2 183 122)">PLANNER</text>
      <path d="M140 131c28 3 58 3 88-1" stroke="#7a4e2d" stroke-width="4" fill="none" stroke-linecap="round"/>
    </g>
    ${[[110, 160, -46, -34, 0], [140, 168, -30, -62, .06], [300, 160, 46, -36, .03], [282, 168, 26, -66, .09], [96, 172, -62, -8, .1], [330, 172, 60, -10, .05]].map((a) => spark(...a, "#8fd4ff")).join("")}</svg>`;
  const ROAD = "M66 150C118 150 112 84 176 84s54 62 116 62 34-68 78-74";
  const AGENT = `<svg viewBox="0 0 430 206" aria-hidden="true">${beam(66, "#4fd0cb")}
    <ellipse cx="66" cy="166" rx="48" ry="10" fill="#b9c9c6"/><ellipse cx="66" cy="164" rx="38" ry="7" fill="#e9f3ef"/>
    <path d="${ROAD}" fill="none" stroke="#bccbc7" stroke-width="13" stroke-linecap="round"/><path class="ho-road" pathLength="1" d="${ROAD}" fill="none" stroke="#7a3e9d" stroke-width="7" stroke-linecap="round"/>
    ${[[176, 84, .5], [292, 146, .65], [370, 72, .8]].map(([x, y, d]) => `<g class="ho-pin" style="--d:${d}"><path d="M${x} ${y - 8}c-11-14-17-21-17-30a17 17 0 0 1 34 0c0 9-6 16-17 30z" fill="#c2351d"/><circle cx="${x}" cy="${y - 38}" r="6.5" fill="#faf4e8"/></g>`).join("")}
    <g class="ho-drive" style="offset-path:path('${ROAD}');offset-rotate:0deg;transform-box:view-box;transform-origin:0 0"><g class="ho-truck"><g transform="translate(0 -13) scale(2.5)"><g fill="#1f5f8b"><rect x="-11" y="-7" width="13.5" height="11" rx="1.6"/><path d="M4-3.600h4.100l3.4 3.900V4H4z"/></g><g fill="#2a2620" stroke="#1f5f8b" stroke-width="1.4"><circle cx="-6" cy="5" r="2.6"/><circle cx="6.6" cy="5" r="2.6"/></g></g></g></g>
    ${[[40, 140, -26, -48, 0], [92, 140, 26, -50, .08], [60, 112, -8, -58, .14], [380, 50, 26, -30, 2.2], [352, 48, -26, -34, 2.28], [368, 34, 4, -28, 2.34]].map((a) => spark(...a, "#00838f")).join("")}</svg>`;

  // A stopwatch drops into a shed doorway and a wrench gives it a turn
  const PROMISE = `<svg viewBox="0 0 430 206" aria-hidden="true">${beam(215, "#7fc49b")}
    <ellipse cx="215" cy="182" rx="128" ry="13" fill="#b7c7cf"/><ellipse cx="215" cy="179" rx="108" ry="9" fill="#f1f6f8"/><ellipse class="ho-ring" cx="215" cy="180" rx="120" ry="12" fill="none" stroke="#2f8a5a" stroke-width="3"/>
    <g class="ho-hat"><path d="M215 34 306 84l-8 15-12-6v84H144V93l-12 6-8-15z" fill="#2f8a5a"/><path d="M215 34 306 84l-8 15-83-45-83 45-8-15z" fill="#1d5c3d"/><path d="M160 102h110v75H160z" fill="#eaf5ee"/></g>
    <g class="ho-watch"><rect x="209" y="84" width="12" height="11" rx="3" fill="#23679b"/><rect x="203" y="79" width="24" height="8" rx="4" fill="#23679b"/><circle cx="215" cy="131" r="37" fill="#23679b"/><circle cx="215" cy="131" r="29" fill="#fbfdfe"/>
      ${[0, 90, 180, 270].map((a) => `<path d="M215 106v6" stroke="#23679b" stroke-width="3.500" stroke-linecap="round" transform="rotate(${a} 215 131)"/>`).join("").replace(/\.500/g, ".5")}<path class="ho-hand" d="M215 131V112" stroke="#c2351d" stroke-width="4.5" stroke-linecap="round"/><circle cx="215" cy="131" r="4" fill="#1c2730"/></g>
    <g class="ho-wrench"><path d="M331 78a19 19 0 0 0-25 23l-37 37a9 9 0 0 0 13 13l37-37a19 19 0 0 0 23-25l-12 12-11-2-2-11z" fill="#5a6d7a"/></g>
    ${[[110, 172, -46, -34, 0], [140, 178, -30, -62, .06], [300, 172, 46, -36, .03], [282, 178, 26, -66, .09], [96, 182, -62, -8, .1], [330, 182, 60, -10, .05]].map((a) => spark(...a, "#2f8a5a")).join("")}</svg>`;
  const SAY = { planning: [HAT, "Time to put on our planning hat"], routing: [AGENT, "You're giving Routing, initiating routing agent"], service: [PROMISE, "We'll service your sled in your shed"] };

  function popup(name) {
    $("handoff")?.remove();
    const d = document.createElement("div"); d.id = "handoff"; d.className = THEME[name]; d.setAttribute("role", "status");
    d.innerHTML = `<div class="scene">${SAY[name][0]}</div><p>${SAY[name][1]}</p>`;
    document.body.append(d);
    const at = "translate(-50%,-50%)";
    d.animate([{ opacity: 0, transform: `${at} translateY(26px) scale(.9)` }, { opacity: 1, transform: at }], { duration: calm() ? 1 : 380, easing: "cubic-bezier(.34,1.45,.5,1)", fill: "both" });
    return () => d.animate([{ opacity: 1, transform: at }, { opacity: 0, transform: `${at} translateY(-14px) scale(.95)` }], { duration: calm() ? 1 : 260, easing: "ease-in", fill: "both" }).finished.then(() => d.remove());
  }

  // Puts everything in its final state with no motion
  function settle(name) {
    for (const v of VIEWS) { $(v).hidden = v !== name; $(v).classList.remove("entering"); }
    dress(name); glow(name);
    document.body.classList.remove("switching");
  }

  // ready: { panel, map } promises from the view that is opening. before(): changes the header's tabs.
  async function run(was, name, ready, before) {
    const body = document.body, t0 = performance.now(), left = (ms) => Math.max(0, ms - (performance.now() - t0));
    const from = PARTS[was], to = PARTS[name], into = $(name), out = $(was), onward = VIEWS.indexOf(name) > VIEWS.indexOf(was);
    const made = [], go = (id, frames, o) => { const el = typeof id === "string" ? $(id) : id; if (!el) return Promise.resolve(); const a = el.animate(frames, { fill: "both", ...o }); made.push(a); return a.finished.catch(() => {}); };
    body.classList.add("switching");
    const old = $("top").cloneNode(true); old.id = "topOld"; old.classList.add("oldtop"); old.inert = true;
    // the copy keeps the old header on screen until its turn; styles are by id, so wrap it in one that matches
    const cover = document.createElement("div"); cover.id = "topOld"; old.id = "top"; cover.append(old); body.append(cover);
    before();
    dress(name);
    into.classList.add("entering"); into.hidden = false;
    const close = popup(name), quick = calm();
    try {
      if (!quick) {
        // Every step is placed on one clock up front, so a busy computer drops frames instead of running long
        await Promise.all([wait(260), Promise.race([ready.panel, wait(900)])]);
        const turn = (a, b, t) => {                                // one side turns away, the other turns in
          const p = "perspective(1500px)";
          go(a, [{ transform: `${p} rotateY(0)`, opacity: 1 }, { transform: `${p} rotateY(82deg) scale(.96)`, opacity: 1, offset: 0.96 }, { transform: `${p} rotateY(90deg)`, opacity: 0 }], { duration: 300, delay: t, easing: "cubic-bezier(.5,0,.9,.6)" });
          return go(b, [{ transform: `${p} rotateY(-90deg)`, opacity: 0 }, { transform: `${p} rotateY(-82deg) scale(.96)`, opacity: 1, offset: 0.04 }, { transform: `${p} rotateY(0)`, opacity: 1 }], { duration: 400, delay: t + 300, easing: "cubic-bezier(.2,.9,.3,1.18)" });
        };
        from.rest.forEach((id) => go(id, [{ opacity: 1 }, { opacity: 0 }], { duration: 200 }));
        turn(from.panel, to.panel, 0);
        from.tools.forEach((id, i) => turn(id, to.tools[i], 650 + i * 90));
        const far = -((out.querySelector("section").clientHeight || 700) + 10);
        if (to.clock) await go(to.clock, [                         // falls the height of the map, squashes, hops once
          { opacity: 1, transform: `translateY(${far}px)`, transformOrigin: "50% 100%", easing: "cubic-bezier(.55,0,.95,.55)" },
          { opacity: 1, transform: "translateY(0)", offset: 0.55, easing: "ease-out" },
          { opacity: 1, transform: "translateY(6px) scale(1.02,.78)", offset: 0.65, easing: "ease-out" },
          { opacity: 1, transform: "translateY(-13px) scale(.995,1.04)", offset: 0.8, easing: "ease-in" },
          { opacity: 1, transform: "translateY(2px) scale(1.006,.94)", offset: 0.92 },
          { opacity: 1, transform: "none", transformOrigin: "50% 100%" }], { duration: 800, delay: 1400 });
        else if (from.clock) await go(from.clock, [{ transform: "none", opacity: 1 }, { transform: "translateY(6px) scale(1.01,.86)", offset: 0.3, opacity: 1, easing: "cubic-bezier(.6,0,.9,.5)" }, { transform: `translateY(${far}px)`, opacity: 1 }], { duration: 520, delay: 1400 });
        else await wait(1500);
      }
      await Promise.race([ready.map, wait(left(quick ? 1500 : LATEST_FADE))]);
      glow(name);
      // running late (a busy computer)? the last two steps shorten so the move still ends in time
      const fadeFor = Math.min(750, Math.max(150, left(MOST) - 850));
      const fade = Promise.all([...to.map, ...to.rest].map((id) => go(id, [{ opacity: 0 }, { opacity: 1 }], { duration: quick ? 200 : fadeFor, easing: "ease-in-out" })));
      void fade; await wait(quick ? 200 : fadeFor - 50);
      // header: wipes left to right going forward through the tabs, right to left going back
      const side = onward ? "right" : "left", mask = `linear-gradient(to ${side},transparent 0 42%,#000 58%)`;
      Object.assign(cover.style, { webkitMaskImage: mask, maskImage: mask, webkitMaskSize: "300% 100%", maskSize: "300% 100%" });
      const a = onward ? ["100% 0", "0% 0"] : ["0% 0", "100% 0"];
      const wipeFor = Math.min(800, Math.max(150, left(MOST)));
      const wipe = go(cover, [{ maskPosition: a[0], webkitMaskPosition: a[0] }, { maskPosition: a[1], webkitMaskPosition: a[1] }], { duration: quick ? 1 : wipeFor, easing: "ease-in-out" });
      await Promise.all([wipe, wait(quick ? 900 : Math.max(0, wipeFor - 300)).then(close)]);
    } finally {
      settle(name); cover.remove(); $("handoff")?.remove(); made.forEach((x) => x.cancel());
    }
    window.BBSwitch.last = Math.round(performance.now() - t0);
  }
  // Nothing typed during the move should land in either view
  addEventListener("keydown", (e) => { if (document.body.classList.contains("switching")) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
  window.BBSwitch = { run, settle, last: 0 };
})();

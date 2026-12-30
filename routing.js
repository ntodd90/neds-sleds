// =====================================================================================
// Ned's Sheds & Sleds · Routing view
// Draws one DC's week from routing-engine.js on its own map: moving trucks, a clock,
// no-go areas and live re-routing with the ArcGIS Online routing service.
// Loads the first time the Routing tab is opened. Refresh puts everything back.
// =====================================================================================
(function () {
  const CONFIG = {
    portalUrl: "https://esri-cgs.maps.arcgis.com",
    appId: "dB7jc2tJORyj075F",              // OAuth 2.0 client ID, shared with the other demo apps
    basemap: "streets-navigation-vector",
    warmth: "sepia(22%) saturate(92%) brightness(97%)",   // takes the hard white out of the basemap
    startDC: "DC-12", startDay: "TUE", startTime: 570,    // 9:30 AM
    creditsPerRoute: 0.5
  };
  const { Week, DAYS, DAY_NAMES, path, enters, simplify, mx, my, lonOf, latOf } = window.BBRouting;
  const $ = (id) => document.getElementById(id), body = document.body, SVG = window.BB_SYMBOLS;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (v, d = 0) => Number(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many || one + "s"}`;
  const sign = (n, d = 0) => `${n < 0 ? "−" : "+"}${num(Math.abs(n), d)}`;
  const ci = (name, scale = "s") => `<calcite-icon icon="${name}" scale="${scale}"></calcite-icon>`;
  const uri = (svg) => "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  const clock = (m) => { m = Math.floor(m); const h = Math.floor(m / 60) % 24; return `${h % 12 || 12}:${String(m % 60).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
  const when = (r, m) => { const d = DAYS[(DAYS.indexOf(r.day) + Math.floor(m / 1440)) % 7]; return m < 1440 ? clock(m) : `${d[0] + d.slice(1).toLowerCase()} ${clock(m)}`; };   // names the day when it is a later one
  const look = (r, t = S.t) => W.at(r, t + W.off(r, S.day));     // a truck as of the clock on screen
  const hrs = (m) => `${num(m / 60, 1)} h`;
  const TYPE = { STORE: "T", HUB: "H", SH: "S" };
  const COLOR = { ok: "#1f5f8b", late: "#d98200", over: "#c2351d", blocked: "#c2351d", idle: "#6f6656" };
  const COOKIE = (() => { const p = []; for (let i = 0; i < 180; i++) { const a = i / 90 * Math.PI, d = 45 + 4 * Math.cos(9 * a); p.push(`${(50 + d * Math.cos(a)).toFixed(1)} ${(50 + d * Math.sin(a)).toFixed(1)}`); } return `M${p.join("L")}Z`; })();
  const badge = (inner, kind) => `<span class="badge ${kind}"><svg viewBox="0 0 100 100" aria-hidden="true"><path d="${COOKIE}"/></svg><b>${inner}</b></span>`;
  const TRUCK = (c) => `<g fill="${c}"><rect x="-11" y="-7" width="13.5" height="11" rx="1.6"/><path d="M4-3.6h4.1l3.4 3.9V4H4z"/></g><g fill="#2a2620" stroke="${c}" stroke-width="1.4"><circle cx="-6" cy="5" r="2.6"/><circle cx="6.6" cy="5" r="2.6"/></g>`;

  const S = { on: false, day: CONFIG.startDay, t: CONFIG.startTime, playing: true, speed: 60, sel: null, stop: null, mode: "select", draft: null, busy: null, list: "trucks", hand: null, result: null, wasPlaying: true };
  const Link = window.BBLink, weeks = new Map(), dataNow = new Map(), shots = new Map();      // weeks and data by DC, and weeks already worked out this session by plan
  let W = null, view = null, L = null, Graphic, Extent, esriId = null, cred = null, routeUrl = null, starting = null;

  // ---- switching views ----
  // Both maps keep the same center and scale, so changing views never moves the map.
  let switching = false;
  const placeOfMap = (v) => v && v.ready ? { center: v.center.clone(), scale: v.scale, extent: v.extent.clone() } : null;
  const untilReady = async (v) => { for (let i = 0; i < 200 && (!v.ready || v.updating); i++) await new Promise((r) => setTimeout(r, 25)); };
  const VIEWS = ["planning", "routing", "service"], TABS = { planning: "tabPlanning", routing: "tabRouting", service: "tabService" };
  let cur = "planning";
  function tabs(name) {
    for (const v of VIEWS) { const on = v === name; $(TABS[v]).classList.toggle("on", on); on ? $(TABS[v]).setAttribute("aria-current", "page") : $(TABS[v]).removeAttribute("aria-current"); }
  }
  const viewOf = (name) => (name === "planning" ? window.BB?.view : name === "routing" ? view : window.BBService?.view);
  async function show(name, instant) {
    if (typeof name === "boolean") name = name ? "routing" : "planning";
    if (cur === name || switching) return;
    switching = true;
    const from = cur, at = placeOfMap(viewOf(from));
    cur = name; S.on = name === "routing";
    for (const v of ["routing", "service"]) body.classList.toggle(v, v === name);      // tells app.js which view has the keyboard
    const failed = (e) => { console.error(e); if ($("rboot")) $("rbootMsg").textContent = "The Routing view couldn't start: " + e.message; };
    let ready;
    if (name === "routing") {
      const data = prepare().then(() => settleOn(at)).catch(failed);
      ready = { panel: data, map: data.then(() => (starting = starting || start(at))).then(async () => { if (at) await view.goTo({ center: at.center, scale: at.scale }, { animate: false }); redraw(); render(); await untilReady(view); }).catch(failed) };
      last = 0; requestAnimationFrame(frame);
    } else if (name === "service") {
      const data = window.BBService.prepare();
      ready = { panel: data, map: data.then(() => window.BBService.open(at)).then(() => untilReady(window.BBService.view)).catch(console.error) };
    } else ready = { panel: Promise.resolve(), map: (async () => {
      for (let i = 0; i < 1200 && (!window.BB?.view || $("boot")); i++) await new Promise((r) => setTimeout(r, 50));   // Planning may still be loading
      if (at && cur === "planning") { await window.BB.view.goTo({ center: at.center, scale: at.scale }, { animate: false }); await untilReady(window.BB.view); }
    })().catch(console.error) };
    try { if (instant) { tabs(name); window.BBSwitch.settle(name); } else await window.BBSwitch.run(from, name, ready, () => tabs(name)); }
    finally { switching = false; }
  }
  // Zoomed in somewhere the current DC doesn't deliver? Open the DC that does.
  async function settleOn(at) {
    if (!at || at.scale > 6000000) return;
    const e = at.extent, seen = (l) => { const x = mx(l.lon), y = my(l.lat); return x > e.xmin && x < e.xmax && y > e.ymin && y < e.ymax; };
    if (seen(W.dc) || [...W.now.values()].some((r) => r.stops.some(seen))) return;
    let best = null, d = Infinity;
    for (const l of routes.spokes.values()) { if (!HAVE().has(l.dc)) continue; const k = Math.hypot(mx(l.lon) - at.center.x, my(l.lat) - at.center.y); if (k < d) { d = k; best = l.dc; } }
    if (best && best !== W.dc.id) await openDC(best, true);
  }
  for (const v of VIEWS) $(TABS[v]).onclick = () => show(v);

  // ---- sign-in: only needed to re-route ----
  const canSignIn = location.protocol.startsWith("http");
  const framed = window.self !== window.top;   // inside exb: ArcGIS refuses to show its sign-in page in a frame, so it opens in its own window
  let signingIn = false;
  async function setupSignIn() {
    for (let i = 0; !window.$arcgis?.import && i < 300; i++) await new Promise((r) => setTimeout(r, 100));
    if (esriId) return;
    const [IM, OAuthInfo] = await $arcgis.import(["@arcgis/core/identity/IdentityManager.js", "@arcgis/core/identity/OAuthInfo.js"]);
    esriId = IM.default || IM;
    esriId.registerOAuthInfos([new OAuthInfo({ appId: CONFIG.appId, portalUrl: CONFIG.portalUrl, popup: framed, popupCallbackUrl: "oauth-callback.html" })]);
    try { cred = await esriId.checkSignInStatus(CONFIG.portalUrl + "/sharing"); } catch { cred = null; }
    renderAccount(); render();
    let justNow = false; try { justNow = sessionStorage.getItem("bb-welcome") === "1"; sessionStorage.removeItem("bb-welcome"); } catch { /* fine */ }
    if (cred && justNow) welcome();
  }
  // After a sign-in: greet the person by name, once the page behind it is up
  async function welcome() {
    if (!cred) return;
    let name = cred.userId;
    try { const u = await post(CONFIG.portalUrl + "/sharing/rest/community/self", {}, 8000); name = u.firstName || (u.fullName || "").split(" ")[0] || name; } catch (e) { console.warn(e); }
    for (let i = 0; i < 400 && (switching || $({ planning: "boot", routing: "rboot", service: "sboot" }[cur])); i++) await new Promise((r) => setTimeout(r, 50));
    window.BBWelcome(name, { planning: "dark", routing: "sand", service: "snow" }[cur]);
  }
  function renderAccount() {
    $("account").hidden = false;
    $("account").innerHTML = cred ? `${ci("user")}${esc(cred.userId)}` : `${ci("sign-in")}Sign in`;
    $("account").title = cred ? "Signed in. Re-routing is ready. Click to see the welcome again." : canSignIn ? framed ? "Needed for live routing. Opens in its own window." : "Needed for live routing. The page reloads. Committed Planning changes are kept." : "Open the app through Live Server or its web address to sign in.";
  }
  async function signIn() {
    if (cred) return welcome();
    if (!canSignIn) return alertBox("Sign-in needs a web address", "Open the app with Live Server instead of double-clicking the file.", "info");
    if (framed) {                                                    // no reload, so nothing has to be carried through
      if (signingIn) return; signingIn = true;
      try { if (!esriId) await setupSignIn(); if (!cred) cred = await esriId.getCredential(CONFIG.portalUrl + "/sharing", { oAuthPopupConfirmation: false }); renderAccount(); render(); welcome(); }
      catch (e) { console.warn(e); const blocked = /popup-blocked/.test(e.name); alertBox("You're not signed in", blocked ? "The browser blocked the sign-in window. Allow pop-ups for this page, then try again." : "The sign-in window closed before it finished.", "bad"); }
      signingIn = false; return;
    }
    try { sessionStorage.setItem("bb-welcome", "1"); if (cur !== "planning") sessionStorage.setItem("bb-view", cur); const kept = window.BBService?.keep(); if (kept) sessionStorage.setItem("bb-service", kept); if (window.BBPlan?.commits.length) sessionStorage.setItem("bb-plan", JSON.stringify(window.BBPlan.pack())); } catch (e) { console.warn(e); }
    if (!esriId) await setupSignIn();
    try { cred = await esriId.getCredential(CONFIG.portalUrl + "/sharing"); renderAccount(); render(); sessionStorage.removeItem("bb-welcome"); welcome(); } catch (e) { try { sessionStorage.removeItem("bb-welcome"); sessionStorage.removeItem("bb-plan"); sessionStorage.removeItem("bb-service"); sessionStorage.removeItem("bb-view"); } catch { /* fine */ } alertBox("You're not signed in", e.message || "The sign-in was cancelled.", "bad"); }
  }
  $("account").onclick = signIn;
  // Service uses the same sign-in for live drive-time areas
  window.BBAuth = { portalUrl: CONFIG.portalUrl, get ok() { return !!cred; }, signIn, post: (...a) => post(...a) };

  // ---- the routing service ----
  const stopError = (m) => Object.assign(new Error(m), { stop: true });
  async function post(url, params, ms = 90000) {
    const c = new AbortController(), timer = setTimeout(() => c.abort(), ms); let r;
    try { r = await fetch(url, { method: "POST", body: new URLSearchParams({ ...params, f: "json", token: cred.token }), signal: c.signal }); }
    catch (e) { throw stopError(e.name === "AbortError" ? "The routing service took too long to answer" : "The routing service can't be reached. Check the connection"); }
    finally { clearTimeout(timer); }
    if (!r.ok) throw new Error(`The routing service answered with an error (${r.status})`);
    const j = await r.json();
    if (j.error) {
      const text = [j.error.message, ...(j.error.details || [])].filter(Boolean).join(" ");
      if ([401, 403, 498, 499].includes(j.error.code)) { cred = null; renderAccount(); throw stopError(`Sign in again: ${text}`); }
      if (/credit/i.test(text)) throw stopError(text);
      if (/barrier/i.test(text)) throw stopError(`The area may touch too many roads. Try a smaller one. (${text})`);
      throw new Error(text || "The routing service returned an error");
    }
    return j;
  }
  async function solve(params) {
    if (!cred) throw stopError("Sign in to re-route");
    if (!routeUrl) {
      const me = await post(CONFIG.portalUrl + "/sharing/rest/portals/self", {});
      routeUrl = me.helperServices?.route?.url;
      if (!routeUrl) throw stopError("This ArcGIS organization has no routing service");
    }
    return post(routeUrl.replace(/\/$/, "") + "/solve", params);
  }

  // ---- start ----
  const loadScript = (src) => new Promise((ok, no) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => no(new Error(`${src} didn't load`)); document.head.append(s); });
  const readSaved = () => { try { return JSON.parse(localStorage.getItem("bb-reroute")); } catch { return null; } };
  // The data half: enough to fill the panel. Loaded quietly once Planning is up, so the first switch is quick.
  let prepared = null;
  const prepare = () => (prepared = prepared || (async () => {
    await first(CONFIG.startDC);
    W = weekOf(CONFIG.startDC);
    const have = HAVE();
    $("dcPick").innerHTML = window.BB_ROWS.filter((r) => r[2] === "D").sort((a, b) => have.has(b[0]) - have.has(a[0]) || a[1].localeCompare(b[1]))
      .map((r) => `<option value="${r[0]}" ${have.has(r[0]) ? "" : "disabled"} ${r[0] === CONFIG.startDC ? "selected" : ""}>${esc(r[1].replace(" Distribution Center", " DC"))}${have.has(r[0]) ? "" : " (no routes yet)"}</option>`).join("");
    checkSaved(); render(); checkPlan();
  })());
  async function start(at) {
    for (let i = 0; !window.$arcgis?.import && i < 300; i++) await new Promise((r) => setTimeout(r, 100));
    const [Map_, GraphicsLayer, G, E, Basemap] = await $arcgis.import(["@arcgis/core/Map.js", "@arcgis/core/layers/GraphicsLayer.js", "@arcgis/core/Graphic.js", "@arcgis/core/geometry/Extent.js", "@arcgis/core/Basemap.js"]);
    Graphic = G; Extent = E;
    await prepare();
    L = {}; for (const k of ["zones", "old", "lines", "sel", "stops", "dc", "ring", "trucks", "draw"]) L[k] = new GraphicsLayer();
    const map = new Map_({ layers: Object.values(L) });
    if (new URLSearchParams(location.search).get("basemap") !== "none") {
      const b = Basemap.fromId(CONFIG.basemap); map.basemap = b;
      b.load().then(() => b.baseLayers.forEach((l) => { l.effect = CONFIG.warmth; })).catch(console.error);
    }
    await customElements.whenDefined("arcgis-map");
    const el = $("rmap"); el.spatialReference = SR; el.map = map; el.extent = at ? at.extent : dayExtent();
    await el.viewOnReady();
    view = el.view;
    view.constraints = { rotationEnabled: false, minZoom: 3 }; view.popupEnabled = false; view.background = { color: "#ece3d2" };
    window.BB_R = { S, show, dataNow, get pending() { return pending; }, get W() { return W; }, view, L, render, setTime };
    bindMap();
    redraw(); render(); $("rboot").remove();
    last = 0;
  }

  // ---- routes by DC, and Planning changes ----
  const HAVE = () => new Set(window.BB_ROUTE_DCS || [CONFIG.startDC]);
  const first = async (id) => { if (!window.BB_ROUTES?.[id]) { await loadScript(`routes/${id}.js`); Link.brand(window.BB_ROUTES[id].routes); } return window.BB_ROUTES[id]; };   // the week as it was built
  const base = Link.spokes(new window.BBEngine.Plan(window.BB_ROWS, window.BB_INVENTORY).origin.values());
  let routes = { spokes: base, sig: "" }, pending = null, compare = null, checking = 0;                 // the plan the routes match, and the one waiting
  shots.set("", { spokes: base, data: new Map() });
  function want() { const s = window.BBPlan ? Link.spokes(window.BBPlan.origin.values()) : base; return { spokes: s, sig: Link.signature(base, s) }; }
  window.BBRoutesBehind = () => want().sig !== routes.sig;
  function weekOf(id) {
    if (!weeks.has(id)) {
      const w = new Week(dataNow.get(id) || window.BB_ROUTES[id], window.BB_ROWS);
      for (const l of routes.spokes.values()) if (l.dc === id) w.places.set(l.id, { ...w.places.get(l.id), ...l });      // new, moved or renamed in Planning
      weeks.set(id, w);
    }
    return weeks.get(id);
  }
  // Runs after every commit, undo of a commit, and when Routing opens
  async function checkPlan() {
    const w = want(), run = ++checking;
    $("behind").hidden = w.sig === routes.sig;
    if (!W) return;
    if (w.sig === routes.sig) { pending = null; return renderPlan(); }
    if (S.busy) return setTimeout(checkPlan, 1000);
    if (shots.has(w.sig)) { adopt(w, shots.get(w.sig).data); return alertBox("The routes match Planning again", w.sig ? "These routes were already worked out." : "Back to the original week.", "good"); }
    const changes = Link.diff(routes.spokes, w.spokes), dcs = Link.dcsIn(changes).filter((d) => HAVE().has(d));
    const p = { ...w, changes, dcs, ready: false };
    pending = p; compare = null; renderPlan();
    try {
      await Promise.all(dcs.map(first));
      if (run !== checking) return;
      p.work = Link.plan(changes, routes.spokes, new Map(dcs.map((d) => [d, dataNow.get(d) || window.BB_ROUTES[d]])));
      const kept = await Link.saved(w.sig).catch(() => null);
      if (run !== checking) return;
      if (kept) { const all = new Map(); for (const [d, k] of Object.entries(kept)) { const u = Link.unpack(k, await first(d)); if (u) all.set(d, u); } if (all.size === Object.keys(kept).length) p.saved = all; }
      p.ready = true;
    } catch (e) { console.error(e); p.error = e.message; }
    if (run === checking) renderPlan();
  }
  addEventListener("bb-plan", checkPlan);
  // Swap in a set of weeks. Every DC not in `data` goes back to its original week.
  function adopt(plan, data) {
    routes = { spokes: plan.spokes, sig: plan.sig }; pending = null;
    dataNow.clear(); data.forEach((d, id) => { if (d !== window.BB_ROUTES[id]) dataNow.set(id, d); });
    shots.set(plan.sig, { spokes: plan.spokes, data: new Map(dataNow) });
    weeks.clear(); W = weekOf(W.dc.id);
    S.sel = S.stop = S.draft = S.hand = S.result = null; S.mode = "select";
    compare = dataNow.size ? { open: true } : null;
    $("behind").hidden = true;
    checkSaved(); redraw(); render(); renderPlan();
  }
  async function updateRoutes() {
    const p = pending; if (!p || !p.ready || S.busy) return;
    if (p.work.solve && !cred) return signIn();
    try {
      const done = await working("Updating the routes", p.work.solve, (tick) => Link.run(p.work, solve, window.BB_ROWS, tick), "route");
      const all = new Map(dataNow); done.forEach((d, id) => all.set(id, d));
      adopt(p, all);
      Link.save(p.sig, Object.fromEntries([...dataNow].map(([d, x]) => [d, Link.pack(x, window.BB_ROUTES[d])]))).catch((e) => console.warn("Not saved", e));
      if (want().sig !== routes.sig) checkPlan();                 // something else was committed meanwhile
    } catch (e) { console.error(e); render(); renderPlan(); alertBox("The routes weren't updated", `${e.message}. The old routes are still shown.`, "bad", p.saved ? { label: "Show saved result", run: showSaved } : null); }
  }
  function showSaved() { if (pending?.saved && !S.busy) adopt(pending, pending.saved); }
  const dcName = (id) => (window.BBPlan?.get(id)?.name || id).replace(" Distribution Center", " DC");
  function moves(changes) {                                        // "15 locations from Atlanta DC to Charlotte DC"
    const n = new Map(), add = (k) => n.set(k, (n.get(k) || 0) + 1), loc = (k) => plural(k, "location"), out = [];
    for (const { a, b } of changes) add(!a ? `1|${b.dc}` : !b ? `2|${a.dc}` : a.dc !== b.dc ? `0|${a.dc}|${b.dc}` : a.lat !== b.lat || a.lon !== b.lon ? `3|${b.dc}` : `4|${b.dc}`);
    for (const [k, c] of [...n].sort((x, y) => (x[0][0] === y[0][0] ? y[1] - x[1] : x[0] < y[0] ? -1 : 1))) {
      const [t, x, y] = k.split("|");
      out.push([`${loc(c)} from <b>${esc(dcName(x))}</b> to <b>${esc(dcName(y || x))}</b>`, `${loc(c)} added to <b>${esc(dcName(x))}</b>'s trucks`, `${loc(c)} no longer on <b>${esc(dcName(x))}</b>'s trucks`, `${loc(c)} served by <b>${esc(dcName(x))}</b> moved on the map`, `${plural(c, "hub")} on <b>${esc(dcName(x))}</b>'s trucks with a new volume`][+t]);
    }
    return out;
  }
  function renderPlan() {
    const el = $("rplan"), p = pending; el.hidden = !!S.busy || !(p || compare?.open);
    if (el.hidden) { setHTML(el, ""); return; }
    if (p) {
      const n = p.work?.solve || 0, lost = p.work?.noRoutes.length || 0, zones = p.dcs.filter((d) => weeks.get(d)?.closures.length), list = moves(p.changes);
      return setHTML(el, `<div class="cardtop">${badge(ci("organization"), "info")}<div><h2>Planning has changed</h2><p>These routes don't include it yet</p></div></div>
        <ul class="moves">${list.slice(0, 6).map((m) => `<li>${m}</li>`).join("")}${list.length > 6 ? `<li>and ${list.length - 6} more changes</li>` : ""}</ul>
        ${p.error ? `<p class="lines overText">The routes for these DCs didn't load: ${esc(p.error)}</p>` : !p.ready ? `<p class="lines">Working out which routes change</p>` : `<p class="lines">${n ? `${plural(n, "route")} to re-route live, about ${num(n * CONFIG.creditsPerRoute, 1)} credits.` : "No route needs new roads, so this is free."}${lost ? ` ${plural(lost, "location")} moved to a new DC that has no routes, so ${lost === 1 ? "it isn't" : "they aren't"} shown on any truck.` : ""}${zones.length ? ` No-go areas at ${zones.map((d) => esc(dcName(d))).join(" and ")} are cleared.` : ""}</p>`}
        ${p.ready ? `<div class="acts"><button class="btn main" data-act="updateroutes" data-f="upd">${n && !cred ? `${ci("sign-in")}Sign in to update` : `${ci("route-to")}Update routes`}</button>${p.saved ? `<button class="btn" data-act="showsaved" title="From the last time you ran this same change. No connection needed.">Show saved result</button>` : ""}</div>` : ""}`);
    }
    const rows = [...dataNow].map(([d, now]) => ({ d, a: Link.figures(window.BB_ROUTES[d]), b: Link.figures(now) })).sort((x, y) => (x.b.runs - x.a.runs) - (y.b.runs - y.a.runs));
    const cell = (a, b, f = 1) => `<td>${num(a / f)}<b>${num(b / f)}</b></td>`, tot = (k, f = 1) => rows.reduce((s, r) => s + r.b[k] - r.a[k], 0) / f, cap = (d) => { const u = window.BBPlan?.load().get(d); return u ? `${Math.round(u.pct)}% of capacity` : "Closed"; };
    setHTML(el, `<div class="cardtop">${badge(ci("check"), "good")}<div><h2>Routes match Planning</h2><p>Original week, then the new week</p></div><button class="x" data-act="hideplan" title="Close">×</button></div>
      <table class="week vs"><thead><tr><th>DC</th><th>Routes</th><th>Stops</th><th>Miles</th><th>Driving h</th></tr></thead><tbody>${rows.map(({ d, a, b }) => `<tr class="${d === W.dc.id ? "cur" : ""}"><td>${b.runs ? `<button data-dc="${d}" data-f="dc${d}">${esc(dcName(d))}</button>` : esc(dcName(d))}<small>${cap(d)}</small></td>${cell(a.runs, b.runs)}${cell(a.stops, b.stops)}${cell(a.miles, b.miles)}${cell(a.drive, b.drive, 60)}</tr>`).join("")}</tbody>
      <tfoot><tr><td>Net change</td><td>${sign(tot("runs"))}</td><td>${sign(tot("stops"))}</td><td>${sign(tot("miles"))}</td><td>${sign(tot("drive", 60))}</td></tr></tfoot></table>`);
  }
  $("rplan").addEventListener("click", (e) => { const d = e.target.closest("[data-dc]"); if (d) return openDC(d.dataset.dc); onAct(e); });
  async function openDC(id, stay) {
    if (S.busy) return;
    try { await first(id); } catch (x) { $("dcPick").value = W.dc.id; return alertBox("Those routes didn't load", x.message, "bad"); }
    W = weekOf(id); $("dcPick").value = id; S.sel = S.stop = S.draft = S.hand = S.result = null; S.mode = "select"; checkSaved(); redraw(); render(); if (!stay) fit();
  }
  $("dcPick").onchange = (e) => openDC(e.target.value);
  const checkSaved = () => { document.querySelector('[data-act="replay"]').hidden = readSaved()?.mark !== W.mark; };

  // ---- map drawing ----
  const SR = { wkid: 3857 };
  const point = (x, y) => ({ type: "point", x, y, spatialReference: SR });
  const line = (r, a = 0, b = Infinity, tip) => { const g = path(r), p = []; for (let i = a; i <= Math.min(b, g.n - 1); i++) p.push([g.x[i], g.y[i]]); if (tip) tip.end ? p.push(tip.at) : p.unshift(tip.at); return { type: "polyline", paths: [p], spatialReference: SR }; };
  const stroke = (color, width, style = "solid") => ({ type: "simple-line", color, width, style, cap: "round", join: "round" });
  const zoneSymbol = { type: "simple-fill", style: "backward-diagonal", color: [194, 53, 29, 0.55], outline: { color: "#c2351d", width: 2.5 } };
  const poly = (ring) => ({ type: "polygon", rings: [[...ring, ring[0]]], spatialReference: SR });
  const markers = new Map();                                       // truck pictures, by state and heading
  function marker(state, dir, sel) {
    const k = `${state}${dir}${sel}`;
    if (!markers.has(k)) {
      const c = COLOR[state] || COLOR.idle, flip = dir > 4 && dir < 12 ? -1 : 1;     // the truck faces the way it is going
      const nub = dir === null ? "" : `<path transform="rotate(${-dir * 22.5})" d="M17.5-6.5 26 0l-8.5 6.5z" fill="${c}" stroke="#faf4e8" stroke-width="1.5" stroke-linejoin="round"/>`;
      markers.set(k, { type: "picture-marker", width: sel ? "56px" : "44px", height: sel ? "56px" : "44px", url: uri(`<svg xmlns="http://www.w3.org/2000/svg" width="112" height="112" viewBox="-28 -28 56 56">${nub}<circle r="18" fill="${c}" stroke="#faf4e8" stroke-width="2.5"/><g transform="scale(${flip} 1)">${TRUCK("#faf4e8")}</g></svg>`) });
    }
    return markers.get(k);
  }
  const icons = {};
  const icon = (t, px) => icons[t + px] || (icons[t + px] = { type: "picture-marker", url: uri(SVG[t]), width: px + "px", height: px + "px" });
  let trucksDrawn = new Map();
  function redraw() {                                              // everything except the moving parts
    if (!W || !L) return;
    const rs = W.around(S.day), pre = S.draft && S.draft.pre.days[S.day], hit = new Set((pre || []).map((h) => h.r.id));
    for (const k of ["zones", "lines", "old", "stops", "dc", "trucks"]) L[k].removeAll();
    trucksDrawn = new Map();
    W.barriers(S.day).forEach((c) => L.zones.add(new Graphic({ geometry: poly(c.ring), symbol: zoneSymbol })));
    if (S.draft) L.zones.add(new Graphic({ geometry: poly(S.draft.ring), symbol: zoneSymbol }));
    const dim = S.sel || S.draft;
    // Grey: roads a truck drove before the change, and the original road ahead that it no longer takes.
    // Solid and under the live routes, because dashes from several trucks on one highway merge into a line that looks current.
    const grey = (r, a, b) => L.old.add(new Graphic({ geometry: line(r, a, b), symbol: stroke("#a3988a", 3) }));
    for (const r of [...rs].sort((a, b) => !!(a.rerouted || a.updated) - !!(b.rerouted || b.updated))) {
      if (r.cancelled) continue;
      const cut = r.rerouted && r.cutAt > 0 ? r.cutAt : 0;
      if (cut && !dim) grey(r, 0, cut);
      const red = hit.has(r.id) || r.blocked, a = r.id === S.sel ? 0 : red ? 1 : dim ? 0.22 : 0.8, base = red ? [194, 53, 29] : r.rerouted || r.updated ? [122, 62, 157] : [31, 95, 139];
      L.lines.add(new Graphic({ geometry: line(r, cut), attributes: { id: r.id }, symbol: stroke([...base, a], red ? 3 : r.rerouted ? 3.4 : 2.2) }));
    }
    const sel = S.sel && W.now.get(S.sel);
    for (const r of rs) if ((r.rerouted && !dim) || ((r.rerouted || r.updated) && r.id === S.sel)) { const o = before(r); if (o) grey(o, 0, Infinity); }
    const seen = new Set();
    const addStop = (s, faint) => { if (seen.has(s.id)) return; seen.add(s.id); const t = TYPE[s.t]; L.stops.add(new Graphic({ geometry: point(mx(s.lon), my(s.lat)), attributes: { id: s.id }, symbol: icon(t, { S: 24, H: 17, T: 13 }[t]), visible: !faint })); };
    (sel ? sel.stops : rs.flatMap((r) => r.stops)).forEach((s) => addStop(s));
    W.held.filter((h) => h.from === S.day).forEach((h) => { const p = W.place(h.id); L.stops.add(new Graphic({ geometry: point(mx(p.lon), my(p.lat)), symbol: { type: "simple-marker", style: "x", size: "13px", color: "#c2351d", outline: { color: "#c2351d", width: 3.5 } } })); });
    if (sel) sel.stops.forEach((s, i) => L.stops.add(new Graphic({ geometry: point(mx(s.lon), my(s.lat)), symbol: { type: "text", text: String(i + 1), color: "#2a2620", haloColor: "#faf4e8", haloSize: 2, yoffset: 11, font: { size: 11, weight: "bold", family: "Arial" } } })));
    L.dc.add(new Graphic({ geometry: point(mx(W.dc.lon), my(W.dc.lat)), symbol: icon("D", 42) }));
    selDrawn = ""; drawSelected(true); moveTrucks();
  }
  const before = (r) => r.rerouted ? W.original.get(r.id) : window.BB_ROUTES[W.dc.id].routes.find((x) => x.id === r.id);
  let selDrawn = "";
  function drawSelected() {                                        // driven part grey, the rest bold
    const r = S.sel && W.now.get(S.sel);
    if (!r || r.cancelled) { if (selDrawn) { L.sel.removeAll(); L.ring.removeAll(); selDrawn = ""; } else { L.sel.removeAll(); L.ring.removeAll(); } return; }
    const a = look(r), key = `${r.id}|${Math.round(a.min * 2)}|${a.state}|${S.stop}`;
    if (key === selDrawn) return;
    selDrawn = key; L.sel.removeAll(); L.ring.removeAll();
    const tip = [a.pos.x, a.pos.y], c = a.state === "ok" ? (r.rerouted || r.updated ? "#7a3e9d" : "#00588f") : COLOR[a.state];
    if (a.phase !== "before") L.sel.add(new Graphic({ geometry: line(r, 0, a.pos.i, { at: tip, end: true }), symbol: stroke("#8d8371", 4) }));
    if (a.phase !== "after") { const g = line(r, a.pos.i + 1, Infinity, { at: tip }); L.sel.addMany([new Graphic({ geometry: g, symbol: stroke("#faf4e8", 8) }), new Graphic({ geometry: g, symbol: stroke(c, 5) })]); }
    const s = S.stop && r.stops.find((x) => x.id === S.stop);
    if (s) L.ring.add(new Graphic({ geometry: point(mx(s.lon), my(s.lat)), symbol: { type: "simple-marker", size: "30px", color: [0, 88, 143, 0.12], outline: { color: "#00588f", width: 3 } } }));
  }
  function moveTrucks() {
    for (const r of W.around(S.day)) {
      const a = look(r); let d = trucksDrawn.get(r.id);
      if (!a.out) { if (d) { L.trucks.remove(d.g); trucksDrawn.delete(r.id); } continue; }
      const dir = a.phase === "stop" ? null : a.pos.dx || a.pos.dy ? (Math.round(Math.atan2(a.pos.dy, a.pos.dx) / Math.PI * 8) + 16) % 16 : d?.dir ?? 0;
      const sel = r.id === S.sel, face = `${a.state}${dir}${sel}`;
      if (!d) { d = { g: new Graphic({ geometry: point(a.pos.x, a.pos.y), attributes: { id: r.id }, symbol: marker(a.state, dir, sel) }), face, dir }; L.trucks.add(d.g); trucksDrawn.set(r.id, d); }
      else { if (d.x !== a.pos.x || d.y !== a.pos.y) d.g.geometry = point(a.pos.x, a.pos.y); if (d.face !== face) d.g.symbol = marker(a.state, dir, sel); }
      d.face = face; d.dir = dir; d.x = a.pos.x; d.y = a.pos.y;
      d.g.visible = true;
    }
  }
  function extentOf(boxes, pad = 0.06) {
    const b = [Math.min(...boxes.map((x) => x[0])), Math.min(...boxes.map((x) => x[1])), Math.max(...boxes.map((x) => x[2])), Math.max(...boxes.map((x) => x[3]))];
    const w = Math.max(b[2] - b[0], 6000), h = Math.max(b[3] - b[1], 6000);
    return new Extent({ xmin: b[0] - w * pad, xmax: b[2] + w * pad, ymin: b[1] - h * (pad + 0.09), ymax: b[3] + h * pad, spatialReference: SR });
  }
  const dayExtent = () => !W.around(S.day).length ? extentOf([[mx(W.dc.lon) - 9e4, my(W.dc.lat) - 9e4, mx(W.dc.lon) + 9e4, my(W.dc.lat) + 9e4]]) : extentOf(W.around(S.day).map((r) => path(r).box));
  const go = (x) => !view ? null : view.goTo(x, { duration: 800 }).catch((e) => { if (!/abort|interrupt/i.test(e.name)) console.error(e); });
  const fit = () => go(dayExtent());

  // ---- clock ----
  let last = 0, drawnAt = 0, panelAt = 0, holding = false;
  function frame(now) {
    if (!S.on) return;
    requestAnimationFrame(frame);
    if (!view || switching) { last = 0; return; }                  // the clock waits until the move is over
    const dt = last ? Math.min(now - last, 250) : 0; last = now;
    if (S.playing && !S.busy && S.mode !== "draw") { S.t += dt / 60000 * S.speed; if (S.t >= 1440) { S.t = 1440; S.playing = false; paintClock(); } }
    if (now - drawnAt > 40) { drawnAt = now; moveTrucks(); drawSelected(); }
    if (now - panelAt > 500 && !holding) { panelAt = now; renderLive(); }
  }
  function setTime(t) { S.t = t; moveTrucks(); drawSelected(); renderLive(); }
  function paintClock() {
    $("now").textContent = clock(S.t); $("nowDay").textContent = DAY_NAMES[S.day];
    if (document.activeElement !== $("scrub") || S.playing) $("scrub").value = S.t;
    $("play").classList.toggle("on", S.playing); $("play").firstElementChild.setAttribute("icon", S.playing ? "pause" : "play");
    document.querySelectorAll(".speed button").forEach((b) => b.classList.toggle("on", +b.dataset.speed === S.speed));
  }
  const togglePlay = () => { S.playing = !S.playing; if (S.playing && S.t >= 1440) S.t = 240; paintClock(); };
  $("play").onclick = togglePlay;
  $("scrub").oninput = (e) => setTime(+e.target.value);
  document.querySelector(".speed").onclick = (e) => { const b = e.target.closest("button"); if (b) { S.speed = +b.dataset.speed; paintClock(); } };
  $("rpanel").addEventListener("pointerdown", () => { holding = true; });      // don't swap a button out from under a click
  addEventListener("pointerup", () => setTimeout(() => { holding = false; }, 60)); addEventListener("pointercancel", () => { holding = false; });

  // ---- panel ----
  const setHTML = (el, html) => { if (el._html !== html) { const f = el.contains(document.activeElement) && document.activeElement.dataset.f; el.innerHTML = el._html = html; if (f) el.querySelector(`[data-f="${CSS.escape(f)}"]`)?.focus({ preventScroll: true }); } };
  const nameOf = (id) => { const p = W.place(id); return !p ? id : p.type === "T" ? `${p.city} store` : p.name; };
  const placeOf = (id) => { const p = W.place(id); return !p ? "" : p.type === "T" ? `${p.id}, ${p.state}` : `${p.city}, ${p.state}`; };
  function stateText(a) {
    if (a.phase === "cancelled") return ["No run today", "idle"];
    if (a.state === "blocked") return ["Still runs through the no-go area", "blocked"];
    if (a.state === "over") return [`Over the legal ${a.hours.why === "drive" ? "driving" : "shift"} limit`, "over"];
    if (a.phase === "before") return [`Leaves at ${clock(a.start)}`, "idle"];
    if (a.phase === "after") return [`Back at ${clock(a.end)}`, "idle"];
    if (a.asleep) return [`Overnight rest until ${when(a.r, a.here.dep)}`, "idle"];
    return a.state === "late" ? [`Running ${a.late} min late`, "late"] : ["On time", "ok"];
  }
  function render() { if (!W) return; renderPlan(); $("dcPick").disabled = !!S.busy; renderDays(); renderTools(); renderKey(); renderLive(); }
  function renderLive() { if (!W) return; paintClock(); renderSum(); renderCard(); renderList(); }
  function renderTools() {
    document.querySelectorAll("#rtools [data-act=select],#rtools [data-act=draw]").forEach((b) => b.classList.toggle("on", b.dataset.act === S.mode));
    const none = !(W.history.length || W.commits.length) || !!S.busy;
    $("rcommit").disabled = !W.history.length || !!S.busy;
    document.querySelector("#rtools [data-act=undo]").disabled = none;
    document.querySelector("#rtools [data-act=undo]").title = W.history.length || !W.commits.length ? "Undo the last change (Ctrl+Z)" : "Reopen the last commit (Ctrl+Z)";
    document.querySelector("#rtools [data-act=reset]").disabled = !W.history.length || !!S.busy;
    document.querySelector("#rtools [data-act=draw]").disabled = !!S.busy;
    $("rmap").style.cursor = S.mode === "draw" ? "crosshair" : "";
    $("rguide").textContent = S.mode === "draw" ? "Hold the mouse button and draw around the area trucks can't enter. The clock is paused. Esc to cancel." : "";
    $("ralerts").classList.toggle("aside", S.mode === "draw");
  }
  function renderKey() {
    const has = W.closures.length || S.draft, upd = !has && W.day(S.day).some((r) => r.updated);
    $("rkey").innerHTML = [["On time", COLOR.ok], [`Late by more than 15 min`, COLOR.late], ["Over legal hours", COLOR.over]].map(([t, c]) => `<div><span class="t" style="background:${c}"></span>${t}</div>`).join("") +
      (has ? `<div><span class="zone"></span>No-go area</div><div><i style="color:#7a3e9d"></i>New route ahead</div><div><i style="color:#a3988a"></i>Already driven, or old route</div>` : upd ? `<div><i style="color:#7a3e9d"></i>Updated from Planning</div>` : "");
  }
  function renderDays() {
    $("days").innerHTML = DAYS.map((d) => `<button data-day="${d}" class="${d === S.day ? "on" : ""} ${W.barriers(d).length ? "zone" : ""}" aria-pressed="${d === S.day}" title="${DAY_NAMES[d]}${W.barriers(d).length ? ", has a no-go area" : ""}">${d[0] + d.slice(1).toLowerCase()}<small>${W.day(d).filter((r) => !r.cancelled).length}</small></button>`).join("");
  }
  $("days").onclick = (e) => { const b = e.target.closest("[data-day]"); if (b) setDay(b.dataset.day); };
  function setDay(d) {
    if (S.busy || d === S.day) return;
    S.day = d; S.sel = S.stop = S.hand = null;
    if (S.draft) S.draft = null;
    redraw(); render();
  }
  function renderSum() {
    const x = W.totals(S.day, S.t);
    setHTML($("sum"), `<div><b>${x.out} of ${x.inPlay}</b><span>Trucks on the road</span></div><div><b>${num(x.done)} of ${num(x.stops)}</b><span>Deliveries made</span></div>
      <div class="${x.over || x.late || x.blocked ? "hot" : ""}"><b>${x.blocked || x.over || x.late}</b><span>${x.blocked ? "Still blocked" : x.over ? "Over legal hours" : "Running late"}</span></div><div><b>${num(x.driven)}</b><span>of ${num(x.miles)} miles driven</span></div>`);
  }
  function renderCard() {
    const c = $("rcard"); c.hidden = !(S.busy || S.draft || S.result || S.sel);
    if (c.hidden) { c._html = c.innerHTML = ""; return; }
    setHTML(c, S.busy ? busyCard() : S.draft ? draftCard() : S.result ? resultCard() : truckCard());
  }
  const busyCard = () => `<div class="cardtop">${badge(ci("route-to"), "info")}<div><h2>${esc(S.busy.title)}</h2><p>Using live ArcGIS routing</p></div></div><div class="prog">${S.busy.n} of ${plural(S.busy.of, S.busy.noun)} done<div class="bar"><i style="width:${100 * S.busy.n / Math.max(1, S.busy.of)}%"></i></div></div>`;
  function draftCard() {
    const d = S.draft, n = d.pre.routes.length;
    const chips = DAYS.map((x) => { const on = d.days.includes(x); return `<button data-chip="${x}" data-f="chip${x}" class="${on ? "on" : ""}" aria-pressed="${on}" title="${DAY_NAMES[x]}">${x[0] + x.slice(1).toLowerCase()}<small>${on ? d.pre.days[x].length : "–"}</small></button>`; }).join("");
    return `<div class="cardtop">${badge(ci("exclamation-mark-triangle"), n ? "bad" : "")}<div><h2>No-go area</h2><p>Which days is it closed?</p></div><button class="x" data-act="dropdraft" title="Cancel">×</button></div>
      <div class="daychips">${chips}</div>
      <div class="nums"><div class="${n ? "bad" : ""}"><b>${n}</b><span>${n === 1 ? "Route affected" : "Routes affected"}</span></div><div><b>${d.pre.stops}</b><span>${d.pre.stops === 1 ? "Delivery" : "Deliveries"} inside it</span></div></div>
      <p class="lines" style="margin-top:12px">${n ? `${d.days.includes(S.day) ? `${DAY_NAMES[S.day]}'s trucks re-route from where they are at ${clock(S.t)}. ` : ""}${d.pre.stops ? "Deliveries inside the area wait for the next open day. " : ""}Uses about ${num(n * CONFIG.creditsPerRoute, 1)} credits.` : "No route goes through this area on the days you picked."}</p>
      <div class="acts">${n ? cred ? `<button class="btn main" data-act="reroute">${ci("route-to")}Re-route ${plural(n, "truck")}</button>` : `<button class="btn main" data-act="signin">${ci("sign-in")}Sign in to re-route</button>` : ""}<button class="btn" data-act="redraw">Draw again</button></div>`;
  }
  const dayList = (ds) => { const i = ds.map((d) => DAYS.indexOf(d)), run = i.every((v, k) => !k || v === i[k - 1] + 1); return ds.length === 1 ? DAY_NAMES[ds[0]] : run && ds.length > 2 ? `${DAY_NAMES[ds[0]]} to ${DAY_NAMES[ds[ds.length - 1]]}` : ds.map((d) => DAY_NAMES[d]).join(", ").replace(/, ([^,]*)$/, " and $1"); };
  const truckRow = (id) => { const r = W.now.get(id), h = W.hours(r); return `<button class="dest" data-truck="${id}"><div>${r.truck}, ${esc(r.driver)}<small class="bad">${DAY_NAMES[r.day]}: ${h.why === "drive" ? `${hrs(h.drive)} driving, limit ${h.limit / 60} h` : `${hrs(h.shift)} shift, limit 14 h`}</small></div></button>`; };
  const overloaded = () => [...W.now.values()].filter((r) => !r.cancelled && r.stops.some((x) => x.extra) && r.stops.reduce((s, x) => s + x.items, 0) > r.cap);
  function resultCard() {
    const full = overloaded();
    const c = S.result, passed = c.ids.map((id) => W.now.get(id)).filter((r) => r.day === c.day && r.cutAt > 0 && enters(r, c.ring, 0, r.cutAt)).length, over = c.over.filter((id) => W.hours(W.now.get(id)).over);
    return `<div class="cardtop">${badge(ci(c.failed.length ? "exclamation-mark-triangle" : "check"), c.failed.length ? "bad" : "good")}<div><h2>${plural(c.trucks, "truck")} re-routed</h2><p>No-go area, ${dayList(c.days)}</p></div><button class="x" data-act="dropresult" title="Close">×</button></div>
      <div class="nums" style="margin-top:14px"><div><b>${sign(c.miles)} mi</b><span>Miles for the week</span></div><div><b>${sign(c.drive / 60, 1)} h</b><span>Driving time</span></div>
      <div><b>${c.held.length}</b><span>${c.held.length === 1 ? "Delivery" : "Deliveries"} on hold</span></div><div class="${over.length ? "bad" : "fine"}"><b>${over.length}</b><span>Over legal hours</span></div></div>
      ${passed ? `<p class="lines" style="margin-top:10px">${plural(passed, "truck")} drove through before it closed, so ${passed === 1 ? "its" : "their"} trip in stays on the map in grey. The way back goes around.</p>` : ""}
      ${c.cancelled ? `<p class="lines" style="margin-top:10px">${plural(c.cancelled, "run")} cancelled because every stop is inside the area.</p>` : ""}
      ${over.length || full.length ? `<h3>Needs a decision</h3><div class="group">${over.slice(0, 5).map(truckRow).join("")}${full.slice(0, 3).map((r) => `<button class="dest" data-truck="${r.id}"><div>${r.truck}, ${esc(r.driver)}<small class="bad">${DAY_NAMES[r.day]}: overloaded with held deliveries, ${num(r.stops.reduce((s, x) => s + x.items, 0))} items, room for ${num(r.cap)}</small></div></button>`).join("")}</div>` : ""}
      ${c.failed.length ? `<h3>Not re-routed</h3><p class="lines">${c.failed.slice(0, 3).map((f) => `${W.now.get(f.id).truck}: ${esc(f.error)}`).join("<br>")}</p><div class="acts"><button class="btn main" data-act="retry">Try again</button></div>` : ""}
      <div class="acts"><button class="btn" data-act="held">See what changed</button><button class="btn" data-act="undo">${ci("undo")}Undo</button></div>`;
  }
  function truckCard() {
    const r = W.now.get(S.sel), a = look(r), [txt, kind] = stateText(a), h = a.hours, was = r.rerouted || r.updated ? before(r) : null;
    if (r.cancelled) return `<div class="cardtop">${badge(ci("truck-travel-mode"), "")}<div><h2>${r.truck}</h2><p>${esc(r.driver)}</p></div><button class="x" data-act="clear" title="Close">×</button></div><p class="lines" style="margin-top:12px">No run on ${DAY_NAMES[r.day]}. Its stops were moved.</p>`;
    const tgt = (a.asleep ? null : a.here) || a.next, at = tgt && a.stops.find((s) => s.id === tgt.id);
    const dest = tgt ? `<div class="next">${SVG[TYPE[tgt.t]]}<div><span>${a.asleep ? "Next stop" : a.here ? "Unloading at" : "Heading to"}</span><b>${esc(nameOf(tgt.id))}</b><span>${esc(placeOf(tgt.id))}</span></div><time>${when(r, a.here && !a.asleep ? at.bed || at.dep : at.arr)}<small>${a.here && !a.asleep ? at.bed ? "then rests" : "leaves" : "arrives"}</small></time></div>`
      : a.out ? `<div class="next">${SVG.D}<div><span>Heading back to</span><b>${esc(dcName(W.dc.id))}</b><span>All deliveries made</span></div><time>${when(r, a.end)}<small>arrives</small></time></div>` : "";
    const canHand = a.phase === "before" && !r.overnight && !r.blocked && r.stops.length > 1;
    const picked = S.hand || [];
    let give = "";
    if (S.hand) {
      const rows = picked.length ? W.takers(r, picked, S.t) : [];
      give = `<h3>${picked.length ? `Give ${plural(picked.length, "stop")} to` : "Tick the stops to hand over"}</h3>` + (picked.length ? rows.length ? `<div class="group">${rows.map((x) => `<button class="dest" data-give="${x.r.id}" data-f="g${x.r.id}"><div>${x.r.truck}, ${esc(x.r.driver)}<small class="${x.full || x.room < 30 ? "bad" : ""}">Passes ${num(x.away)} mi away, ${hrs(Math.max(0, x.room))} to spare, load ${num(100 * x.items / x.r.cap)}%</small></div></button>`).join("")}</div>` : `<p class="lines">Every other truck has left.</p>` : "") + `<div class="acts"><button class="btn" data-act="nohand">Cancel</button></div>`;
    }
    return `<div class="cardtop">${badge(ci("truck-travel-mode"), { late: "near", over: "over", blocked: "blocked", ok: "info", idle: "" }[kind])}<div><h2>${esc(r.driver)}${r.driver2 ? `<br>${esc(r.driver2)}` : ""}</h2><p>${r.truck} · ${r.kind}</p></div><button class="x" data-act="clear" title="Close">×</button></div>
      <span class="pillstate ${kind}">${txt}</span>${r.rerouted ? ` <span class="pillstate idle">Re-routed</span>` : r.updated ? ` <span class="pillstate idle">${was ? "Updated" : "New route"} from Planning</span>` : ""}
      ${dest}
      <div class="tiles" style="margin-top:6px"><div><span>SKUs on board</span><b>${num(a.skus)}</b><small>${num(a.items)} items</small></div><div><span>Stops remaining</span><b>${a.left.length}</b><small>of ${a.stops.length}</small></div>
      <div><span>Miles driven</span><b>${num(a.pos.mi)}</b><small>of ${num(r.miles)}${was ? ` (${sign(r.miles - was.miles)})` : ""}</small></div><div><span>Back at the DC</span><b>${when(r, a.end)}</b><small>${r.overnight ? a.stops.filter((s) => s.bed).length > 1 ? "after two nights out" : "after an overnight rest" : `${hrs(h.shift)} shift`}</small></div></div>
      <div class="hoursbox ${h.over ? "overText" : ""}"><span>Driving hours${h.people === 2 ? r.overnight ? " (two drivers, longest day)" : " (two drivers)" : ""}</span><b>${hrs(h.drive)} of ${h.limit / 60} h</b><div class="bar ${h.over ? "over" : ""}"><i style="width:${Math.min(100, 100 * h.drive / h.limit)}%"></i></div></div>
      <div class="acts"><button class="btn" data-act="zoomtruck">${ci("magnifying-glass-plus")}Zoom to route</button>${S.hand ? "" : canHand ? `<button class="btn" data-act="hand">Hand stops to another truck</button>` : !r.overnight && (h.over || a.state === "late") ? `<button class="btn" data-act="early" title="Its load is already on the road. Go back to before it leaves to change it.">Change it before it leaves</button>` : ""}</div>
      ${give}<h3>Stops</h3><ol class="stops">${a.stops.map((s, i) => {
        const done = i < a.done && s !== a.here && !(a.here && a.here.id === s.id), here = a.here && a.here.id === s.id, late = a.lateOf(s), on = picked.includes(s.id);
        return `<li><button data-stop="${s.id}" data-f="s${s.id}" class="${here ? "here" : done ? "done" : ""} ${(S.hand ? on : S.stop === s.id) ? "sel" : ""}"><i>${S.hand ? (on ? "✓" : "") : done ? "✓" : i + 1}</i><div><b>${esc(nameOf(s.id))}</b><small>${s.id} · ${num(s.items)} items${s.extra ? `, ${num(s.extra)} held over` : ""}${s.bed ? `<br>Overnight rest, leaves ${when(r, s.dep)}` : ""}</small></div><time>${when(r, s.arr)}${late > 15 ? `<small class="lateText">${late} min late</small>` : ""}</time></button></li>`;
      }).join("")}</ol>`;
  }
  function renderList() {
    document.querySelectorAll("#rtabs button").forEach((b) => b.classList.toggle("on", b.dataset.list === S.list));
    ["trucks", "week", "changes"].forEach((k) => { $(k).hidden = k !== S.list; });
    const edits = W.closures.length + W.notes.length;
    $("rcount").textContent = edits ? `(${edits})` : "";
    if (S.list === "trucks") setHTML($("trucks"), W.around(S.day).map((r) => {
      const a = look(r), [txt, kind] = stateText(a), n = a.here || a.next;
      const where = r.cancelled ? "Stops moved" : a.phase === "after" ? "At the DC" : n ? `${a.here ? "At" : "To"} ${esc(W.place(n.id).city)}` : "Heading back";
      return `<button class="truck st-${kind} ${r.id === S.sel ? "sel" : ""}" data-truck="${r.id}" data-f="t${r.id}"><i style="background:${COLOR[kind] || COLOR.idle}"></i><b>${esc(r.driver)}${r.driver2 ? " +1" : ""}</b><em>${txt}</em><span>${r.truck} · ${r.day !== S.day ? `Since ${DAY_NAMES[r.day]} · ` : ""}${where}</span><span>${a.done} of ${a.stops.length} stops</span></button>`;
    }).join(""));
    if (S.list === "week") {
      const x = DAYS.map((d) => [d, W.totals(d, -1)]), sum = (k) => x.reduce((s, [, v]) => s + v[k], 0);
      setHTML($("week"), `<table class="week"><thead><tr><th>Day</th><th>Trucks</th><th>Stops</th><th>Miles</th><th>Driving</th></tr></thead><tbody>${x.map(([d, v]) => `<tr><td><button data-day="${d}" data-f="w${d}">${DAY_NAMES[d]}</button></td><td>${v.trucks}</td><td>${v.stops}</td><td>${num(v.miles)}</td><td>${num(v.drive / 60)} h</td></tr>`).join("")}</tbody><tfoot><tr><td>Week</td><td>${sum("trucks")}</td><td>${num(sum("stops"))}</td><td>${num(sum("miles"))}</td><td>${num(sum("drive") / 60)} h</td></tr></tfoot></table>`);
    }
    if (S.list === "changes") {
      const held = W.held.map((h) => `<div class="chg"><b>${esc(nameOf(h.id))} (${h.id})</b><small>${DAY_NAMES[h.from]} delivery on hold. ${h.to ? `Its ${num(h.items)} items go with ${DAY_NAMES[h.to]}'s drop.` : `Its ${num(h.items)} items go out next week.`}</small></div>`).join("");
      const zones = W.closures.map((c) => `<div class="chg"><b>No-go area, ${dayList(c.days)}</b><small>${plural(c.trucks, "truck")} re-routed, ${sign(c.miles)} mi, ${sign(c.drive / 60, 1)} h driving</small></div>`).join("");
      const notes = W.notes.map((n) => `<div class="chg"><b>${plural(n.stops, "stop")} handed over, ${DAY_NAMES[n.day]}</b><small>${W.now.get(n.from).truck} to ${W.now.get(n.to).truck}, ${sign(n.miles)} mi</small></div>`).join("");
      const heavy = overloaded().map((r) => `<button class="truck st-late" data-truck="${r.id}"><i style="background:${COLOR.late}"></i><b>${r.truck}, ${DAY_NAMES[r.day]}</b><em>Overloaded</em><span>${num(r.stops.reduce((s, x) => s + x.items, 0))} items, room for ${num(r.cap)}</span></button>`).join("");
      const fromPlan = compare ? `<div class="chg"><b>Updated from Planning</b><small>${plural(dataNow.size, "DC")} changed. <button class="link" data-act="showplan" data-f="sp">Compare with the original week</button></small></div>` : "";
      setHTML($("changes"), fromPlan + zones + notes + heavy + held || `<div class="empty">No changes yet. Draw a no-go area to re-route around it.</div>`);
    }
  }
  $("rtabs").onclick = (e) => { const b = e.target.closest("button"); if (b) { S.list = b.dataset.list; renderList(); } };
  $("rlists").addEventListener("click", (e) => {
    const t = e.target.closest("[data-truck]"), d = e.target.closest("[data-day]");
    if (e.target.closest("[data-act]")) return onAct(e);
    if (t) pick(t.dataset.truck, true); else if (d) setDay(d.dataset.day);
  });

  // ---- actions ----
  function pick(id, zoom) {
    if (S.busy) return;
    const r = id && W.now.get(id);
    if (r && !W.around(S.day).includes(r)) S.day = r.day;
    S.sel = id || null; S.stop = null; S.hand = null; S.draft = null; if (id) { S.result = null; if (compare) compare.open = false; }
    redraw(); render(); $("rpanel").scrollTop = 0;
    if (r && zoom && !r.cancelled) go(extentOf([path(r).box], 0.1));
  }
  function setMode(m) {
    if (S.busy) return;
    if (m === "draw") { S.draft = null; S.result = null; S.sel = S.stop = S.hand = null; redraw(); }
    S.mode = m; L.draw.removeAll(); render();
  }
  const act = {
    select: () => setMode("select"), draw: () => setMode(S.mode === "draw" ? "select" : "draw"), fit, undo, reset, replay, signin: signIn,
    dropdraft: () => { S.draft = null; redraw(); render(); }, redraw: () => setMode("draw"), dropresult: () => { S.result = null; render(); }, clear: () => pick(null),
    held: () => { S.result = null; S.list = "changes"; render(); }, zoomtruck: () => go(extentOf([path(W.now.get(S.sel)).box], 0.1)),
    hand: () => { S.hand = []; S.playing = false; if (!cred) alertBox("Sign in first", "Both trucks are re-routed when stops change hands.", "info", { label: "Sign in", run: signIn }); render(); }, nohand: () => { S.hand = null; render(); },
    updateroutes: () => updateRoutes(), showsaved: showSaved, hideplan: () => { compare.open = false; renderPlan(); }, showplan: () => { compare.open = true; renderPlan(); $("rpanel").scrollTop = 0; },
    early: () => { S.playing = false; setTime(Math.max(0, W.now.get(S.sel).start - 5)); S.hand = null; render(); }, reroute, retry
  };
  const onAct = (e) => {
    const b = e.target.closest("button"); if (!b || b.disabled) return;
    if (b.dataset.act) return act[b.dataset.act]?.();
    if (b.dataset.truck) return pick(b.dataset.truck, true);
    if (b.dataset.give) return handTo(b.dataset.give);
    if (b.dataset.chip) { const d = S.draft, x = b.dataset.chip; d.days = d.days.includes(x) ? d.days.filter((y) => y !== x) : [...d.days, x]; d.pre = W.preview(d.ring, d.days, S.day, S.t); redraw(); return render(); }
    if (b.dataset.stop) {
      const id = b.dataset.stop;
      if (S.hand) { S.hand = S.hand.includes(id) ? S.hand.filter((x) => x !== id) : [...S.hand, id]; return renderCard(); }
      S.stop = S.stop === id ? null : id; selDrawn = ""; drawSelected(); renderCard();
      if (S.stop) { const p = W.place(id); go({ center: [p.lon, p.lat], scale: Math.min(view.scale, 300000) }); }
    }
  };
  $("rcard").addEventListener("click", onAct); $("rtools").addEventListener("click", onAct);

  async function working(title, of, job, noun = "truck") {
    S.busy = { title, n: 0, of, noun }; S.result = null; $("ralerts").innerHTML = ""; render();
    try { return await job((n) => { S.busy.n = n; renderCard(); }); }
    finally { S.busy = null; last = 0; }
  }
  async function reroute() {
    const d = S.draft; if (!d || S.busy) return;
    try {
      const c = await working("Finding ways around", d.pre.routes.length, (tick) => W.close(d.ring, d.days, S.day, S.t, solve, tick));
      S.draft = null; S.result = c; saveIt();
      redraw(); render(); go(extentOf(c.ids.filter((id) => W.around(S.day).includes(W.now.get(id)) && !W.now.get(id).cancelled).map((id) => path(W.now.get(id)).box).concat([boxOf(d.ring)]), 0.12));
    } catch (e) { redraw(); render(); alertBox("The trucks weren't re-routed", `${e.message}. Nothing changed.`, "bad", readSaved()?.mark === W.mark ? { label: "Show last re-route", run: replay } : null); }
  }
  const boxOf = (ring) => [Math.min(...ring.map((p) => p[0])), Math.min(...ring.map((p) => p[1])), Math.max(...ring.map((p) => p[0])), Math.max(...ring.map((p) => p[1]))];
  async function retry() {
    const c = S.result; if (!c || !c.jobs?.length) return;
    try { await working("Trying again", c.jobs.length, (tick) => W.retry(c, solve, tick)); } catch (e) { alertBox("Still not re-routed", e.message, "bad"); }
    S.result = c; saveIt(); redraw(); render();
  }
  async function handTo(id) {
    const r = W.now.get(S.sel), to = W.now.get(id), ids = S.hand;
    if (!cred) return signIn();
    try {
      const c = await working("Handing over stops", 2, (tick) => W.hand(r, ids, to, solve, tick));
      S.hand = null; redraw(); render(); saveIt();
      const h = W.now.get(r.id), okNow = h.cancelled || !W.hours(h).over, bad = W.hours(W.now.get(id)).over;
      alertBox(`${plural(c.stops, "stop")} handed to ${to.truck}`, `${sign(c.miles)} mi. ${bad ? `${to.truck} is now over its legal hours.` : okNow ? "Both trucks are within legal hours." : `${r.truck} is still over its legal hours.`}`, bad || !okNow ? "bad" : "good");
    } catch (e) { redraw(); render(); alertBox("The stops weren't handed over", `${e.message}. Nothing changed.`, "bad"); }
  }
  function saveIt() { try { const s = W.closures.length && ![...W.now.values()].some((r) => r.blocked) && W.save(); if (s) localStorage.setItem("bb-reroute", JSON.stringify(s)); } catch (e) { console.warn("Not saved", e); } checkSaved(); }
  function replay() {
    const s = readSaved(); if (S.busy || !W.load(s)) return;
    S.draft = null; S.sel = S.stop = S.hand = null; S.mode = "select"; S.day = s.day; S.t = s.t; S.result = W.closures[W.closures.length - 1];
    redraw(); render(); go(extentOf(W.around(S.day).filter((r) => r.rerouted && !r.cancelled).map((r) => path(r).box).concat([boxOf(S.result.ring)]), 0.12));
  }
  $("rcommit").onclick = () => {
    if (S.busy || switching) return;
    const c = W.commit(); if (!c) return;
    const zones = c.filter((h) => h.label !== "Hand-off").length, hands = c.length - zones;
    S.draft = S.hand = S.result = null; render();
    alertBox("Changes committed for this session", `${[zones && plural(zones, "no-go area"), hands && plural(hands, "hand-off")].filter(Boolean).join(" and ")} kept at ${dcName(W.dc.id)}. Reset now comes back to here.`, "good");
  };
  function undo() { if (S.busy) return; const h = W.undo(); if (!h) return; if (h.reopened) alertBox("Last commit reopened", "Its changes can be undone again.", "info"); S.draft = S.result = S.hand = S.stop = null; redraw(); render(); }
  function reset() { if (S.busy) return; while (W.history.length) W.undo(); S.draft = S.result = S.hand = S.sel = S.stop = null; $("ralerts").innerHTML = ""; redraw(); render(); }

  function alertBox(title, text, kind = "bad", action) {
    const d = document.createElement("div"); d.className = "alert";
    d.innerHTML = `${badge(ci(kind === "good" ? "check" : kind === "info" ? "information" : "exclamation-mark-triangle"), kind)}<div><b>${esc(title)}</b><span>${esc(text)}</span></div>`;
    if (action) { const b = document.createElement("button"); b.className = "btn main"; b.textContent = action.label; b.onclick = () => { d.remove(); action.run(); }; d.append(b); }
    const x = document.createElement("button"); x.className = "x"; x.textContent = "×"; x.title = "Dismiss"; x.onclick = () => d.remove(); d.append(x);
    const box = $({ planning: "alerts", routing: "ralerts", service: "salerts" }[cur]);
    box.append(d); while (box.children.length > 3) box.firstChild.remove();
    if (kind !== "bad") setTimeout(() => d.remove(), 8000);
  }

  // ---- teleportation ----
  function teleport(trapped) {
    const pad = (x) => `<ellipse cx="${x}" cy="172" rx="62" ry="13" fill="#b9c9c6"/><ellipse cx="${x}" cy="169" rx="50" ry="9" fill="#e9f3ef"/>`;
    const truck = (x, c) => `<g class="${c}"><g transform="translate(${x} 140) scale(4.2)">${TRUCK("#1f5f8b")}</g></g>`;
    const beam = (x, c) => `<path class="beam ${c}" d="M${x - 34} 0h68l18 172h-104z" fill="url(#tpg)"/>`;
    const sparks = (x, c) => `<g class="${c}">${[[-38, 150], [-20, 120], [-6, 156], [10, 128], [26, 148], [40, 116], [-30, 96], [18, 92]].map(([a, y], i) => `<path class="spark" style="--d:${(i % 4) * 0.12}" d="M${x + a} ${y - 6}l1.8 4.2 4.2 1.8-4.2 1.8-1.8 4.2-1.8-4.2-4.2-1.8 4.2-1.8z" fill="#00838f"/>`).join("")}</g>`;
    const who = trapped.slice(0, 2).map((a) => `${a.r.truck} (${a.r.driver})`).join(" and "), n = trapped.length;
    $("teleport").innerHTML = `<div class="scene"><svg viewBox="0 0 520 216" aria-hidden="true"><defs><linearGradient id="tpg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7fe0dc" stop-opacity=".05"/><stop offset="1" stop-color="#4fd0cb" stop-opacity=".9"/></linearGradient></defs>
      ${pad(135)}${pad(385)}${beam(135, "b1")}${beam(385, "b2")}${truck(135, "tp-a")}${truck(385, "tp-b")}${sparks(135, "s1")}${sparks(385, "s2")}
      <g class="stamp"><rect x="150" y="66" width="220" height="62" rx="12" fill="#f6efe2" stroke="#c2351d" stroke-width="6"/><text x="260" y="110" text-anchor="middle" font-family="Arial,sans-serif" font-weight="800" font-size="36" letter-spacing="3" fill="#c2351d">DENIED</text></g></svg></div>
      <h2 id="tpTitle">Teleportation is not allowed, per union regulations</h2>
      <p>${esc(who)}${n > 2 ? ` and ${n - 2} more` : ""} ${n === 1 ? "is" : "are"} inside that area. Draw around ${n === 1 ? "it" : "them"}, or let ${n === 1 ? "it" : "them"} drive out first.</p><button class="btn main" autofocus>Drive like everyone else</button>`;
    $("teleport").querySelector("button").onclick = () => $("teleport").close();
    $("teleport").showModal();
  }

  // ---- map input ----
  function finishDraw(raw) {
    L.draw.removeAll(); S.mode = "select";
    const res = view.extent.width / view.width; let ring = simplify(raw, res * 2.5);
    if (ring.length > 3 && Math.hypot(ring[0][0] - ring[ring.length - 1][0], ring[0][1] - ring[ring.length - 1][1]) < res * 4) ring = ring.slice(0, -1);
    const area = Math.abs(ring.reduce((s, p, i) => { const q = ring[(i + 1) % ring.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
    if (ring.length < 3 || area < (res * 8) ** 2) { render(); return alertBox("That area is too small", "Hold the mouse button and draw a loop.", "info"); }
    if (W.holdsDC(ring)) { render(); return alertBox("That area covers the DC", "Every route starts there. Draw around it.", "info"); }
    const trapped = W.trapped(ring, S.day, S.t);
    if (trapped.length) { render(); return teleport(trapped); }
    S.draft = { ring, days: [S.day], pre: W.preview(ring, [S.day], S.day, S.t) };
    S.playing = false;                                             // hold the clock so the answer matches what was drawn
    body.classList.contains("panel-hidden") && $("rpanelToggle").click();
    redraw(); render(); $("rpanel").scrollTop = 0;
  }
  function bindMap() {
    let down = null, ring = null;
    view.on("pointer-down", (e) => { down = { x: e.x, y: e.y }; });
    view.on("drag", (e) => {
      if (S.mode !== "draw" && !ring) return;
      e.stopPropagation();
      if (e.action === "start") { const p = view.toMap(down || e.origin); ring = [[p.x, p.y]]; }
      if (!ring) return;
      const p = view.toMap({ x: e.x, y: e.y }); if (p) ring.push([p.x, p.y]);
      L.draw.removeAll(); L.draw.add(new Graphic({ geometry: poly(ring), symbol: { type: "simple-fill", color: [194, 53, 29, 0.16], outline: { color: "#c2351d", width: 2.5 } } }));
      if (e.action === "end") { const r = ring; ring = null; if (S.mode === "draw") finishDraw(r); else L.draw.removeAll(); }
    });
    view.on("click", async (e) => {
      if (e.button !== 0 || S.mode === "draw" || S.busy || S.draft) return;
      const res = view.extent.width / view.width, sx = (x) => (x - view.extent.xmin) / res - e.x, sy = (y) => (view.extent.ymax - y) / res - e.y;
      let best = null, bd = 24;
      for (const [id, d] of trucksDrawn) { const k = Math.hypot(sx(d.x), sy(d.y)) - (id === S.sel ? -6 : 0); if (k < bd) { bd = k; best = id; } }
      if (best) return pick(best);
      const rs = S.sel ? [W.now.get(S.sel), ...W.around(S.day)] : W.around(S.day); let stop = null; bd = 13;
      for (const r of rs) for (const s of r.stops) { const k = Math.hypot(sx(mx(s.lon)), sy(my(s.lat))); if (k < bd - 0.01) { bd = k; stop = [r, s]; } }
      if (stop) { pick(stop[0].id); S.stop = stop[1].id; selDrawn = ""; drawSelected(); return renderCard(); }
      const hit = await view.hitTest(e, { include: [L.lines] }), id = hit.results[0]?.graphic?.attributes?.id;
      pick(id || null);
    });
    addEventListener("keydown", (e) => {
      if (!S.on || document.querySelector("dialog[open]") || S.busy) return;
      const k = e.key.toLowerCase(), box = e.target.closest?.("input,select");
      if ((e.ctrlKey || e.metaKey) && k === "z") { e.preventDefault(); return undo(); }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (k === "escape") return S.mode === "draw" ? setMode("select") : S.draft ? act.dropdraft() : S.hand ? act.nohand() : S.result ? act.dropresult() : pick(null);
      if (k === " " && !e.target.closest?.("button,select")) { e.preventDefault(); return togglePlay(); }
      if (box) return;
      if (k === "v") setMode("select"); else if (k === "n") setMode("draw");
    });
  }

  // Coming back from the ArcGIS sign-in page: go straight to Routing
  let back = null; try { back = sessionStorage.getItem("bb-view"); sessionStorage.removeItem("bb-view"); } catch { /* fine */ }
  back = back || new URLSearchParams(location.search).get("view");
  renderAccount(); setupSignIn().catch(console.error);
  if (back === "routing" || back === "service") show(back, true);
  else (async () => { while (!window.BB?.view || $("boot")) await new Promise((r) => setTimeout(r, 300)); prepare().catch(console.error); window.BBService.prepare().catch(console.error); })();
})();

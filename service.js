// =====================================================================================
// Ned's Sheds & Sleds · Service view
// Did we promise something we can't deliver? Shows the service depots, how far a crew can get,
// and which customers were sold an SLA that is too fast or too slow. Rules are in service-engine.js.
// Loads the first time the Service tab is opened. Refresh puts everything back.
// =====================================================================================
(function () {
  const { Service, TIERS, MONEY, mx, my, lonOf, latOf, estimate, usd } = window.BBServiceRules;
  const CUSTOMER_SCALE = 7000000;          // customers show when zoomed in closer than this, or when their depot is selected
  const CREDITS_PER_DEPOT = 1;             // two drive-time areas at 0.5 each
  const COLOR = { over: "#c2351d", under: "#1c66b0", right: "#7d8c97", in: "#17492f" }, WORD = { over: "Oversold", under: "Undersold", right: "Right-sized" };
  const AREA = ["#2f8a5a", "#8fc7a6"], WASH = [0.36, 0.34];                                        // 2-hour, 4-hour
  const $ = (id) => document.getElementById(id), SR = { wkid: 3857 };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (v) => Math.round(v).toLocaleString("en-US");
  const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many || one + "s"}`;
  const ci = (name) => `<calcite-icon icon="${name}" scale="s"></calcite-icon>`;
  const uri = (svg) => "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  const COOKIE = (() => { const p = []; for (let i = 0; i < 180; i++) { const a = i / 90 * Math.PI, d = 45 + 4 * Math.cos(9 * a); p.push(`${(50 + d * Math.cos(a)).toFixed(1)} ${(50 + d * Math.sin(a)).toFixed(1)}`); } return `M${p.join("L")}Z`; })();
  const badge = (inner, kind) => `<span class="badge ${kind}"><svg viewBox="0 0 100 100" aria-hidden="true"><path d="${COOKIE}"/></svg><b>${inner}</b></span>`;
  const short = (d) => d.name.replace(" Distribution Center", " DC").replace(" Super Hub", " SH");
  // One symbol for every service depot: a wrench in a green circle. New ones have a blue sled's color.
  const PIN = (c) => `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><circle cx="32" cy="32" r="27" fill="${c}" stroke="#f3f8fa" stroke-width="4.5"/><path transform="translate(9.500 10) scale(1.850)" d="M20.500 5.200a6 6 0 0 0-7.900 7.200l-8.200 8.200a2.400 2.400 0 0 0 3.400 3.400l8.200-8.200a6 6 0 0 0 7.200-7.900l-3.600 3.600-3.100-.8-.8-3.100z" fill="#f3f8fa"/></svg>`.replace(/(\d\.\d*?)0+(?=\D)/g, "$1");
  const CREW = PIN("#1d5c3d"), CREW_NEW = PIN("#23679b");

  let M = null, view = null, L = null, Graphic, Extent, prepared = null, starting = null, areaUrl = null, driveMode;
  const S = { mode: "select", depot: null, customer: null, quote: null, account: null, list: "depots", busy: false };
  const acct = () => (S.account === null ? null : M.accounts[S.account]);
  const on = () => document.body.classList.contains("service");

  // ---- data ----
  const loadScript = (src) => new Promise((ok, no) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => no(new Error(`${src} didn't load`)); document.head.append(s); });
  const prepare = () => (prepared = prepared || (async () => {
    try {
      await Promise.all([loadScript("service/areas.js"), loadScript("service/customers.js")]);
      M = new Service(window.BB_SLA, window.BB_AREAS);
      try { const kept = sessionStorage.getItem("bb-service"); sessionStorage.removeItem("bb-service"); if (kept) M.unpack(JSON.parse(kept)); } catch (e) { console.warn(e); }      // only set while signing in
      follow(true); render();
    } catch (e) { console.error(e); if ($("sboot")) $("sbootMsg").textContent = "The Service view couldn't start: " + e.message; throw e; }
  })());
  // A DC or super hub that Planning closed or moved takes its crew with it, once the plan is committed
  function follow(quiet) {
    if (!M || !window.BBPlan) return;
    const gone = new Map();
    for (const d of M.depots.values()) if (d.kind !== "NEW") { const l = window.BBPlan.origin.get(d.id); if (!l || l.closed) gone.set(d.id, "closed"); else if (Math.abs(l.lat - d.lat) + Math.abs(l.lon - d.lon) > 0.01) gone.set(d.id, "moved"); }
    const fresh = [...gone.keys()].filter((id) => !M.gone.has(id)); if (!fresh.length && gone.size === M.gone.size) return;
    M.follow(gone); if (S.depot && !M.isOpen(S.depot)) S.depot = null;
    redraw(); render();
    if (fresh.length && !quiet) waiting.push(fresh);
    if (on()) tellGone();
  }
  const waiting = [];
  function tellGone() {
    for (const ids of waiting.splice(0)) alertBox(ids.length === 1 ? `${short(M.depots.get(ids[0]))} no longer has a crew` : `${ids.length} depots no longer have crews`, ids.length === 1 && M.gone.get(ids[0]) === "moved" ? "Planning moved the building. Add a service depot at the new spot to cover it again." : "Planning closed or moved the building, so its service crew went with it.", "bad");
  }
  addEventListener("bb-plan", () => follow(false));

  // ---- map ----
  async function start(at) {
    for (let i = 0; !window.$arcgis?.import && i < 300; i++) await new Promise((r) => setTimeout(r, 100));
    const [Map_, GraphicsLayer, G, Ex, Basemap, reactiveUtils] = await $arcgis.import(["@arcgis/core/Map.js", "@arcgis/core/layers/GraphicsLayer.js", "@arcgis/core/Graphic.js", "@arcgis/core/geometry/Extent.js", "@arcgis/core/Basemap.js", "@arcgis/core/core/reactiveUtils.js"]);
    Graphic = G; Extent = Ex; L = {};
    // Every depot's area is drawn solid and the whole layer is faded once, so overlaps read as one area
    for (const k of ["far", "near", "edge", "risk", "links", "people", "depots", "ring", "pin"]) L[k] = new GraphicsLayer();
    L.near.effect = `opacity(${WASH[0] * 100}%)`; L.far.effect = `opacity(${WASH[1] * 100}%)`;
    const map = new Map_({ layers: Object.values(L) });
    if (new URLSearchParams(location.search).get("basemap") !== "none") { const b = Basemap.fromId("gray-vector"); map.basemap = b; b.load().then(() => b.baseLayers.forEach((l) => { l.effect = "brightness(97%) contrast(106%)"; })).catch(console.error); }
    await customElements.whenDefined("arcgis-map");
    const el = $("smap"); el.spatialReference = SR; el.map = map;
    el.extent = at ? at.extent : new Extent({ xmin: mx(-125), xmax: mx(-66.5), ymin: my(24), ymax: my(50), spatialReference: SR });
    await el.viewOnReady();
    view = el.view; view.constraints = { rotationEnabled: false, minZoom: 3 }; view.popupEnabled = false; view.background = { color: "#dfe7ec" };
    reactiveUtils.watch(() => view.scale <= CUSTOMER_SCALE, () => people());
    bindMap(); redraw(); $("sboot").remove();
  }
  async function open(at) {
    await (starting = starting || start(at));
    if (at) await view.goTo({ center: at.center, scale: at.scale }, { animate: false });
    follow(false); redraw(); render(); tellGone();
  }
  const pt = (x, y) => ({ type: "point", x, y, spatialReference: SR });
  const poly = (a) => ({ type: "polygon", rings: a.rings, spatialReference: SR });
  const icon = (d, px) => ({ type: "picture-marker", url: uri(d.kind === "NEW" ? CREW_NEW : CREW), width: px + "px", height: px + "px" });
  const dot = (kind, px, line = 1.2) => ({ type: "simple-marker", style: "circle", size: px + "px", color: COLOR[kind], outline: { color: "#f3f8fa", width: line } });
  function redraw() {
    if (!L || !M) return;
    for (const k of ["far", "near", "edge", "risk", "depots", "ring", "pin", "links"]) L[k].removeAll();
    const sel = S.depot && M.depots.get(S.depot), list = M.open(), now = M.now;
    const who = acct();
    if (who) {                                                     // one account: only the area that keeps its promise, from every depot
      for (const d of list) L.near.add(new Graphic({ geometry: poly(d.areas[who.sla]), symbol: fill(AREA[0]) }));
      if (sel) L.edge.add(new Graphic({ geometry: poly(sel.areas[who.sla]), symbol: edge("#1d5c3d", 2) }));
    } else for (const d of sel ? [sel] : list) { L.near.add(new Graphic({ geometry: poly(d.areas[0]), symbol: fill(AREA[0]) })); L.far.add(new Graphic({ geometry: poly(d.areas[1]), symbol: fill(AREA[1]) })); }
    if (sel && !who) L.edge.addMany([new Graphic({ geometry: poly(sel.areas[1]), symbol: edge("#5fa67d", 1.5) }), new Graphic({ geometry: poly(sel.areas[0]), symbol: edge("#1d5c3d", 2) })]);
    // Zoomed out, the red bubble is the story: dollars of credits at risk
    const c = S.customer !== null && now.rows[S.customer], quiet = sel || c || S.quote || who;
    if (!quiet) for (const d of list) { const v = now.by.get(d.id).credits; if (v > 20000) L.risk.add(new Graphic({ geometry: pt(d.x, d.y), symbol: { type: "simple-marker", style: "circle", size: `${Math.min(60, 12 + Math.sqrt(v / 1000) * 2.6)}px`, color: [194, 53, 29, 0.28], outline: { color: [194, 53, 29, 0.85], width: 1.3 } } })); }
    for (const d of list) L.depots.add(new Graphic({ geometry: pt(d.x, d.y), attributes: { id: d.id }, symbol: icon(d, sel?.id === d.id ? 34 : 22), visible: true }));
    if (c) {
      const gap = M.partGap(c.c), link = (d, style, color) => L.links.add(new Graphic({ geometry: { type: "polyline", paths: [[[c.c.x, c.c.y], [d.x, d.y]]], spatialReference: SR }, symbol: { type: "simple-line", color, width: 2.6, style, cap: "round" } }));
      if (gap) link(gap, "short-dash", "#7d8c97"); if (c.d) link(c.d, "solid", COLOR[c.status]);
      L.ring.add(new Graphic({ geometry: pt(c.c.x, c.c.y), symbol: { type: "simple-marker", style: "circle", size: "24px", color: [0, 0, 0, 0], outline: { color: "#1c2730", width: 2.4 } } }));
    }
    if (S.quote) L.pin.add(new Graphic({ geometry: pt(mx(S.quote.lon), my(S.quote.lat)), symbol: { type: "picture-marker", yoffset: "17px", width: "34px", height: "34px", url: uri(`<svg xmlns="http://www.w3.org/2000/svg" width="68" height="68" viewBox="0 0 34 34"><path d="M17 32C9 22 5.500 18 5.500 12.500a11.500 11.500 0 0 1 23 0C28.500 18 25 22 17 32z" fill="#1c2730" stroke="#f3f8fa" stroke-width="2"/><circle cx="17" cy="12.500" r="4.500" fill="#f3f8fa"/></svg>`.replace(/\.500/g, ".5")) } }));
    people();
  }
  const fill = (color) => ({ type: "simple-fill", color, outline: { color, width: 0.5 } }), edge = (color, width) => ({ type: "simple-fill", color: [0, 0, 0, 0], outline: { color, width } });
  const seen = () => { if (!view) return []; const r = M.now.rows; if (S.account !== null) return r.filter((x) => x.c.acct === S.account); if (S.depot) return r.filter((x) => x.d?.id === S.depot); if (S.customer !== null) return view.scale <= CUSTOMER_SCALE ? r : [r[S.customer]]; return view.scale <= CUSTOMER_SCALE ? r : []; };
  function people() {
    if (!L || !M) return;
    L.people.removeAll();
    const order = { right: 0, under: 1, over: 2 };                 // problems draw on top
    L.people.addMany(seen().slice().sort((a, b) => order[a.status] - order[b.status]).map((r) => new Graphic({ geometry: pt(r.c.x, r.c.y), attributes: { i: r.c.i }, symbol: S.account === null ? dot(r.status, r.status === "right" ? 8 : 11) : dot(r.status === "over" ? "over" : "in", r.status === "over" ? 10 : 8) })));
    L.risk.visible = view.scale > CUSTOMER_SCALE;
  }

  // ---- live drive-time areas ----
  const spot = (lon, lat) => `${lon.toFixed(3)},${lat.toFixed(3)}`;
  const kept = () => { try { return JSON.parse(localStorage.getItem("bb-areas-generalized")) || {}; } catch { return {}; } };
  async function liveAreas(lon, lat) {
    const have = kept()[spot(lon, lat)]; if (have) return have;     // the same spot is never paid for twice
    const A = window.BBAuth;
    if (!areaUrl) {
      const me = await A.post(A.portalUrl + "/sharing/rest/portals/self", {});
      const u = me.helperServices?.serviceArea?.url; if (!u) throw new Error("This ArcGIS organization has no drive-time service");
      areaUrl = u.replace(/\/+$/, "").replace(/\/solveServiceArea$/i, "");
      try { const r = me.helperServices.route.url.replace(/\/+$/, ""); driveMode = (await A.post(r + "/retrieveTravelModes", {})).supportedTravelModes?.find((m) => m.name === "Driving Time"); } catch (e) { console.warn("Using the service's own travel mode", e); }
    }
    // Generalized detail level: uses the road hierarchy. The travel mode overrides the request, so it is set in both.
    const j = await A.post(areaUrl + "/solveServiceArea", {
      facilities: JSON.stringify({ features: [{ geometry: { x: lon, y: lat, spatialReference: { wkid: 4326 } }, attributes: { Name: "depot" } }] }),
      ...(driveMode ? { travelMode: JSON.stringify({ ...driveMode, useHierarchy: true }) } : {}), useHierarchy: "true", defaultBreaks: TIERS.slice(0, 2).map((t) => t.drive).join(","), travelDirection: "esriNATravelDirectionFromFacility",
      outputPolygons: "esriNAOutputPolygonSimplified", overlapPolygons: "true", splitPolygonsAtBreaks: "false", returnFacilities: "false", outputGeometryPrecision: 300, outputGeometryPrecisionUnits: "esriMeters", outSR: 102100
    });
    const f = (j.saPolygons?.features || []).filter((x) => x.geometry?.rings?.length);
    const pick = (b) => f.find((x) => Number(x.attributes?.ToBreak) === b)?.geometry.rings.map((r) => r.map(([x, y]) => [Math.round(x), Math.round(y)]));
    const areas = TIERS.slice(0, 2).map((t) => pick(t.drive));
    if (areas.some((a) => !a)) throw new Error("No roads were found close enough to that spot");
    try { const all = kept(), k = Object.keys(all); while (k.length > 11) delete all[k.shift()]; all[spot(lon, lat)] = areas; localStorage.setItem("bb-areas-generalized", JSON.stringify(all)); } catch (e) { console.warn("Not saved", e); }
    return areas;
  }
  // Named for the town with the most customers close by
  function nameFor(lon, lat) {
    let b = null, m = 45; const near = new Map();
    for (const c of M.customers) { const d = window.BBServiceRules.miles(c, { lon, lat }); if (d < m) { m = d; b = c; } if (d < 18) near.set(c.place, (near.get(c.place) || 0) + 1); }
    if (near.size) b = { place: [...near].sort((x, y) => y[1] - x[1])[0][0] };
    const base = b ? `${b.place.split(",")[0]} depot` : `New depot ${M.count + 1}`, used = new Set([...M.depots.values()].map((d) => d.name));
    let n = base, k = 2; while (used.has(n)) n = `${base} ${k++}`; return n;
  }
  async function addAt(lon, lat, rough) {
    if (S.busy) return;
    if (!rough && !window.BBAuth.ok && !kept()[spot(lon, lat)]) {
      setMode("select");
      return alertBox("Sign in for real drive times", `Drive-time areas come from ArcGIS and cost about ${CREDITS_PER_DEPOT} credit. Without signing in, you can use a rough estimate.`, "info", [{ label: "Sign in", run: () => window.BBAuth.signIn() }, { label: "Use estimate", run: () => addAt(lon, lat, true) }]);
    }
    let areas, est = !!rough; S.busy = true; S.mode = "select"; render();
    try { areas = rough ? estimate(lon, lat) : await liveAreas(lon, lat); }
    catch (e) { console.error(e); S.busy = false; render(); return alertBox("The depot wasn't added", `${e.message}.`, "bad", [{ label: "Use estimate", run: () => addAt(lon, lat, true) }]); }
    S.busy = false;
    const was = acct() && M.account(S.account), r = M.add(lon, lat, nameFor(lon, lat), areas, est);
    S.depot = r.id; S.customer = S.quote = null; changed(); $("spanel").scrollTop = 0;
    fitDepot(M.depots.get(r.id));
    if (was) moved(`${M.depots.get(r.id).name} added`, was);
  }
  function go(xmin, ymin, xmax, ymax, share, least) {
    if (!view) return; const px = Math.max(least, (xmax - xmin) * share), py = Math.max(least, (ymax - ymin) * share);
    view.goTo(new Extent({ xmin: xmin - px, ymin: ymin - py, xmax: xmax + px, ymax: ymax + py, spatialReference: SR }), { duration: 700 }).catch(() => {});
  }
  function fitDepot(d) {
    const b = d.areas[acct()?.sla ?? 1].box; go(b[0], b[1], b[2], b[3], acct()?.sla === 0 ? 0.5 : 0.06, 0);
  }
  // How a change moved the account on screen, and what it did to everyone
  function moved(title, was, acts) {
    const a = acct(), now = M.account(S.account), d = now.within - was.within, p = (v) => `${Math.round(v)}%`;
    alertBox(title, d ? `${a.name} goes from ${p(was.pct)} to ${p(now.pct)} within its SLA, ${plural(Math.abs(d), d > 0 ? "more location" : "location fewer", d > 0 ? "more locations" : "locations fewer")}.` : `${a.name} stays at ${p(now.pct)} within its SLA.`, d < 0 ? "bad" : "good", acts);
  }

  // ---- actions ----
  function changed() { redraw(); render(); }
  function setMode(m) { S.mode = m; if (m !== "select") { S.depot = S.customer = null; if (m === "add") S.quote = null; } changed(); }
  function pickDepot(id, fit) { S.depot = id; S.customer = S.quote = null; changed(); $("spanel").scrollTop = 0; if (fit && id) fitDepot(M.depots.get(id)); }
  function pickCustomer(i) { S.customer = i; S.depot = S.quote = null; changed(); $("spanel").scrollTop = 0; }
  function pickAccount(a) {
    S.account = S.account === a ? null : a; S.depot = S.customer = S.quote = null; S.mode = "select"; S.list = S.account === null ? "accounts" : "depots"; changed(); $("spanel").scrollTop = 0;
    if (S.account !== null) go(mx(-125), my(24), mx(-66.5), my(50), 0, 0);
  }
  function clear() { S.depot = S.customer = S.quote = null; changed(); }
  function undo() { if (S.busy) return; const r = M.undo(); if (!r) return; if (r.reopened) alertBox("Last commit reopened", "Its changes can be undone again.", "info"); if (S.depot && !M.isOpen(S.depot)) S.depot = null; if (S.quote) S.quote = M.quote(S.quote.lon, S.quote.lat); changed(); }
  function reset() { if (S.busy) return; M.reset(); S.depot = S.customer = S.quote = null; $("salerts").innerHTML = ""; changed(); }   // the account on screen stays
  $("scommit").onclick = () => { if (S.busy) return; const n = M?.commit(); if (!n) return; changed(); alertBox("Changes committed for this session", `${plural(n, "change")} kept. Reset now comes back to here.`, "good"); };
  function removeDepot(id) {
    const was = acct() && M.account(S.account), d = M.depots.get(id), r = M.remove(id); S.depot = null; changed(); $("spanel").scrollTop = 0;
    if (was) return moved(`${short(d)} crew removed`, was, [{ label: "Undo", run: undo }]);
    const hurt = r.after.t.over - r.before.t.over, more = r.after.t.credits - r.before.t.credits;
    alertBox(`${short(d)} crew removed`, hurt > 0 ? `${plural(hurt, "more customer")} can't get the SLA they bought. Credits at risk go up ${usd(more)}.` : `Other depots cover its customers, so no promise breaks. Saves ${usd(MONEY.depot)} a year.`, hurt > 0 ? "bad" : "good", [{ label: "Undo", run: undo }]);
  }
  const act = {
    x: clear, removedepot: () => removeDepot(S.depot), zoom: () => fitDepot(M.depots.get(S.depot)),
    fixover: () => { M.setSla(M.now.rows.filter((r) => r.d?.id === S.depot && r.status === "over" && r.c.acct === null).map((r) => r.c), null); changed(); },
    fixunder: () => { M.setSla(M.now.rows.filter((r) => r.d?.id === S.depot && r.status === "under").map((r) => r.c), null); changed(); }
  };
  document.querySelector("#service").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b || !M || S.busy || b.closest("#salerts")) return; const d = b.dataset;
    if (d.mode) return setMode(d.mode);
    if (d.do) return d.do === "undo" ? undo() : reset();
    if (d.act) return act[d.act]?.();
    if (d.back) { M.restore(d.back); S.depot = d.back; return changed(); }
    if (d.acct !== undefined) return pickAccount(d.acct === "" ? null : +d.acct);
    if (d.depot) return pickDepot(d.depot, true);
    if (d.cust) { pickCustomer(+d.cust); const r = M.now.rows[+d.cust], pts = [r.c, r.d, M.partGap(r.c)].filter(Boolean); const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y); return go(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), 0.35, 40000); }
    if (d.tier) { const c = M.customers[S.customer], t = +d.tier; if (t !== M.slaOf(c)) M.setSla([c], t); return changed(); }
    if (d.stock) { const [id, p] = d.stock.split("|"); M.setStock(id, +p, true); return changed(); }
    if (d.list) { S.list = d.list; render(); }
  });

  // ---- panel ----
  const setHTML = (el, h) => { if (el.__h !== h) { el.innerHTML = h; el.__h = h; } };
  const was = (a, b, f) => (Math.abs(a - b) < 0.05 ? "" : `<small>was ${f(a)}</small>`);
  const place = (n) => TIERS[n].name;
  function render() {
    if (!M) return;
    const t = M.now.t, w = M.was.t, pct = (v) => `${Math.round(v)}%`, net = t.net - w.net;
    document.querySelectorAll("#stools [data-mode]").forEach((b) => b.classList.toggle("on", b.dataset.mode === S.mode));
    document.querySelector('#stools [data-do="undo"]').disabled = S.busy || !(M.history.length || M.commits.length);
    document.querySelector('#stools [data-do="reset"]').disabled = $("scommit").disabled = S.busy || !M.dirty;
    setHTML($("sguide"), S.busy ? "Getting the real drive times" : S.mode === "add" ? "Click where the new service depot should go" : S.mode === "quote" && !S.quote ? "Click where the customer is" : "");
    if (acct()) setHTML($("simpact"), accountPanel(t, w, net));
    else setHTML($("simpact"), `<div class="head"><h2>Service promises</h2><span>Since your last commit</span></div>
      <div class="nums"><div class="${t.credits > w.credits + 1 ? "bad" : t.credits < w.credits - 1 ? "fine" : ""}"><b>${usd(t.credits)}</b><span>Credits at risk a year</span>${was(w.credits, t.credits, usd)}</div>
      <div class="${t.missed < w.missed - 1 ? "fine" : ""}"><b>${usd(t.missed)}</b><span>Missed revenue a year</span>${was(w.missed, t.missed, usd)}</div>
      <div><b>${num(t.depots)}</b><span>Service depots, ${usd(t.cost)} a year</span>${was(w.depots, t.depots, num)}</div>
      <div class="${net > 500 ? "up" : net < -500 ? "down" : ""}"><b>${Math.abs(net) < 500 ? "$0" : `${net < 0 ? "−" : "+"}${usd(net)}`}</b><span>Yearly gain after crew costs</span></div></div>
      <div class="split" role="img" aria-label="${pct(100 * t.over / t.customers)} oversold, ${pct(100 * t.under / t.customers)} undersold, ${pct(t.rightPct)} right-sized">${["over", "under", "right"].map((k) => `<i class="c-${k}" style="flex:${t[k]}"></i>`).join("")}</div>
      <div class="splitkey"><span>Oversold <b>${num(t.over)}</b></span><span>Undersold <b>${num(t.under)}</b></span><span>Right-sized <b>${pct(t.rightPct)}</b></span></div>`);
    renderCard(); renderLists();
    const rough = M.open().some((d) => d.est);
    const who = acct();
    if (who) setHTML($("skey"), `<div><span class="area" style="background:#2f8a5acc"></span>Reachable in ${TIERS[who.sla].hours} hours</div><div><span class="d c-in"></span>Within SLA</div><div><span class="d c-over"></span>Outside SLA</div>${rough ? `<div class="rough">Some areas are estimates</div>` : ""}`);
    else setHTML($("skey"), `<div><span class="area" style="background:#2f8a5acc"></span>Can promise 2 hours</div><div><span class="area" style="background:#8fc7a6aa"></span>Can promise 4 hours</div>
      <div><span class="d c-over"></span>Oversold customer</div><div><span class="d c-under"></span>Undersold customer</div><div><span class="d c-right"></span>Right-sized customer</div><div><span class="bub"></span>Credits at risk</div>${rough ? `<div class="rough">Some areas are estimates</div>` : ""}`);
  }
  // One national account, with what the plan does to everyone else underneath
  function accountPanel(t, w, net) {
    const a = acct(), n = M.account(S.account), o = M.account(S.account, M.was, M.base), pct = (v) => `${Math.round(v)}%`, up = n.within - o.within;
    const why = [n.far && `${num(n.far)} too far from a depot`, n.part && `${num(n.part)} waiting on a part`].filter(Boolean).join(", ");
    return `<div class="head"><h2>${esc(a.name)}</h2><button class="x" data-acct="" title="Show all customers (Esc)">×</button></div>
      <p class="acctsub">${esc(a.what)}. ${place(a.sla)} SLA at all ${num(n.n)} locations.</p>
      <div class="bigpct"><b>${pct(n.pct)}</b><div>within SLA${up ? `<small class="${up > 0 ? "good" : "worse"}">was ${pct(o.pct)}</small>` : ""}</div></div>
      <div class="split" role="img" aria-label="${pct(n.pct)} within the SLA"><i class="c-in" style="flex:${n.within}"></i><i class="c-over" style="flex:${n.outside}"></i></div>
      <div class="nums"><div class="${up > 0 ? "fine" : ""}"><b>${num(n.within)}</b><span>Within SLA</span>${was(o.within, n.within, num)}</div><div class="${up < 0 ? "bad" : ""}"><b>${num(n.outside)}</b><span>Outside SLA</span>${was(o.outside, n.outside, num)}</div></div>
      ${why ? `<p class="acctsub">${why[0].toUpperCase() + why.slice(1)}. ${usd(n.credits)} a year in credits at risk.</p>` : ""}
      <div class="everyone"><b>All customers</b><span>Credits at risk ${usd(t.credits)}${Math.abs(t.credits - w.credits) > 500 ? `, was ${usd(w.credits)}` : ""}</span><em class="${net > 500 ? "good" : net < -500 ? "worse" : ""}">${Math.abs(net) < 500 ? "" : `${net < 0 ? "−" : "+"}${usd(net)} a year`}</em></div>`;
  }
  function renderCard() {
    const el = $("scard"), h = S.depot ? depotCard(M.depots.get(S.depot)) : S.customer !== null ? customerCard(M.now.rows[S.customer]) : S.quote ? quoteCard(S.quote) : ""; el.hidden = !h; setHTML(el, h);
  }
  const X = `<button class="x" data-act="x" title="Close (Esc)">×</button>`;
  function depotCard(d) {
    const b = M.now.by.get(d.id), v = M.worth(d.id), rows = M.now.rows.filter((r) => r.d?.id === d.id && r.status !== "right").sort((a, z) => z.credits - a.credits || z.missed - a.missed);
    const total = v.avoided + v.opens, a = acct(), here = a && (M.account(S.account).by.get(d.id) || { n: 0, outside: 0 }), loose = rows.filter((r) => r.c.acct === null && r.status === "over").length;
    const show = a ? rows.filter((r) => r.c.acct === S.account) : rows;
    return `<div class="cardtop">${badge(ci("wrench"), "good")}<div><h2>${esc(short(d))}</h2><p>${d.kind === "NEW" ? "New service depot" : d.kind === "DC" ? "Crew at a distribution center" : "Crew at a super hub"}${d.est ? ", estimated areas" : ""}</p></div>${X}</div>
      ${a ? `<p class="why ${here.outside * 2 > here.n ? "over" : "in"}"><b>${esc(a.name)}:</b> ${here.n ? `${num(here.n - here.outside)} of the ${plural(here.n, "location")} it serves ${here.n - here.outside === 1 ? "is" : "are"} within the SLA.` : "this depot isn't the fastest for any of its locations."}</p>` : ""}
      <div class="tiles"><div><span>In its 2-hour area</span><b>${num(d.inA[0])}</b><small>customers, 90 min drive</small></div><div><span>In its 4-hour area</span><b>${num(d.inA[1])}</b><small>customers, 3 h 30 min drive</small></div>
      <div class="${b.credits ? "hot" : ""}"><span>Credits at risk</span><b>${usd(b.credits)}</b><small>${plural(b.over, "oversold", "oversold")}</small></div><div class="${b.missed ? "cool" : ""}"><span>Missed revenue</span><b>${usd(b.missed)}</b><small>${plural(b.under, "undersold", "undersold")}</small></div></div>
      <div class="pays ${v.pays ? "" : "no"}"><b>${!v.pays ? "Doesn't pay for itself" : v.avoided >= v.cost ? "Pays for itself" : "Pays for itself if you sell the upgrades"}</b><span>${total < 500 ? "Other depots already cover everyone it can reach." : `Worth ${usd(total)} a year: ${usd(v.avoided)} in credits avoided and ${usd(v.opens)} in faster SLAs it lets us sell.`} The crew costs ${usd(v.cost)}.</span></div>
      <p class="lines" style="margin-top:10px">It is the fastest depot for ${plural(b.served, "customer")}.</p>
      <h3>Parts on hand</h3><div class="partrow">${M.parts.map((p, i) => (M.has(d.id, i) ? `<div>${p}<small>In stock</small></div>` : `<button data-stock="${d.id}|${i}" title="Keeps this part here for ${usd(MONEY.part)} a year">${p}<small>Out. Stock it</small></button>`)).join("")}</div>
      <div class="acts">${loose && !a ? `<button class="btn" data-act="fixover" title="Moves each one to the fastest SLA we can keep">Fix ${num(loose)} oversold</button>` : ""}${b.under && !a ? `<button class="btn" data-act="fixunder" title="Moves each one to the fastest SLA we can keep">Upgrade ${num(b.under)} undersold</button>` : ""}<button class="btn warn" data-act="removedepot" title="Takes the crew away. The building keeps shipping.">Remove depot</button></div>
      ${show.length ? `<h3>${a ? "Outside the SLA here" : "Biggest problems here"}</h3><div class="group">${show.slice(0, 6).map(fixRow).join("")}</div>` : ""}`;
  }
  const fixRow = (r) => `<button class="fix" data-cust="${r.c.i}"><i class="c-${r.status}"></i><div><b>${esc(r.c.name)}</b><small>Has ${place(r.sla)}, could be ${place(r.can)}</small></div><em>${usd(r.credits || r.missed)}</em></button>`;
  function customerCard(r) {
    const c = r.c, gap = M.partGap(c), type = window.BB_CUST?.types[c.type] || "Customer", at = r.d ? `${short(r.d)} is ${num(r.d.mi[c.i])} miles away in a straight line` : "No depot has that part";
    const nat = c.acct === null ? null : M.accounts[c.acct], word = nat ? (r.status === "over" ? "Outside SLA" : "Within SLA") : WORD[r.status];
    const why = r.status === "over" ? `We promised ${TIERS[r.sla].hours} hours but can only do ${TIERS[r.can].hours}. ${gap ? `${esc(short(gap))} is closer but is out of the ${M.parts[c.part].toLowerCase()}, so the crew comes from ${esc(r.d ? short(r.d) : "nowhere")}.` : `${esc(at)}.`}` : r.status === "under" ? `They bought ${TIERS[r.sla].hours}-hour service, and we can reach them in ${TIERS[r.can].hours}. ${esc(at)}.` : `The promise fits. ${esc(at)}.`;
    return `<div class="cardtop">${badge(ci(r.status === "over" ? "exclamation-mark-triangle" : r.status === "under" ? "arrow-up" : "check"), r.status === "over" ? "bad" : r.status === "under" ? "under" : "good")}<div><h2>${esc(c.name)}</h2><p>${nat ? "Location" : type} in ${esc(c.place)}</p>${nat ? `<p>Part of <button class="link" data-acct="${c.acct}" ${S.account === c.acct ? "disabled" : ""}>${esc(nat.name)}</button></p>` : ""}</div>${X}</div>
      <p class="why ${r.status}"><b>${word}.</b> ${why}</p>
      ${nat ? `<p class="lines" style="margin-top:10px">The ${place(nat.sla)} SLA is one contract for every ${esc(nat.name)} location.</p>` : `<h3>Their SLA</h3><div class="tiers">${TIERS.map((t, i) => `<button data-tier="${i}" class="${i === r.sla ? "on" : ""} ${i < r.can ? "no" : ""}">${t.name}<small>${i < r.can ? "Can't keep" : `${usd(M.fee(c, i))} a year`}</small></button>`).join("")}</div>`}
      ${gap ? `<div class="acts"><button class="btn main" data-stock="${gap.id}|${c.part}">Stock the ${M.parts[c.part].toLowerCase()} at ${esc(short(gap))}</button></div>` : ""}
      <dl><dt>${r.status === "under" ? "Missed revenue" : "Credits at risk"}</dt><dd>${usd(r.status === "under" ? r.missed : r.credits)} a year</dd><dt>Covers</dt><dd>${plural(c.units, c.part < 2 ? "sled" : "shed")}</dd><dt>Part they need most</dt><dd>${M.parts[c.part]}</dd><dt>Served from</dt><dd>${r.d ? `<button class="link" data-depot="${r.d.id}">${esc(short(r.d))}</button>` : "None"}</dd><dt>Contact</dt><dd>${esc(c.contact)}</dd></dl>`;
  }
  function quoteCard(q) {
    const slow = q.parts.filter((p) => p.can > q.can);
    return `<div class="cardtop">${badge(ci("question"), "info")}<div><h2>What can we promise here?</h2><p>${q.best ? `${esc(short(q.best.d))} is the fastest depot, ${num(q.best.mi)} miles in a straight line` : "No service depots"}</p></div>${X}</div>
      <ul class="safe">${TIERS.map((t, i) => `<li class="${i < q.can ? "no" : ""}">${ci(i < q.can ? "x" : "check")}${t.name}<span>${i < q.can ? "Don't sell" : "Safe to sell"}</span></li>`).join("")}</ul>
      ${slow.length ? `<p class="why"><b>Check the part first.</b> ${slow.map((p) => `${p.name}: ${place(p.can)} at best`).join(". ")}. The closest depot is out.</p>` : ""}
      <p class="lines" style="margin-top:12px">Click another spot to check it, or press Esc.</p>`;
  }
  function renderLists() {
    document.querySelectorAll("#slists .subtabs button").forEach((b) => b.classList.toggle("on", b.dataset.list === S.list));
    const n = M.history.length; $("scount").textContent = n ? `(${n})` : ""; $("depots").hidden = S.list !== "depots"; $("accounts").hidden = S.list !== "accounts"; $("slog").hidden = S.list !== "log";
    setHTML($("accounts"), M.accounts.map((a, i) => { const x = M.account(i), o = M.account(i, M.was, M.base), d = Math.round(x.pct) - Math.round(o.pct); return `<button class="acct ${i === S.account ? "sel" : ""}" data-acct="${i}"><b>${esc(a.name)}</b><em>${Math.round(x.pct)}%${d ? `<small class="${d > 0 ? "good" : "worse"}">${d > 0 ? "+" : "−"}${Math.abs(d)}</small>` : ""}</em><span>${place(a.sla)} SLA, ${num(x.n)} locations</span><span class="${x.outside ? "hot" : ""}">${num(x.outside)} outside</span><i><i class="c-in" style="flex:${x.within}"></i><i class="c-over" style="flex:${x.outside}"></i></i></button>`; }).join(""));
    const mine = S.account !== null && M.account(S.account).by;
    const rows = M.open().map((d) => ({ d, b: M.now.by.get(d.id) })).sort((a, z) => z.b.credits - a.b.credits || z.b.missed - a.b.missed), off = [...M.depots.values()].filter((d) => M.state.removed.has(d.id) && !M.gone.has(d.id));
    const gone = off.map((d) => `<button class="depot off" data-back="${d.id}"><b>${esc(short(d))}</b><em>Add back</em><span>Crew removed in this plan</span><span></span></button>`).join("");
    if (mine) setHTML($("depots"), rows.filter(({ d }) => mine.has(d.id)).map(({ d }) => ({ d, b: mine.get(d.id) })).sort((x, y) => y.b.outside - x.b.outside || y.b.n - x.b.n).map(({ d, b }) => `<button class="depot ${d.id === S.depot ? "sel" : ""}" data-depot="${d.id}"><b>${esc(short(d))}</b><em class="${b.outside ? "hot" : ""}">${num(b.outside)}</em><span>${plural(b.n, "location")} served</span><span>outside SLA</span></button>`).join("") + gone);
    else setHTML($("depots"), rows.map(({ d, b }) => `<button class="depot ${d.id === S.depot ? "sel" : ""}" data-depot="${d.id}"><b>${esc(short(d))}</b><em class="${b.credits > 1000 ? "hot" : ""}">${usd(b.credits)}</em><span>${plural(b.served, "customer")}, ${num(b.over)} oversold</span><span>credits at risk</span></button>`).join("") + gone);
    setHTML($("slog"), M.state.log.length ? M.state.log.map((l) => `<li class="${l.commit ? "commit" : ""}"><b>${esc(l.label)}</b><small>${esc(l.note)}</small></li>`).join("") : `<li>No changes yet<small>Add or remove a depot, change an SLA, or stock a part.</small></li>`);
  }
  function alertBox(title, text, kind = "bad", acts = []) {
    const d = document.createElement("div"); d.className = "alert";
    d.innerHTML = `${badge(ci(kind === "good" ? "check" : kind === "info" ? "information" : "exclamation-mark-triangle"), kind)}<div><b>${esc(title)}</b><span>${esc(text)}</span></div>`;
    acts.forEach((a, i) => { const b = document.createElement("button"); b.className = `btn${i ? "" : " main"}`; b.textContent = a.label; b.onclick = () => { d.remove(); a.run(); }; d.append(b); });
    const x = document.createElement("button"); x.className = "x"; x.textContent = "×"; x.title = "Dismiss"; x.onclick = () => d.remove(); d.append(x);
    const box = $("salerts"); box.append(d); while (box.children.length > 2) box.firstChild.remove();
    if (kind !== "bad" && !acts.length) setTimeout(() => d.remove(), 8000);
  }

  // ---- map input ----
  function bindMap() {
    view.on("click", (e) => {
      if (e.button !== 0 || S.busy) return;
      const lon = lonOf(e.mapPoint.x), lat = latOf(e.mapPoint.y);
      if (S.mode === "add") return addAt(lon, lat);
      if (S.mode === "quote") { S.quote = M.quote(lon, lat); S.depot = S.customer = null; changed(); $("spanel").scrollTop = 0; return; }
      const res = view.extent.width / view.width, at = (p) => Math.hypot((p.x - e.mapPoint.x) / res, (p.y - e.mapPoint.y) / res);
      let best = null, m = 16; for (const d of M.open()) { const k = at(d); if (k < m) { m = k; best = d; } }
      if (best) return pickDepot(best.id, false);
      let c = null; m = 11; for (const r of seen()) { const k = at(r.c); if (k < m) { m = k; c = r.c; } }
      c ? pickCustomer(c.i) : clear();
    });
    view.on("pointer-move", (e) => { $("smap").style.cursor = S.mode === "select" ? "" : "crosshair"; });
  }
  addEventListener("keydown", (e) => {
    if (!on() || !M || document.querySelector("dialog[open]") || e.target.closest?.("input,select")) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === "z") { e.preventDefault(); return undo(); }
    if (e.ctrlKey || e.metaKey || e.altKey || S.busy) return;
    if (k === "escape") { if (S.mode === "select" && !S.depot && S.customer === null && !S.quote && S.account !== null) return pickAccount(null); S.mode = "select"; clear(); } else if (k === "v") setMode("select"); else if (k === "q") setMode("quote"); else if (k === "a") setMode("add");
  });

  document.querySelector('#stools [data-mode="add"] i').innerHTML = CREW;
  // keep(): the committed service plan, carried through a sign-in like Planning's
  window.BBService = { prepare, open, S, get view() { return view; }, get model() { return M; }, get layers() { return L; }, addAt, keep: () => (M && M.commits.length ? JSON.stringify(M.pack()) : null) };
})();

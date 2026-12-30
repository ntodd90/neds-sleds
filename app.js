// =====================================================================================
// Ned's Sheds & Sleds · Planning view
// Draws the plan held by engine.js and turns clicks and drags into edits.
// All layers are in-memory copies built from data.js. Nothing is written anywhere.
// =====================================================================================
(async function () {
  const STORE_SCALE = 5000000;           // stores and store lines hide when zoomed out past this
  const CUSTOMER_SCALE = 250000;         // B2B customers appear when zoomed in closer than this
  const { Plan, miles, range, TYPES, DEFAULTS } = window.BBEngine;
  const SVG = window.BB_SYMBOLS;
  const SIZE = { D: [33, 33], S: [25, 25], H: [15, 15], T: [11, 11] };
  const LINE = { DS: [186, 124, 232], DH: [56, 186, 118], DT: [84, 156, 240, 0.55], ST: [186, 124, 232, 0.6], HT: [56, 186, 118, 0.6] };
  const STATUS = { ok: "#d7dbdf", near: "#f89927", over: "#fe583e" };      // color only where a DC needs attention
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (v, d = 0) => Number(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  const money = (v) => v >= 1e9 ? `$${num(v / 1e9, 2)}B` : v >= 1e6 ? `$${num(v / 1e6, 1)}M` : v >= 1e3 ? `$${num(v / 1e3)}K` : `$${num(v)}`;
  const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many || one + "s"}`;
  const short = (l) => l.name.replace(" Distribution Center", " DC");
  const uri = (svg) => "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  const q = new URLSearchParams(location.search);
  const ci = (name) => `<calcite-icon icon="${name}" scale="s"></calcite-icon>`;
  // Soft scalloped badge that carries a status or a percentage
  const COOKIE = (() => {
    const pts = [];
    for (let i = 0; i < 180; i++) { const a = i / 180 * 2 * Math.PI, d = 45 + 4 * Math.cos(9 * a); pts.push(`${(50 + d * Math.cos(a)).toFixed(1)} ${(50 + d * Math.sin(a)).toFixed(1)}`); }
    return `M${pts.join("L")}Z`;
  })();
  const badge = (inner, kind) => `<span class="badge ${kind}"><svg viewBox="0 0 100 100" aria-hidden="true"><path d="${COOKIE}"/></svg><b>${inner}</b></span>`;

  // ---- header ----
  $("logo").innerHTML = window.BB_LOGO;
  document.querySelectorAll("#tools [data-type]").forEach((b) => { b.querySelector("i").innerHTML = SVG[b.dataset.type]; });
  const toggleTop = () => document.body.classList.toggle("top-hidden");
  if (["hide", "0", "off"].includes(q.get("header"))) toggleTop();
  const togglePanel = () => {
    const off = document.body.classList.toggle("panel-hidden"), t = off ? "Show panel" : "Hide panel";
    for (const b of [$("panelToggle"), $("rpanelToggle"), $("spanelToggle")]) {
      b.title = `${t} (P)`; b.setAttribute("aria-label", t); b.setAttribute("aria-expanded", String(!off));
      b.firstElementChild.setAttribute("icon", off ? "chevrons-left" : "chevrons-right");
    }
  };
  $("panelToggle").onclick = $("rpanelToggle").onclick = $("spanelToggle").onclick = togglePanel;
  $("hideTop").onclick = $("showTop").onclick = toggleTop;

  // ---- SDK ----
  for (let i = 0; !window.$arcgis?.import && i < 300; i++) await new Promise((r) => setTimeout(r, 100));
  if (!window.$arcgis?.import) { $("bootMsg").textContent = "The ArcGIS Maps SDK didn't load. Check your connection to js.arcgis.com, then refresh."; return; }
  const [Map_, FeatureLayer, GraphicsLayer, Graphic, Extent, GroupLayer, reactiveUtils] = await $arcgis.import([
    "@arcgis/core/Map.js", "@arcgis/core/layers/FeatureLayer.js",
    "@arcgis/core/layers/GraphicsLayer.js", "@arcgis/core/Graphic.js",
    "@arcgis/core/geometry/Extent.js", "@arcgis/core/layers/GroupLayer.js",
    "@arcgis/core/core/reactiveUtils.js"
  ]);

  const plan = new Plan(window.BB_ROWS, window.BB_INVENTORY);
  try { const kept = sessionStorage.getItem("bb-plan"); sessionStorage.removeItem("bb-plan"); if (kept) plan.unpack(JSON.parse(kept)); } catch (e) { console.warn(e); }   // only set while signing in
  window.BBPlan = plan;
  const tellRouting = () => window.dispatchEvent(new Event("bb-plan"));   // routing.js compares the committed plan with its routes
  tellRouting();

  // ---- geometry (Web Mercator) ----
  const SR = { wkid: 3857 }, R = 6378137;
  const mx = (lon) => R * lon * Math.PI / 180, my = (lat) => R * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
  const lonOf = (x) => x / R * 180 / Math.PI, latOf = (y) => (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * 180 / Math.PI;
  const pt = (l) => ({ type: "point", x: mx(l.lon), y: my(l.lat), spatialReference: SR });
  const ln = (a, b) => ({ type: "polyline", paths: [[[mx(a.lon), my(a.lat)], [mx(b.lon), my(b.lat)]]], spatialReference: SR });

  // ---- layers ----
  const isChanged = (l) => { const o = plan.origin.get(l.id); return !o || o.parent !== l.parent || o.lat !== l.lat || o.lon !== l.lon; };
  const pointFeature = (l) => ({ geometry: pt(l), attributes: { ID: l.id, TYPE: l.type, DC_ID: plan.dcOf(l)?.id || "" } });
  const lineFeature = (l) => {
    const p = plan.get(l.parent);
    return { geometry: ln(p, l), attributes: { ID: l.id, KIND: isChanged(l) ? "X" : p.type + l.type, DC_ID: plan.dcOf(l)?.id || "" } };
  };
  const text = (name) => ({ name, type: "string", length: 20 });
  const pic = (t) => ({ type: "picture-marker", url: uri(SVG[t]), width: SIZE[t][0] + "px", height: SIZE[t][1] + "px" });
  const stroke = (color, width) => ({ type: "simple-line", color, width });
  const base = { spatialReference: SR, objectIdField: "OBJECTID", popupEnabled: false, legendEnabled: false };
  const oid = { name: "OBJECTID", type: "oid" };

  const lineLayer = (types, minScale) => new FeatureLayer({
    ...base, geometryType: "polyline", minScale, fields: [oid, text("ID"), text("KIND"), text("DC_ID")], outFields: ["*"],
    source: plan.all().filter((l) => types.includes(l.type) && l.parent).map(lineFeature).map((f, i) => (f.attributes.OBJECTID = i + 1, f)),
    renderer: {
      type: "unique-value", field: "KIND",
      uniqueValueInfos: [
        { value: "DS", symbol: stroke(LINE.DS, 2) }, { value: "DH", symbol: stroke(LINE.DH, 1.2) },
        { value: "DT", symbol: stroke(LINE.DT, 0.8) }, { value: "ST", symbol: stroke(LINE.ST, 0.8) },
        { value: "HT", symbol: stroke(LINE.HT, 0.8) }, { value: "X", symbol: stroke([255, 255, 255], 2) }
      ]
    }
  });
  const pointLayer = (types, minScale) => new FeatureLayer({
    ...base, geometryType: "point", minScale, fields: [oid, text("ID"), text("TYPE"), text("DC_ID")], outFields: ["*"],
    source: plan.all().filter((l) => types.includes(l.type)).sort((a, b) => "HSDT".indexOf(a.type) - "HSDT".indexOf(b.type))
      .map(pointFeature).map((f, i) => (f.attributes.OBJECTID = i + 1, f)),
    renderer: { type: "unique-value", field: "TYPE", uniqueValueInfos: types.map((t) => ({ value: t, symbol: pic(t) })) }
  });
  const L = {
    storeLines: lineLayer(["T"], STORE_SCALE), hubLines: lineLayer(["S", "H"], 0),
    hintLines: new GraphicsLayer(), customerLines: new GraphicsLayer(),
    customers: new GroupLayer({ minScale: CUSTOMER_SCALE }), mine: new GraphicsLayer(), stores: pointLayer(["T"], STORE_SCALE), rings: new GraphicsLayer(),
    sites: pointLayer(["H", "S"], 0), gauges: new GraphicsLayer(), dcs: pointLayer(["D"], 0), overDCs: new GraphicsLayer(), draw: new GraphicsLayer()
  };
  const EDITABLE = [L.storeLines, L.hubLines, L.stores, L.sites, L.dcs];
  const oids = new Map(EDITABLE.map((l) => [l, new Map(l.source.toArray().map((g) => [g.attributes.ID, g.attributes.OBJECTID]))]));

  const map = new Map_({ basemap: q.get("basemap") === "none" ? null : "dark-gray-vector", layers: Object.values(L) });
  const HOME = new Extent({ xmin: mx(-139), xmax: mx(-66), ymin: my(24), ymax: my(49.8), spatialReference: SR });
  await customElements.whenDefined("arcgis-map");
  const mapEl = $("map");
  mapEl.map = map;
  mapEl.extent = HOME;
  try { await mapEl.viewOnReady(); } catch (e) { $("bootMsg").textContent = "The map couldn't start: " + e.message; return; }
  const view = mapEl.view;
  view.constraints = { rotationEnabled: false, minZoom: 3 };
  view.popupEnabled = false;
  view.background = { color: "#212121" };
  window.BB = { plan, view, layers: L };

  // ---- keep the map in step with the plan ----
  let queue = Promise.resolve();
  function sync(ids) {
    const set = new Set(ids);
    for (const id of ids) {                                     // lines move with their parent, and DC follows down the chain
      const l = plan.get(id);
      if (l && l.type === "T") continue;
      for (const c of plan.all()) if (c.parent === id) { set.add(c.id); if (c.type !== "T") for (const g of plan.all()) if (g.parent === c.id) set.add(g.id); }
    }
    const edits = new Map(EDITABLE.map((l) => [l, { addFeatures: [], updateFeatures: [], deleteFeatures: [] }]));
    const put = (layer, id, feature) => {
      const e = edits.get(layer), known = oids.get(layer).get(id);
      if (feature && known) { feature.attributes.OBJECTID = known; e.updateFeatures.push(new Graphic(feature)); }
      else if (feature) e.addFeatures.push(new Graphic(feature));
      else if (known) { e.deleteFeatures.push({ objectId: known }); oids.get(layer).delete(id); }
    };
    for (const id of set) {
      const l = plan.get(id), live = l && !l.closed;
      const store = l ? l.type === "T" : oids.get(L.stores).has(id), dc = l ? l.type === "D" : oids.get(L.dcs).has(id);
      put(store ? L.stores : dc ? L.dcs : L.sites, id, live ? pointFeature(l) : null);
      if (!dc) put(store ? L.storeLines : L.hubLines, id, live && l.parent ? lineFeature(l) : null);
    }
    queue = queue.then(async () => {
      for (const [layer, e] of edits) {
        if (!e.addFeatures.length && !e.updateFeatures.length && !e.deleteFeatures.length) continue;
        const added = e.addFeatures.map((g) => g.attributes.ID);
        const r = await layer.applyEdits(e);
        r.addFeatureResults.forEach((x, i) => { if (!x.error) oids.get(layer).set(added[i], x.objectId); });
      }
    }).catch((e) => { console.error(e); alertBox("The map didn't update", "Refresh the page to start over.", "bad"); });
    return queue;
  }

  // ---- B2B customers: loaded in tiles around the current view, once zoomed in ----
  const CUST = window.BB_CUST, CUST_COLOR = ["#38ba76", "#549cf0", "#f0aa32", "#969ca8", "#eb5042"];
  const tiles = new Map();                                       // tile number -> { data, layer, used }
  const waiting = new Map();
  window.BB_TILE = (n, data) => { waiting.get(n)?.(data); waiting.delete(n); };
  const customersOn = () => view.scale <= CUSTOMER_SCALE;
  function loadTile(n) {
    if (tiles.has(n)) return tiles.get(n).ready;
    const t = { data: null, layer: null, used: 0 };
    tiles.set(n, t);
    t.ready = new Promise((ok, fail) => {
      waiting.set(n, ok);
      const el = document.createElement("script");
      el.src = `customers/t${String(n).padStart(2, "0")}.js`;
      el.onerror = () => { waiting.delete(n); tiles.delete(n); fail(new Error(el.src)); };
      el.onload = () => el.remove();
      document.head.append(el);
    }).then((d) => {
      t.data = d;
      t.layer = new FeatureLayer({
        ...base, geometryType: "point", fields: [oid, { name: "S", type: "integer" }],
        source: d.num.map((_, i) => ({ geometry: pt({ lat: d.lat[i], lon: d.lon[i] }), attributes: { OBJECTID: i + 1, S: d.status[i] } })),
        renderer: { type: "unique-value", field: "S", uniqueValueInfos: CUST_COLOR.map((color, value) => ({ value, symbol: { type: "simple-marker", size: "7px", color, outline: { color: "#212121", width: 1 } } })) }
      });
      L.customers.add(t.layer);
    });
    return t.ready;
  }
  let tick = 0, tileError = false;
  async function showCustomers() {
    renderKey();
    if (!customersOn()) return;
    const e = view.extent, w = lonOf(e.xmin), x = lonOf(e.xmax), so = latOf(e.ymin), no = latOf(e.ymax), need = [];
    CUST.tiles.forEach((t, n) => { if (t[0] <= x && t[2] >= w && t[1] <= no && t[3] >= so) need.push(n); });
    tick++;
    try {
      await Promise.all(need.map(loadTile));
      need.forEach((n) => { if (tiles.has(n)) tiles.get(n).used = tick; });
    } catch (err) {
      console.error(err);
      if (!tileError) alertBox("Some customers didn't load", "Check that the customers folder is next to index.html.", "info");
      tileError = true;
    }
    const spare = [...tiles].filter(([n, t]) => t.layer && t.used !== tick && !tilesOf(target()).includes(n)).sort((a, b) => a[1].used - b[1].used);
    while (tiles.size > 14 && spare.length) { const [n, t] = spare.shift(); L.customers.remove(t.layer); t.layer.destroy(); tiles.delete(n); }
  }
  function customer(n, i) {
    const d = tiles.get(n).data, [city, state, zip] = d.places[d.place[i]].split("|"), p = d.phone[i];
    return {
      num: d.num[i], name: d.name[i], type: CUST.types[d.type[i]], status: CUST.statuses[d.status[i]], color: CUST_COLOR[d.status[i]],
      lat: d.lat[i], lon: d.lon[i], store: d.stores[d.store[i]], address: `${d.addr[i]}, ${city}, ${state} ${zip}`,
      phone: `(${p.slice(0, 3)}) ${p.slice(3, 6)}-${p.slice(6)}`, contact: d.contact[i], title: CUST.titles[d.title[i]],
      email: `${d.contact[i].toLowerCase().replace(/ /g, ".")}@${d.name[i].toLowerCase().replace(/[^a-z0-9]/g, "")}.example.com`,
      s24: d.s24[i], s25: d.s25[i], s26: d.s26[i], opened: d.opened[i], last: d.last[i]
    };
  }
  // The one location (or customer) whose own lines are being shown, if any
  function target() {
    if (S.cust) return plan.get(S.cust.store);
    if (S.bulk || S.sel.size !== 1) return S.focus ? plan.get(S.focus) : null;
    return single();
  }
  const tilesOf = (l) => (l && l.type !== "D" && CUST.byLocation[l.id]?.[3]) || [];
  // Customers of the selected super hub, hub or store. They show at any zoom.
  let mine = [], mineFor = null;
  async function loadMine() {
    const l = S.cust ? null : target(), id = l && l.type !== "D" ? l.id : null;
    if (id === mineFor) return drawMine();
    mineFor = id; mine = []; drawMine();
    if (!id) return;
    try { await Promise.all(tilesOf(l).map(loadTile)); } catch (e) { console.error(e); alertBox("Its customers didn't load", "Check that the customers folder is next to index.html.", "info"); }
    if (mineFor !== id) return;                                    // something else was clicked meanwhile
    for (const n of tilesOf(l)) {
      const d = tiles.get(n)?.data, k = d ? d.stores.indexOf(id) : -1;
      if (k >= 0) d.store.forEach((v, i) => { if (v === k) mine.push(customer(n, i)); });
    }
    drawMine();
  }
  function drawMine() {
    L.customerLines.removeAll(); L.mine.removeAll();
    const link = (a, b) => L.customerLines.add(new Graphic({ geometry: ln(a, b), symbol: { type: "simple-line", color: [244, 162, 200, 0.75], width: 1 } }));
    const dot = (c) => L.mine.add(new Graphic({ geometry: pt(c), symbol: { type: "simple-marker", size: "8px", color: c.color, outline: { color: "#212121", width: 1 } } }));
    if (S.cust) { const st = plan.get(S.cust.store); if (st && !st.closed) link(st, S.cust); dot(S.cust); }
    else if (mineFor) { const l = plan.get(mineFor); if (l && !l.closed) mine.forEach((c) => { link(l, c); dot(c); }); }
    L.customers.visible = S.allLines || !mineFor;                  // only its own customers while a location is selected
    renderKey();
  }
  function pickCustomer(x, y) {
    const e = view.extent, res = e.width / view.width;
    let best = null, bd = 9;
    const near = (lat, lon, got) => {
      const dx = (mx(lon) - e.xmin) / res - x;
      if (dx > 9 || dx < -9) return;
      const d = Math.hypot(dx, (e.ymax - my(lat)) / res - y);
      if (d < bd) { bd = d; best = got; }
    };
    mine.forEach((c) => near(c.lat, c.lon, () => c));
    if (customersOn() && L.customers.visible) for (const [n, t] of tiles) if (t.data) for (let i = 0; i < t.data.num.length; i++) near(t.data.lat[i], t.data.lon[i], () => customer(n, i));
    return best && best();
  }

  // ---- state ----
  const S = { mode: "select", addType: null, sel: new Set(), focus: null, hints: null, overBefore: new Set(), draftAdd: null, cust: null, bulk: false, viaHubs: [], renaming: null, allLines: false, recent: [] };
  const waitingForDC = () => S.bulk && S.sel.size > 0 && S.mode === "select";   // a group is selected: the next click on a DC, super hub or hub reassigns it
  const single = () => S.sel.size === 1 ? plan.get([...S.sel][0]) : null;

  // ---- DC gauges: a ring that fills as the DC does: orange from 90%, red when it is over.
  // Over capacity the ring and percentage lead: bolder ring, bigger number, and a 20% smaller all-red shed (DX),
  // drawn as one picture above the other DCs so a neighbor never covers the number. ----
  function gauge(pct, status) {
    const bad = status === "over", near = status === "near", r = bad ? 24 : 23, w = bad ? 9 : 5, c = 2 * Math.PI * r, f = Math.min(pct, 100) / 100;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="152" height="184" viewBox="0 0 76 92"><circle cx="38" cy="46" r="${r}" fill="#212121" fill-opacity="${bad ? 1 : .8}" stroke="#545454" stroke-width="${w}"/><circle cx="38" cy="46" r="${r}" fill="none" stroke="${STATUS[status]}" stroke-width="${w}" stroke-linecap="round" stroke-dasharray="${(c * f).toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 38 46)"/>${bad ? SVG.DX.replace('width="128" height="128"', 'x="24.8" y="32" width="26.4" height="26.4"') : ""}<rect ${bad ? 'x="13" y="69" width="50" height="22" rx="11"' : 'x="17" y="71" width="42" height="18" rx="9"'} fill="${bad ? "#fe583e" : near ? "#f89927" : "#2b2b2b"}"/><text x="38" y="${bad ? 85.3 : 84.5}" text-anchor="middle" font-family="Arial, sans-serif" font-size="${bad ? 15 : 12.5}" font-weight="700" fill="${bad || near ? "#1d0f0a" : "#fff"}">${Math.round(pct)}%</text></svg>`;
  }
  function drawGauges() {
    L.gauges.removeAll(); L.overDCs.removeAll();
    for (const u of [...plan.load().values()].sort((a, b) => a.pct - b.pct)) {   // fullest on top
      (u.status === "over" ? L.overDCs : L.gauges).add(new Graphic({ geometry: pt(u.dc), symbol: { type: "picture-marker", url: uri(gauge(u.pct, u.status)), width: "76px", height: "92px" } }));
    }
  }

  // ---- selection rings and hints ----
  function drawMarks() {
    L.rings.removeAll(); L.hintLines.removeAll(); L.draw.removeAll();
    if (S.hints) {
      for (const h of S.hints) {
        L.hintLines.add(new Graphic({ geometry: ln(h.store, h.to), symbol: { type: "simple-line", style: "dash", color: "#f89927", width: 1.6 } }));
        L.rings.add(new Graphic({ geometry: pt(h.store), symbol: { type: "simple-marker", size: "24px", color: [248, 153, 39, 0.35], outline: { color: "#f89927", width: 2.5 } } }));
      }
    }
    if (S.cust) L.rings.add(new Graphic({ geometry: pt(S.cust), symbol: { type: "simple-marker", size: "20px", color: [255, 255, 255, 0.12], outline: { color: "#ffffff", width: 2.5 } } }));
    for (const id of S.sel) {
      const l = plan.get(id);
      if (!l || l.closed) continue;
      const size = { D: 66, S: 38, H: 26, T: 20 }[l.type];
      L.rings.add(new Graphic({ geometry: pt(l), symbol: { type: "simple-marker", size: size + "px", color: [255, 255, 255, 0.12], outline: { color: "#ffffff", width: 2.5 } } }));
    }
  }
  // Clicking a location filters the lines to its immediate relations: who supplies it, and what it supplies.
  // Locations this plan moved away from it stay visible, so a reassignment can be seen.
  let related = new Set();
  function applyFocus() {
    related = new Set();
    const t = target(), on = t && !t.closed && !S.allLines, q = (ids) => ids.length ? `ID IN (${ids.map((i) => `'${i}'`).join(",")})` : "1=0";
    let lines = null, points = null;
    if (on) {
      const kids = S.cust ? [] : plan.all().filter((l) => l.parent === t.id || (plan.origin.get(l.id)?.parent === t.id && l.parent !== t.id)).map((l) => l.id);
      const sel = [...S.sel];
      kids.push(...S.recent.filter((id) => plan.get(id) && !plan.get(id).closed && !kids.includes(id)));
      lines = q([...(t.type === "D" ? [] : [t.id]), ...kids]);
      related = new Set([t.id, t.parent, ...kids, ...sel].filter(Boolean));
      points = { filter: { where: q([...related]) }, excludedEffect: "opacity(12%)" };
    }
    L.storeLines.definitionExpression = L.hubLines.definitionExpression = lines;
    [L.stores, L.sites, L.dcs].forEach((l) => { l.featureEffect = l !== L.stores && S.bulk ? null : points; });
    L.storeLines.minScale = on ? 0 : STORE_SCALE;
    L.stores.minScale = on ? 0 : STORE_SCALE;
    loadMine();
  }
  function renderKey() {
    const on = (customersOn() && L.customers.visible) || mine.length > 0;
    $("key").innerHTML = [["DC to super hub", "rgb(186,124,232)"], ["DC to hub", "rgb(56,186,118)"], ["DC to store", "rgb(84,156,240)"], ["Location to B2B customer", "rgb(244,162,200)"], ["Changed in this plan", "#fff"]]
      .map(([t, c]) => `<div><i style="color:${c}"></i>${t}</div>`).join("") + `<div><i class="dash" style="color:#f89927"></i>Suggested move</div>` +
      `<div class="kh">B2B customers</div>` + (on ? CUST.statuses.map((t, i) => `<div><em style="background:${CUST_COLOR[i]}"></em>${t}</div>`).join("") : `<div>Zoom in to a city, or click a location</div>`);
  }

  // ---- alerts ----
  function alertBox(title, body, kind = "bad", action, mark) {
    const d = document.createElement("div");
    d.className = "alert " + (kind === "bad" ? "" : kind);
    d.innerHTML = `${badge(mark || ci(kind === "good" ? "check" : kind === "info" ? "information" : "exclamation-mark-triangle"), kind)}<div><b>${esc(title)}</b><span>${esc(body)}</span></div>`;
    if (action) { const b = document.createElement("button"); b.className = "btn main"; b.textContent = action.label; b.onclick = () => { d.remove(); action.run(); }; d.append(b); }
    const x = document.createElement("button"); x.className = "x"; x.textContent = "×"; x.title = "Dismiss"; x.onclick = () => d.remove(); d.append(x);
    $("alerts").append(d);
    while ($("alerts").children.length > 3) $("alerts").firstChild.remove();
    if (kind !== "bad") setTimeout(() => d.remove(), 7000);
    return d;
  }
  function overAlert(u) {
    const by = u.used - u.dc.capacity;
    alertBox(`${short(u.dc)} is over capacity at ${Math.round(u.pct)}%`,
      `It serves ${num(u.used)} locations with trucks and drivers for ${num(u.dc.capacity)}. Move ${num(by)} to another DC.`, "bad",
      { label: "Go to it", run: () => { select([u.dc.id]); zoomTo(u.dc.id); } }, `${Math.round(u.pct)}%`).dataset.dc = u.dc.id;
  }
  // DCs that start over capacity are marked in the panel and on the map. An alert is only for one that an edit just pushed over.
  function checkCapacity(quiet) {
    const load = plan.load(), now = new Set([...load.values()].filter((u) => u.status === "over").map((u) => u.dc.id));
    document.querySelectorAll("#alerts [data-dc]").forEach((a) => a.remove());
    if (!quiet) [...now].filter((id) => !S.overBefore.has(id)).slice(0, 3).forEach((id) => overAlert(load.get(id)));
    for (const id of S.overBefore) if (!now.has(id) && load.has(id)) alertBox(`${short(plan.get(id))} is back within capacity`, `Now at ${Math.round(load.get(id).pct)}%.`, "good");
    S.overBefore = now;
  }

  // ---- after any change ----
  function changed(result, extraIds = []) {
    if (!result) return;
    sync([...result.before.keys(), ...extraIds]);
    if (S.hints && S.focus) S.hints = plan.hints(S.focus);
    if (S.hints && !S.hints.length) S.hints = null;
    if (S.focus && (!plan.get(S.focus) || plan.get(S.focus).closed)) S.focus = null;
    for (const id of [...S.sel]) if (!plan.get(id) || plan.get(id).closed) S.sel.delete(id);
    render(); checkCapacity();
  }
  let subject = "";
  function render() {
    const now = S.mode === "add" ? "add" + S.addType : S.cust ? "c" + S.cust.num : S.bulk ? "group" : [...S.sel].join();
    if (now !== subject && now) { $("card").classList.remove("pop"); void $("card").offsetWidth; $("card").classList.add("pop"); }
    subject = now;
    drawGauges(); drawMarks(); applyFocus(); renderImpact(); renderCard(); renderDCs(); renderLog();
    const n = plan.history.length;
    $("undo").disabled = !n && !plan.commits.length;
    $("undo").title = n || !plan.commits.length ? "Undo the last change (Ctrl+Z)" : "Reopen the last commit (Ctrl+Z)";
    $("reset").disabled = $("commit").disabled = !n;
    showGuide();
  }

  // ---- panel ----
  function renderImpact() {
    const i = plan.impact(), a = i.after, b = i.before;
    $("impact").innerHTML = `<div class="head"><h2>Plan impact</h2>${plan.commits.length ? `<span>Since your last commit</span>` : ""}</div><div class="nums">
      <div class="${a.over ? "bad" : "fine"}"><b>${b.over === a.over ? a.over : `${b.over} → ${a.over}`}</b><span>DCs over capacity</span></div>
      <div><b>${num(i.reassigned)}</b><span>Locations reassigned</span></div>
      <div><b>${i.addedMiles > 0 ? "+" : ""}${num(i.addedMiles)} mi</b><span>Added one-way miles to parent</span></div>
      <div><b>${money(i.value)}</b><span>Monthly product reassigned (at cost)</span></div></div>`;
  }
  const icon = (l) => `<span class="ico">${SVG[l.type]}</span>`;
  function served(l) {
    const p = plan.get(l.parent);
    return p ? `${esc(short(p))}${l.locked ? " (locked)" : ""}` : "None";
  }
  // Where the selection could go. Any location can go to a DC. Only stores can go to a hub or super hub.
  function options(items, types) {
    const out = [];
    if (!items.length) return out;
    for (const p of plan.all()) {
      if (!types.includes(p.type) || items.every((l) => l.parent === p.id)) continue;
      const moving = items.filter((l) => l.parent !== p.id && l.id !== p.id);
      let extra = 0; for (const l of moving) extra += miles(l, p) - plan.distance(l);
      out.push({ p, n: moving.length, avg: extra / Math.max(1, moving.length) });
    }
    return out.sort((x, y) => x.avg - y.avg);
  }
  const stores = (items) => items.filter((l) => l.type === "T");
  const destinations = (items) => options(items, "D").slice(0, 4);
  // What the move does to the new parent: how full a DC gets, or how many stores a hub ends up with
  function effect(p, n) {
    if (p.type === "D") {
      const u = plan.load().get(p.id), after = 100 * (u.used + n) / p.capacity;
      return { text: `${Math.round(u.pct)}% → ${Math.round(after)}% full`, bad: after > 100 };
    }
    const now = plan.children(p.id).length, t = range(p.serves), dc = plan.get(p.parent);
    return { text: `${num(now)} → ${num(now + n)} stores (typical ${t.low} to ${t.high})${dc ? `, fed by ${short(dc)}` : ""}`, bad: false };
  }
  const destRow = (o) => {
    const e = effect(o.p, o.n);
    return `<button class="dest" data-to="${o.p.id}">${icon(o.p)}<div>${esc(short(o.p))}<small class="${e.bad ? "bad" : ""}">${o.avg >= 0 ? "+" : "−"}${num(Math.abs(o.avg))} mi each, ${esc(e.text)}</small></div></button>`;
  };
  function destList(items) {
    const st = stores(items), hubs = options(st, "SH").slice(0, 3), mixed = st.length && st.length < items.length;
    return `<h3>Send ${items.length === 1 ? "it" : "them"} to a DC</h3>${destinations(items).length ? `<div class="group">${destinations(items).map(destRow).join("")}</div>` : ""}` +
      (hubs.length ? `<h3>Or send ${mixed ? `the ${plural(st.length, "store")}` : st.length === 1 ? "it" : "them"} to a local hub</h3><div class="group">${hubs.map(destRow).join("")}</div>` : "") +
      anyOther(items) + `<button class="btn" data-act="pick">Pick a parent on the map</button>`;
  }
  function anyOther(items) {
    const opt = (o) => { const e = effect(o.p, o.n); return `<option value="${o.p.id}">${esc(short(o.p))} (${o.p.type === "D" ? e.text.replace(" full", "") : `${num(plan.children(o.p.id).length)} stores, ${o.avg >= 0 ? "+" : "−"}${num(Math.abs(o.avg))} mi`})</option>`; };
    const dcs = options(items, "D").sort((x, y) => x.p.name.localeCompare(y.p.name)), hubs = options(stores(items), "SH").slice(0, 20);
    return `<div class="anydc"><select id="anyDC" aria-label="Any other location"><option value="">Any other location</option><optgroup label="DCs">${dcs.map(opt).join("")}</optgroup>
      ${hubs.length ? `<optgroup label="Closest hubs and super hubs">${hubs.map(opt).join("")}</optgroup>` : ""}</select><button class="btn" data-act="sendany">Send</button></div>`;
  }

  function renderCard() {
    const c = $("card"), l = single();
    c.hidden = !S.sel.size && S.mode !== "add" && !S.cust;
    if (S.mode === "add") return renderAdd(c);
    if (S.cust) return renderCustomer(c);
    if (!S.sel.size) { c.innerHTML = ""; return; }
    if (!l || S.bulk) {
      const items = [...S.sel].map((id) => plan.get(id)), n = (t) => items.filter((x) => x.type === t).length;
      const parts = [["T", "store"], ["H", "hub"], ["S", "super hub"]].filter(([t]) => n(t)).map(([t, w]) => plural(n(t), w)).join(", ");
      c.innerHTML = `<div class="cardtop"><div><h2>${items.length} selected</h2><p>${parts}</p></div><button class="x" data-act="clear" title="Clear selection">×</button></div>
        <p class="clickdc">${n("T") ? "Click a DC, super hub or hub on the map" : "Click a DC on the map"} to send ${items.length === 1 ? "it" : "them"} there, or choose below.</p>
        ${servedNow(items)}
        ${S.viaHubs.length ? `<p class="lines">${plural(S.viaHubs.length, "store")} in that area ${S.viaHubs.length === 1 ? "is" : "are"} served by a hub, so ${S.viaHubs.length === 1 ? "it follows its" : "they follow their"} hub. <button class="link" data-act="viahubs">Select ${S.viaHubs.length === 1 ? "it" : "them"} too</button></p>` : ""}
        <div class="acts"><button class="btn" data-act="more">${ci("lasso-select")}Lasso more</button>${n("T") && n("T") < items.length ? `<button class="btn" data-act="storesonly">Keep only stores</button>` : ""}<button class="btn" data-act="neardcs">Show nearby DCs</button></div>${destList(items)}`;
      return;
    }
    const place = l.city ? `${esc(l.city)}, ${l.state}` : "Added in this plan";
    const title = S.renaming === l.id ? `<input id="rename" maxlength="60" aria-label="New name" value="${esc(l.name)}">` : `<h2>${esc(short(l))}</h2>`;
    const dcLoad = l.type === "D" && plan.load().get(l.id);
    let html = `<div class="cardtop">${dcLoad ? badge(`${Math.round(dcLoad.pct)}%`, dcLoad.status) : icon(l)}<div>${title}<p>${l.id} · ${place}</p></div><button class="x" data-act="clear" title="Clear selection">×</button></div>`;
    if (l.type === "D") {
      const u = plan.load().get(l.id);
      html += dcDetails(l, u);
    } else {
      const kids = plan.children(l.id).length;
      html += `<dl><dt>Serviced by</dt><dd>${served(l)}</dd><dt>Distance</dt><dd>${num(plan.distance(l), 1)} mi</dd>
        ${l.type !== "T" ? `<dt>Stores served</dt><dd>${kids}</dd><dt>Typical for a ${TYPES[l.type].toLowerCase()}</dt><dd>${range(DEFAULTS[l.type].serves).low} to ${range(DEFAULTS[l.type].serves).high}</dd>` : ""}
        <dt>SKUs</dt><dd>${num(l.skus)}</dd><dt>Sales 2026</dt><dd>${money(l.sales)}</dd>
        ${CUST.byLocation[l.id] ? `<dt>B2B customers</dt><dd>${CUST.byLocation[l.id][0]} (${CUST.byLocation[l.id][1]} active)</dd>` : ""}</dl>`;
    }
    html += `<div class="acts"><button class="btn" data-act="lines">${S.allLines ? "Show only its lines" : "Show all lines"}</button><button class="btn" data-act="zoom">${ci("zoom-to-object")}Zoom to</button><button class="btn" data-act="move">${ci("move")}Move</button>
      ${l.added ? `<button class="btn" data-act="rename">${ci("pencil")}Rename</button>` : ""}
      ${l.locked ? `<button class="btn" data-act="unlock">${ci("unlock")}Unlock</button>` : ""}<button class="btn warn" data-act="close">${ci("trash")}${l.added ? "Remove" : "Close location"}</button></div>`;
    if (l.type !== "D") html += destList([l]);
    c.innerHTML = html;
  }
  // Capacity, inventory and reach for one DC. "was" figures are from the last commit.
  function dcDetails(l, u) {
    const i = plan.dcInfo(l.id), o = plan.dcInfo(l.id, plan.origin), was = (now, then, f) => o && f(now) !== f(then) ? `<small>was ${f(then)}</small>` : "";
    const wk = (v) => v === null ? "None" : num(v, 1), cust = i.ids.reduce((t, id) => t + (CUST.byLocation[id]?.[0] || 0), 0);
    const tile = (label, value, note = "") => `<div><span>${label}</span><b>${value}</b>${note}</div>`;
    return `<div class="cap ${u.status}"><div class="caprow"><b>${num(u.used)} of ${num(l.capacity)}</b><span>${u.used > l.capacity ? `${num(u.used - l.capacity)} over capacity` : `Room for ${num(l.capacity - u.used)} more`}</span></div>${meter(u.pct)}
        <div class="mix"><span>${plural(u.stores, "store")}</span><span>${plural(u.hubs, "hub")}</span><span>${plural(u.superHubs, "super hub")}</span></div></div>
      ${u.status === "over" ? hintBlock(l, u) : ""}
      <h3>Inventory</h3><div class="tiles">${tile("Total SKUs", num(i.skus))}${tile("Inventory value", money(i.inventory), l.added ? "<small>estimated from SKUs</small>" : "")}
        ${tile("Ships per month", money(i.ships), was(i.ships, o?.ships, money))}${tile("Weeks of supply", wk(i.weeks), was(i.weeks, o?.weeks, wk))}</div>
      <h3>Network it supports</h3><dl><dt>Stores, direct and through hubs</dt><dd>${num(i.stores)}</dd><dt>B2B customers</dt><dd>${num(cust)}</dd><dt>Sales 2026</dt><dd>${money(i.sales)}</dd>
        <dt>Average distance</dt><dd>${num(i.avg)} mi</dd>${i.farthest ? `<dt>Farthest delivery</dt><dd>${num(i.farthest.d)} mi</dd>` : ""}</dl>`;
  }
  const meter = (pct) => `<div class="meter"><i style="width:${Math.min(100, pct)}%"></i><s></s></div>`;
  // Who serves the selected stores today, with a way to narrow the selection to one of them
  function servedNow(items) {
    const by = new Map();
    items.forEach((l) => by.set(l.parent, (by.get(l.parent) || 0) + 1));
    const rows = [...by].sort((a, b) => b[1] - a[1]);
    return `<h3>Served now by</h3><div class="now">${rows.slice(0, 6).map(([id, n]) => {
      const p = plan.get(id);
      return `<div>${icon(p)}<span>${esc(short(p))}</span><b>${n}</b>${rows.length > 1 ? `<button class="btn small" data-only="${id}">Keep only these</button>` : ""}</div>`;
    }).join("")}${rows.length > 6 ? `<p>and ${plural(rows.length - 6, "other")}</p>` : ""}</div>`;
  }
  function renderCustomer(c) {
    const u = S.cust, st = plan.get(u.store), dc = st && !st.closed && plan.dcOf(st), day = (d) => new Date(d + "T12:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    c.innerHTML = `<div class="cardtop"><i class="dot" style="background:${u.color}"></i><div><h2>${esc(u.name)}</h2><p>B2B customer ${u.num}<br>${u.type}</p></div><button class="x" data-act="clear" title="Close">×</button></div>
      <dl><dt>Account</dt><dd>${u.status}</dd><dt>Sales 2026</dt><dd>$${num(u.s26)}</dd><dt>Sales 2025</dt><dd>$${num(u.s25)}</dd><dt>Sales 2024</dt><dd>$${num(u.s24)}</dd>
      <dt>Last order</dt><dd>${day(u.last)}</dd><dt>Customer since</dt><dd>${day(u.opened)}</dd></dl>
      <h3>Contact</h3><p class="lines">${esc(u.contact)}, ${u.title}<br>${u.phone}<br>${esc(u.email)}<br>${esc(u.address)}</p>
      <h3>Shops at</h3>${st && !st.closed ? `<button class="dest" data-open="${st.id}">${icon(st)}<div>${esc(short(st))}<small>${num(miles(u, st), 1)} mi away${dc ? `, supplied from ${esc(short(dc))}` : ""}</small></div></button>` : `<p class="lines">${esc(st ? short(st) : u.store)} is closed in this plan.</p>`}`;
  }
  function hintBlock(dc, u) {
    const by = u.used - dc.capacity;
    if (!S.hints) return `<div class="hint"><p>Over by <b>${by}</b>. Lasso some of its locations, then click the DC that should take them.</p><button class="btn main" data-act="hints">${ci("lightbulb")}Show suggested locations</button></div>`;
    const groups = new Map();
    S.hints.forEach((h) => { if (!groups.has(h.to.id)) groups.set(h.to.id, []); groups.get(h.to.id).push(h); });
    return `<div class="hint"><p>These ${S.hints.length} locations add the fewest miles. Nothing moves until you send them.</p>${[...groups].map(([id, hs]) =>
      `<div class="row"><div>${plural(hs.length, "location")} to ${esc(short(plan.get(id)))}<small>${((m) => m < 0 ? `${num(-m)} mi closer each` : `+${num(m)} mi each`)(Math.round(hs.reduce((s, h) => s + h.extra, 0) / hs.length))} on average</small></div><button class="btn" data-hint="${id}">Select</button></div>`).join("")}
      <button class="btn" data-act="hints">Hide suggestions</button></div>`;
  }
  function renderAdd(c) {
    const t = S.addType, d = S.draftAdd;
    const field = (k, label) => `<label for="f_${k}">${label}</label><input id="f_${k}" data-k="${k}" type="number" min="0" value="${d[k]}">`;
    c.innerHTML = `<div class="cardtop"><span class="ico">${SVG[t]}</span><div><h2>Add a ${TYPES[t] === "DC" ? "DC" : TYPES[t].toLowerCase()}</h2><p>Click the map to place it.</p></div><button class="x" data-act="cancel" title="Cancel">×</button></div>
      <div class="form"><input class="wide" id="f_name" data-k="name" placeholder="Name (optional)" aria-label="Name" value="${esc(d.name)}">
      ${field("skus", "SKUs")}${t !== "D" ? field("sales", "Sales per year ($)") : ""}${t === "D" ? field("capacity", "Capacity (locations)") : ""}${t === "S" || t === "H" ? field("serves", "Stores to take on (about)") + field("reach", "From within (miles)") : ""}</div>${t === "D" ? `<p class="lines">Takes the locations it is the closest DC to, nearest first, and stops just under 90% full.</p>` : ""}${t === "S" || t === "H" ? `<p class="lines">Takes its nearest stores first, those served straight from a DC before those served by a hub.</p>` : ""}`;
  }
  $("card").addEventListener("input", (e) => {
    const k = e.target.dataset.k;
    if (!k || !S.draftAdd) return;
    S.draftAdd[k] = k === "name" ? e.target.value.trim() : Math.max(0, Number(e.target.value) || 0);
  });
  function saveName() {
    const id = S.renaming, box = $("rename");
    if (!id || !box) return;
    const name = box.value.trim();
    S.renaming = null;
    if (name && plan.get(id) && name !== plan.get(id).name) changed(plan.rename(id, name)); else renderCard();
  }
  $("card").addEventListener("keydown", (e) => { if (e.target.id === "rename" && e.key === "Enter") { e.preventDefault(); saveName(); } });
  $("card").addEventListener("focusout", (e) => { if (e.target.id === "rename") setTimeout(saveName, 150); });   // lets a button click land first
  $("card").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const l = single();
    if (b.dataset.to) return send(b.dataset.to);
    if (b.dataset.open) return select([b.dataset.open]);
    if (b.dataset.only) return select([...S.sel].filter((id) => plan.get(id).parent === b.dataset.only), { keepFocus: true, bulk: true });
    if (b.dataset.hint) { const ids = S.hints.filter((h) => h.to.id === b.dataset.hint).map((h) => h.store.id); return select(ids, { keepFocus: true, bulk: true }); }
    switch (b.dataset.act) {
      case "clear": return S.bulk && S.focus ? select([S.focus]) : select([]);
      case "cancel": return setMode("select");
      case "lines": S.allLines = !S.allLines; return render();
      case "zoom": return zoomTo(l.id);
      case "move": return setMode("move");
      case "rename": S.renaming = l.id; renderCard(); $("rename").focus(); return $("rename").select();
      case "pick": return setMode("pick");
      case "viahubs": return select([...S.sel, ...S.viaHubs], { keepFocus: true, bulk: true });
      case "storesonly": return select([...S.sel].filter((id) => plan.get(id).type === "T"), { keepFocus: true, bulk: true });
      case "neardcs": return zoomToDCs();
      case "more": S.addTo = true; return setMode("group");
      case "sendany": { const v = $("anyDC").value; return v ? send(v) : $("anyDC").focus(); }
      case "unlock": return changed(plan.unlock(l.id));
      case "close": return changed(plan.close(l.id));
      case "hints": S.hints = S.hints ? null : plan.hints(l.id); return render();
    }
  });
  function renderDCs() {
    const rows = [...plan.load().values()].sort((a, b) => b.pct - a.pct);
    $("dcs").innerHTML = rows.map((u) => `<button class="dc ${u.status} ${S.focus === u.dc.id ? "sel" : ""}" data-id="${u.dc.id}">${u.status === "over" ? badge(`${Math.round(u.pct)}%`, "over") : ""}<b>${esc(short(u.dc))}</b><em>${u.status === "over" ? `Over by ${num(u.used - u.dc.capacity)}` : `${Math.round(u.pct)}%`}</em>
      <span>${num(u.used)} of ${num(u.dc.capacity)}${u.status === "over" ? "" : " locations"}</span><span>${money(u.dc.inventory)} · ${num(u.dc.skus / 1000)}K SKUs</span>${meter(u.pct)}</button>`).join("");
  }
  $("dcs").onclick = (e) => { const b = e.target.closest(".dc"); if (b) { select([b.dataset.id]); zoomTo(b.dataset.id); } };
  function renderLog() {
    const item = (h) => `<li>${esc(h.label.replace(" Distribution Center", " DC"))}<small>${h.reassigned.length ? plural(h.reassigned.length, "location") + " changed parent" : "No other location changed parent"}</small></li>`;
    $("logCount").textContent = plan.history.length ? `(${plan.history.length})` : "";
    const open = [...plan.history].reverse().map(item).join("");
    const done = plan.commits.map((c, i) => `<li class="commit"><b>Commit ${i + 1}</b><small>${plural(c.edits, "change")}, ${plural(c.reassigned, "location")} reassigned, ${c.addedMiles >= 0 ? "+" : "−"}${num(Math.abs(c.addedMiles))} mi</small>
      ${c.dcs.slice().sort((a, b) => (b.before || 0) - (a.before || 0)).slice(0, 5).map((d) => `<small>${esc(d.name.replace(" Distribution Center", " DC"))} ${d.before === null ? "added" : d.before + "%"} → ${d.after}%</small>`).join("")}</li>`).reverse().join("");
    $("log").innerHTML = open + done || `<li class="empty">No changes yet. Add, move or reassign a location to start a plan.</li>`;
  }
  document.querySelector(".subtabs").onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    document.querySelectorAll(".subtabs button").forEach((x) => x.classList.toggle("on", x === b));
    $("dcs").hidden = b.dataset.list !== "dcs"; $("log").hidden = b.dataset.list !== "log";
  };

  // ---- actions ----
  function select(ids, { keepFocus = false, bulk = false, viaHubs = [] } = {}) {
    saveName();
    S.allLines = false; S.recent = [];
    S.sel = new Set(ids); S.cust = null; S.bulk = bulk && ids.length > 0; S.viaHubs = viaHubs;
    if (!keepFocus) {
      const l = single(), next = l && l.type === "D" ? l.id : null;
      if (next !== S.focus) S.hints = null;
      S.focus = next;
    }
    $("panel").scrollTop = 0;
    render();
  }
  function send(parentId) {
    const from = S.focus, r = plan.reassign([...S.sel], parentId);
    if (r.skipped.length) alertBox(`${plural(r.skipped.length, "hub")} left where ${r.skipped.length === 1 ? "it was" : "they were"}`, "Only a DC can serve a hub or super hub.", "info");
    const p = plan.get(parentId);
    if (!r.changed.length) { if (!r.skipped.length) alertBox(`${short(p)} already serves ${S.sel.size === 1 ? "it" : "them"}`, "Click a different DC.", "info"); setMode("select"); return; }
    alertBox(`${plural(r.reassigned.length, "location")} sent to ${short(p)}`, "These choices are locked, so later changes won't move them.", "good");
    S.sel = new Set(from ? [from] : S.bulk ? [] : [...S.sel]); S.bulk = false; S.viaHubs = [];
    S.recent = r.reassigned;                                        // keep their new lines in view
    setMode("select", true);
    changed(r);
  }
  function zoomTo(id) {
    const l = plan.get(id), pts = [l, ...plan.children(id)];
    if (l.type !== "D" && mineFor === l.id && mine.length) pts.push(...mine);      // a store or hub: fit its customers
    else if (l.parent) pts.push(plan.get(l.parent));
    const xs = pts.map((p) => mx(p.lon)), ys = pts.map((p) => my(p.lat)), pad = l.type === "D" ? 60000 : 5000;
    return view.goTo(new Extent({ xmin: Math.min(...xs) - pad, xmax: Math.max(...xs) + pad, ymin: Math.min(...ys) - pad, ymax: Math.max(...ys) + pad, spatialReference: SR }), { duration: 700 }).catch((e) => { if (e.name !== "AbortError" && e.name !== "view:goto-interrupted") console.error(e); });
  }
  function zoomToDCs() {
    const items = [...S.sel].map((id) => plan.get(id)), near = destinations(items).map((o) => o.p), now = items.map((l) => plan.dcOf(l)).filter(Boolean);
    const pts = [...items, ...near, ...now], xs = pts.map((p) => mx(p.lon)), ys = pts.map((p) => my(p.lat)), pad = 90000;
    return view.goTo(new Extent({ xmin: Math.min(...xs) - pad, xmax: Math.max(...xs) + pad, ymin: Math.min(...ys) - pad, ymax: Math.max(...ys) + pad, spatialReference: SR }), { duration: 700 }).catch(() => {});
  }
  const GUIDE = {
    select: "", group: "Hold the mouse button and draw around the locations you want", move: "Drag a location to move it. Drag empty map to pan.",
    add: "Click the map to place it", pick: "Click the DC, super hub or hub that should serve them"
  };
  const CURSOR = { group: "crosshair", add: "crosshair", pick: "crosshair", move: "grab" };
  let guide = "";
  function showGuide(over) {                                       // over: the DC or hub under the pointer while a group is waiting
    let g = GUIDE[S.mode];
    if (S.mode === "group" && S.focus) g = `Draw around locations served by ${short(plan.get(S.focus))}`;
    if (waitingForDC()) {
      const items = [...S.sel].map((id) => plan.get(id)), st = stores(items), them = items.length === 1 ? "it" : "them";
      g = `${num(items.length)} selected. Click the ${st.length ? "DC, super hub or hub" : "DC"} that should serve ${them}`;
      if (over) {
        const go = (over.type === "D" ? items : st).filter((l) => l.parent !== over.id && l.id !== over.id);
        g = go.length ? `Send ${num(go.length)}${go.length < items.length && over.type !== "D" ? ` ${go.length === 1 ? "store" : "stores"}` : ""} to ${short(over)}: ${effect(over, go.length).text}`
          : over.type !== "D" && !st.length ? "Hubs and super hubs can only go to a DC" : `${short(over)} already serves ${them}`;
      }
    }
    const t = g ? `${g}. Esc to cancel.`.replace("..", ".") : "";
    if (t !== guide) $("guide").textContent = guide = t;
  }
  view.on("pointer-move", (e) => {
    if (!waitingForDC()) return;
    const d = pickAt(e.x, e.y, "DSH");
    mapEl.style.cursor = d ? "pointer" : "";
    showGuide(d);
  });
  function setMode(mode, quiet) {
    S.mode = mode;
    if (mode !== "add") { S.addType = null; S.draftAdd = null; }
    if (mode !== "group") S.addTo = false;
    if (mode === "add") S.cust = null;
    document.querySelectorAll("#tools [data-mode]").forEach((b) => b.classList.toggle("on", b.dataset.mode === mode && (mode !== "add" || b.dataset.type === S.addType)));
    mapEl.style.cursor = CURSOR[mode] || "";
    $("alerts").classList.toggle("aside", mode !== "select");        // never block drawing or placing
    showGuide();
    if (!quiet) render();
  }
  $("tools").onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.id === "undo") return undo();
    if (b.id === "reset") return reset();
    if (b.dataset.mode === "add") {
      const t = b.dataset.type, d = DEFAULTS[t];
      S.addType = t; S.sel.clear(); S.bulk = false; S.focus = null; S.hints = null;
      S.draftAdd = { name: "", skus: d.skus, sales: d.sales, capacity: d.capacity || 0, reach: d.reach || 0, serves: d.serves || 0 };
    }
    setMode(b.dataset.mode);
  };
  function undo() {
    if (plan.history.length) return changed(plan.undo());
    const c = plan.uncommit();                                     // nothing left to undo here: reopen the last commit
    if (!c) return;
    alertBox("Last commit reopened", "Its changes are back in the plan. Undo again to step through them.", "info");
    sync(c.ids); render(); checkCapacity(); tellRouting();
  }
  function commit() {
    saveName();
    const c = plan.commit();
    if (!c) return;
    tellRouting();
    S.sel.clear(); S.cust = null; S.focus = null; S.hints = null; S.bulk = false; S.viaHubs = []; S.recent = [];
    setMode("select", true); const drawn = sync(c.ids); render(); checkCapacity();
    const dc = c.dcs.filter((d) => d.before !== null).sort((a, b) => b.before - a.before).slice(0, 2).map((d) => `${d.name.replace(" Distribution Center", " DC")} ${d.before}% → ${d.after}%`).join(", ");
    alertBox(`Changes committed for this session`, `${plural(c.reassigned, "location")} reassigned.${dc ? ` ${dc}.` : ""} Ready for the next market.`, "good", window.BBRoutesBehind?.() ? { label: "Update routes", run: () => $("tabRouting").click() } : null);
    if (view.scale < homeScale) drawn.then(() => view.goTo({ center: view.center, scale: Math.sqrt(view.scale * homeScale) }, { duration: 900 })).catch(() => {});   // halfway, in zoom levels
  }
  $("commit").onclick = commit;
  function reset() {
    const ids = new Set(plan.touched());
    const kids = [...ids].flatMap((id) => plan.children(id).map((c) => c.id));
    plan.reset(); S.sel.clear(); S.cust = null; S.focus = null; S.hints = null; S.bulk = false; S.viaHubs = []; $("alerts").innerHTML = "";
    setMode("select", true); sync([...ids, ...kids]); render(); S.overBefore = new Set(); checkCapacity(true);
  }
  window.addEventListener("keydown", (e) => {
    if (document.querySelector("dialog[open]")) return;
    if (document.body.classList.contains("routing") || document.body.classList.contains("service")) { if (!e.ctrlKey && !e.metaKey && !e.target.closest("input, select") && "hp".includes(e.key.toLowerCase())) (e.key.toLowerCase() === "h" ? toggleTop : togglePanel)(); return; }   // routing.js and service.js have their own keys
    if (e.target.closest("input, select")) { if (e.key === "Escape") { S.renaming = null; setMode("select"); } return; }
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === "z") { e.preventDefault(); return undo(); }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (k === "escape") return S.mode === "select" ? select([]) : setMode("select");
    if (k === "h") toggleTop(); else if (k === "p") togglePanel(); else if (k === "v") setMode("select"); else if (k === "l" || k === "g") setMode("group"); else if (k === "m") setMode("move");
  });

  // ---- map input ----
  // Finds the location under a screen point. Bigger tiers win when icons overlap.
  function pickAt(x, y, types = "DSHT") {
    const res = view.extent.width / view.width, ext = view.extent;
    const showStores = view.scale <= STORE_SCALE;
    let best = null;
    for (const l of plan.all()) {
      if (!types.includes(l.type) || (l.type === "T" && !showStores && !related.has(l.id))) continue;
      const r = { D: 20, S: 15, H: 11, T: 9 }[l.type];
      const d = Math.hypot((mx(l.lon) - ext.xmin) / res - x, (ext.ymax - my(l.lat)) / res - y);
      if (d > r) continue;
      const rank = "DSHT".indexOf(l.type);
      if (!best || rank < best.rank || (rank === best.rank && d < best.d)) best = { l, rank, d };
    }
    return best && best.l;
  }
  view.on("click", (e) => {
    if (e.button !== 0) return;
    if (S.mode === "add") {
      const d = S.draftAdd, p = e.mapPoint;
      const r = plan.add(S.addType, latOf(p.y), lonOf(p.x), { ...d, name: d.name || undefined });
      setMode("select", true);
      S.recent = []; S.sel = new Set([r.id]); S.focus = S.sel.size && plan.get(r.id).type === "D" ? r.id : null;
      alertBox(`${plan.get(r.id).name} added`, r.reassigned.length ? `${plural(r.reassigned.length, "location")} reassigned to it.` : "No other location changed.", "good");
      return changed(r);
    }
    if (S.mode === "pick") {
      const p = pickAt(e.x, e.y, "DSH");
      return p ? send(p.id) : undefined;
    }
    if (waitingForDC() && !e.native?.shiftKey) {                   // a group is selected: clicking a DC, super hub or hub reassigns it
      const p = pickAt(e.x, e.y, "DSH");
      if (p) return send(p.id);
      if (!pickAt(e.x, e.y)) return;                               // a stray click on empty map keeps the selection
    }
    const l = pickAt(e.x, e.y);
    if (e.native?.shiftKey && l && l.type !== "D") {
      const ids = new Set([...S.sel].filter((id) => plan.get(id).type !== "D"));
      if (ids.has(l.id)) ids.delete(l.id); else ids.add(l.id);
      return select([...ids], { keepFocus: true, bulk: true });
    }
    const cu = l ? null : pickCustomer(e.x, e.y);
    if (cu) { S.sel.clear(); S.focus = null; S.hints = null; S.cust = cu; S.bulk = false; S.allLines = false; $("panel").scrollTop = 0; return render(); }
    if (l) return select([l.id], { keepFocus: !!S.focus && l.type !== "D" && plan.dcOf(l)?.id === S.focus });
    select([]);
  });
  view.on("double-click", (e) => { if (S.mode !== "select") e.stopPropagation(); });

  let drag = null, down = null;           // the drag event reports its origin a few pixels late, so use the press point
  view.on("pointer-down", (e) => { down = { x: e.x, y: e.y }; });
  const inside = (x, y, ring) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, yi] = ring[i], [xj, yj] = ring[j]; if (yi > y !== yj > y && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
  view.on("drag", (e) => {
    if (e.action === "start") {
      if (S.mode === "move") { const o = down || e.origin, l = pickAt(o.x, o.y); drag = l ? { kind: "move", l, kids: plan.children(l.id) } : null; }
      else if (S.mode === "group") { const p = view.toMap(down || e.origin); drag = { kind: "group", ring: [[p.x, p.y]], add: S.addTo || !!e.native?.shiftKey }; }
      else drag = null;
    }
    if (!drag) return;
    e.stopPropagation();
    const p = view.toMap({ x: e.x, y: e.y });
    if (p) {
      L.draw.removeAll();
      if (drag.kind === "group") {
        drag.ring.push([p.x, p.y]);
        L.draw.add(new Graphic({ geometry: { type: "polygon", rings: [[...drag.ring, drag.ring[0]]], spatialReference: SR }, symbol: { type: "simple-fill", color: [255, 255, 255, 0.14], outline: { color: "#fff", width: 2 } } }));
      } else {
        const at = { lat: latOf(p.y), lon: lonOf(p.x) }, par = plan.get(drag.l.parent);
        [...drag.kids, ...(par ? [par] : [])].forEach((k) => L.draw.add(new Graphic({ geometry: ln(at, k), symbol: { type: "simple-line", style: "dash", color: [255, 255, 255, 0.55], width: 1 } })));
        L.draw.add(new Graphic({ geometry: pt(at), symbol: pic(drag.l.type) }));
        drag.at = at;
      }
    }
    if (e.action !== "end") return;
    const d = drag; drag = null; L.draw.removeAll();
    if (d.kind === "move" && d.at) {
      const r = plan.move(d.l.id, d.at.lat, d.at.lon);
      S.recent = []; S.sel = new Set([d.l.id]); S.focus = d.l.type === "D" ? d.l.id : null; S.hints = null;
      setMode("select", true);
      alertBox(`${short(d.l)} moved`, r.reassigned.length ? `${plural(r.reassigned.length, "location")} changed parent.` : "No location changed parent.", "good");
      return changed(r);
    }
    if (d.kind === "group") {
      // Spokes are whatever a DC delivers to directly: stores, hubs and super hubs. Hub-served stores follow their hub.
      const within = (pool) => pool.filter((l) => l.type !== "D" && inside(mx(l.lon), my(l.lat), d.ring));
      let hit = S.focus ? within(plan.children(S.focus)) : [], via = [];
      if (!hit.length) {                                           // no DC selected, or none of its locations are in the shape
        const all = within(plan.all()), direct = (l) => plan.get(l.parent)?.type === "D";
        hit = all.filter(direct); via = all.filter((l) => !direct(l));
        if (!hit.length) { hit = via; via = []; }
      }
      const kept = d.add ? [...S.sel].filter((id) => plan.get(id).type !== "D") : [];
      const viaHubs = [...new Set([...(d.add ? S.viaHubs : []), ...via.map((l) => l.id)])];
      setMode("select", true);
      if (!hit.length && !kept.length) { alertBox("Nothing in that area", "Try drawing a larger shape.", "info"); return render(); }
      const ids = [...new Set([...kept, ...hit.map((l) => l.id)])];
      select(ids, { keepFocus: true, bulk: true, viaHubs });
    }
  });

  // ---- start ----
  reactiveUtils.watch(() => view.stationary, (still) => { if (still) showCustomers(); });
  const homeScale = view.scale;
  render(); checkCapacity(true); showCustomers();
  $("boot").remove();
})();

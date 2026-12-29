// =====================================================================================
// Ned's Sheds & Sleds · Planning to Routing. No map code.
// Compares the committed plan with the plan the routes were built for, moves the stops
// between DCs, fits them on trucks, and lists the routes that need new roads.
// A location keeps its own delivery days and sizes when it changes DC.
// Nothing is written anywhere; a refresh goes back to the original week.
// =====================================================================================
(function () {
  const { Week, DAYS, miles } = window.BBRouting;
  const KIND = { T: "STORE", H: "HUB", S: "SH" }, SVC = { STORE: 18, HUB: 35, SH: 60 };
  const WEIGHT = { SUN: 0.7, MON: 1.05, TUE: 0.95, WED: 0.95, THU: 1.2, FRI: 1, SAT: 0.85 }, NEW_DAYS = ["MON", "TUE", "WED", "THU", "FRI", "SAT"];
  const BOX = 4200, TRAILER = 12000, MOST_STOPS = 14, NEW_TRUCK = 240;
  const SOLO = { drive: 585, duty: 780 }, TEAM = { drive: 1050, duty: 1110 };        // room left under the legal limits, since these are estimates
  // Same drive-time estimate the weekly loads were planned with
  const est = (a, b) => { const r = miles(a.lat, a.lon, b.lat, b.lon) * 1.25; return r / (r < 8 ? 32 : 32 + 22 * Math.min(1, (r - 8) / 40)) * 60; };
  const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);

  // Everything a DC delivers to directly, from a set of planning locations. A hub's volume includes the stores it feeds.
  function spokes(locations) {
    const out = new Map(), all = new Map(); for (const l of locations) all.set(l.id, l);
    const fed = new Map();
    for (const l of all.values()) if (!l.closed && l.type === "T") fed.set(l.parent, (fed.get(l.parent) || 0) + l.value);
    for (const l of all.values()) {
      if (l.closed || l.type === "D") continue;
      const p = all.get(l.parent);
      if (!p || p.closed || p.type !== "D") continue;
      out.set(l.id, { id: l.id, type: l.type, name: l.name, city: l.city, state: l.state, lat: l.lat, lon: l.lon, dc: p.id, value: l.type === "T" ? l.value : l.own + (fed.get(l.id) || 0) });
    }
    return out;
  }
  const same = (a, b) => a && b && a.dc === b.dc && a.lat === b.lat && a.lon === b.lon && Math.abs(a.value - b.value) < 1;
  function diff(from, to) {
    const out = [];
    for (const id of new Set([...from.keys(), ...to.keys()])) { const a = from.get(id), b = to.get(id); if (!same(a, b)) out.push({ id, a, b }); }
    return out.sort((x, y) => (x.id < y.id ? -1 : 1));
  }
  // Names a plan by how it differs from the original, so the same plan is recognized again
  const signature = (base, to) => diff(base, to).map(({ id, b }) => (b ? `${id}>${b.dc}@${b.lat.toFixed(4)},${b.lon.toFixed(4)}/${Math.round(b.value / 100)}` : `${id}>-`)).join(";");
  const dcsIn = (d) => [...new Set(d.flatMap(({ a, b }) => [a && a.dc, b && b.dc]).filter(Boolean))].sort();

  // Works out the new loads. data: Map of DC id to its current week. Returns, per DC, the routes to solve and the rest.
  function plan(changes, from, data) {
    const adds = new Map(), cuts = new Map(), sizes = new Map(), noRoutes = [];
    const put = (m, dc, x) => (m.has(dc) || m.set(dc, []), m.get(dc).push(x));
    const dropsOf = (dc, id) => data.get(dc).routes.flatMap((r) => r.stops.filter((s) => s.id === id).map((s) => ({ day: r.day, items: s.items, skus: s.skus })));
    const perDollar = (dc) => { let i = 0, v = 0; for (const r of data.get(dc).routes) for (const s of r.stops) { i += s.items; } for (const l of from.values()) if (l.dc === dc) v += l.value; return i / v; };
    for (const { id, a, b } of changes) {
      const had = a && data.has(a.dc) ? dropsOf(a.dc, id) : [];
      if (a && data.has(a.dc) && b && a.dc === b.dc && a.lat === b.lat && a.lon === b.lon) { put(sizes, a.dc, { id, f: b.value / a.value }); continue; }   // same place, different volume
      if (a && data.has(a.dc)) put(cuts, a.dc, id);
      if (!b) continue;
      if (!data.has(b.dc)) { noRoutes.push(id); continue; }
      const f = a && a.value ? b.value / a.value : 1, t = KIND[b.type], w = sum(NEW_DAYS, (d) => WEIGHT[d]);
      const drops = had.length ? had.map((d) => ({ ...d, items: Math.round(d.items * f), skus: Math.round(d.skus * f) }))
        : NEW_DAYS.map((day) => { const items = Math.max(20, Math.round(b.value * perDollar(b.dc) * WEIGHT[day] / w)); return { day, items, skus: Math.round(items * 0.58) }; });
      for (const d of drops) put(adds, b.dc, { day: d.day, stop: { id, t, lat: +b.lat.toFixed(6), lon: +b.lon.toFixed(6), items: d.items, skus: d.skus, svc: SVC[t] } });
    }
    const out = new Map();
    for (const dc of new Set([...adds.keys(), ...cuts.keys(), ...sizes.keys()])) out.set(dc, fit(data.get(dc), new Set(cuts.get(dc) || []), adds.get(dc) || [], new Map((sizes.get(dc) || []).map((s) => [s.id, s.f]))));
    return { dcs: out, noRoutes, solve: sum([...out.values()], (x) => x.solve.length) };
  }

  function fit(data, cut, adds, sizes) {
    const dc = data.dc, solve = [], keep = [], dropped = [];
    for (const day of DAYS) {
      const runs = data.routes.filter((r) => r.day === day).map((r) => ({ r, stops: [...r.stops], drive: r.drive, changed: false }));
      const todo = adds.filter((a) => a.day === day).map((a) => a.stop), at = (x, i) => (i < 0 || i >= x.stops.length ? dc : x.stops[i]);
      const load = (x) => sum(x.stops, (s) => s.items), svc = (x) => sum(x.stops, (s) => s.svc);
      const takeOut = (x, i) => { const p = at(x, i - 1), s = x.stops[i], n = at(x, i + 1); x.drive = Math.max(0, x.drive - (est(p, s) + est(s, n) - est(p, n))); x.stops.splice(i, 1); x.changed = true; };
      for (const x of runs) for (let i = x.stops.length - 1; i >= 0; i--) if (cut.has(x.stops[i].id)) takeOut(x, i);
      // hubs that now feed more or fewer stores
      for (const x of runs) {
        let grew = false;
        x.stops = x.stops.map((s) => { const f = sizes.get(s.id); if (!f) return s; grew = grew || f > 1; return { ...s, items: Math.max(20, Math.round(s.items * f)), skus: Math.max(12, Math.round(s.skus * f)) }; });
        if (grew && load(x) > x.r.cap) { const i = x.stops.findIndex((s) => sizes.get(s.id) > 1); if (x.stops.length > 1) { todo.push(x.stops[i]); takeOut(x, i); } }
      }
      const room = (x) => (x.r && x.r.overnight ? null : (x.r ? x.r.driver2 : x.team) ? TEAM : SOLO);
      const best = (s, pool) => {
        let win = null;
        for (const x of pool) {
          const lim = room(x), box = !x.big && (!x.r || x.r.kind !== "53 ft trailer");
          if (!lim || !box || !x.stops.length || x.stops.length >= MOST_STOPS || load(x) + s.items > BOX) continue;
          for (let i = 0; i <= x.stops.length; i++) {
            const p = at(x, i - 1), n = at(x, i), more = est(p, s) + est(s, n) - est(p, n), drive = x.drive + more;
            if (drive > lim.drive || drive + svc(x) + s.svc + 30 > lim.duty) continue;
            if (!win || more < win.more) win = { x, i, more };
          }
        }
        return win;
      };
      const place = (w, s) => { w.x.stops.splice(w.i, 0, s); w.x.drive += w.more; w.x.changed = true; };
      // farthest first, so any new truck starts with the stop that needs it most
      for (const s of todo.sort((a, b) => est(dc, b) - est(dc, a))) {
        const out = 2 * est(dc, s), w = s.t === "SH" ? null : best(s, runs);
        if (w && w.more < out + NEW_TRUCK) place(w, s);
        else runs.push({ r: null, stops: [s], drive: out, changed: true, team: out > SOLO.drive, big: s.t === "SH" || s.items > BOX });
      }
      // a run that lost most of its stops is folded into the others when they have room
      for (const x of runs.filter((x) => x.changed && x.r && !x.r.overnight && x.stops.length && x.stops.length <= 3 && x.stops.length < x.r.stops.length && x.stops.every((s) => s.t !== "SH")).sort((a, b) => a.stops.length - b.stops.length)) {
        const others = runs.filter((y) => y !== x), was = others.map((y) => [y, [...y.stops], y.drive, y.changed]); let more = 0, all = true;
        for (const s of x.stops) { const w = best(s, others); if (!w) { all = false; break; } more += w.more; place(w, s); }
        if (all && more < x.drive + NEW_TRUCK / 2) { x.stops = []; x.changed = true; } else for (const [y, st, d, c] of was) { y.stops = st; y.drive = d; y.changed = c; }
      }
      let next = Math.max(0, ...runs.filter((x) => x.r).map((x) => +x.r.id.split("-").pop()));
      for (const x of runs) {
        if (!x.stops.length) { if (x.r) dropped.push(x.r); continue; }
        const r = x.r || { id: `${dc.id}-${day}-${String(++next).padStart(2, "0")}`, day, dc: dc.id, driver: null, driver2: null, truck: `NS-${dc.id.slice(3)}${200 + next}`, kind: x.big ? "53 ft trailer" : "26 ft box truck", cap: x.big ? TRAILER : BOX, start: x.big ? 285 : x.team ? 240 : 330, fresh: true };
        const route = { ...r, stops: x.stops };
        const ids = (a) => a.map((s) => `${s.id}${s.lat}${s.lon}`).sort().join();
        if (!x.r || x.changed && ids(x.r.stops) !== ids(x.stops)) solve.push(route); else keep.push(x.stops.some((s, i) => s !== x.r.stops[i]) ? route : x.r);
      }
    }
    return { data, solve, keep, dropped };
  }

  // Turns the solved routes into a legal week: second drivers, overnight rests and names
  function staff(data, solved, keep, rows) {
    const week = new Week({ ...data, routes: [...keep, ...solved] }, rows), span = (r) => { const n = Math.ceil((week.schedule(r).end + 1) / 1440); return Array.from({ length: n }, (_, k) => (DAYS.indexOf(r.day) + k) % 7); };
    const done = [], names = new Map(), pool = [...new Set(data.routes.flatMap((r) => [r.driver, r.driver2]).filter(Boolean))];
    const busy = (r) => [r.driver, r.driver2].filter(Boolean).forEach((n) => { if (!names.has(n)) names.set(n, new Set()); span(r).forEach((d) => names.get(n).add(d)); });
    keep.forEach(busy);
    const more = "Alex Avery Blake Casey Drew Ellis Harper Jamie Jordan Kendall Logan Morgan Parker Quinn Reese Riley Rowan Sawyer Skyler Taylor".split(" ").flatMap((a) => ["Ackerman", "Brandt", "Corwin", "Dalton", "Emerson"].map((b) => `${a} ${b}`));
    const free = (days, not) => {
      const ok = (n) => n !== not && !days.some((d) => names.get(n)?.has(d)) && (names.get(n)?.size || 0) + days.length <= 5;
      return pool.filter(ok).sort((a, b) => (names.get(a)?.size || 0) - (names.get(b)?.size || 0))[0] || more.find((n) => !pool.includes(n) && ok(n)) || more[0];
    };
    for (const x of solved) {
      const svc = sum(x.stops, (s) => s.svc), duty = x.drive + svc + (x.drive > 480 ? 30 : 0), solo = x.drive <= 655 && duty <= 835;
      let r = { ...x, driver2: solo ? null : x.driver2 || "?" };
      if (!solo && (r.start + x.drive + svc > 1430 || x.drive > 1300)) r.overnight = true; else delete r.overnight;
      const days = span(r), can = (n) => n && n !== "?" && !days.some((d) => names.get(n)?.has(d));
      r = { ...r, driver: can(r.driver) ? r.driver : free(days) };
      if (r.driver2) r.driver2 = can(r.driver2) && r.driver2 !== r.driver ? r.driver2 : free(days, r.driver);
      busy(r); done.push(r);
    }
    return done;
  }

  const key = (r) => `${r.day}|${r.start}|${r.stops.map((s) => `${s.id}@${s.lat},${s.lon}`).sort().join()}`;
  const answers = new Map();                                       // solved this session, so trying again never pays twice
  async function run(p, solve, rows, tick) {
    const jobs = [...p.dcs.values()].flatMap((x) => { const w = new Week(x.data, rows); return x.solve.map((r) => ({ x, w, r })); });
    const made = new Map(), failed = []; let i = 0, n = 0, halt = null;
    const one = async ({ w, r }) => {
      const { ax, ...rest } = r; void ax;
      const job = { r: rest, begun: false, done: [], from: { lon: w.dc.lon, lat: w.dc.lat }, min: 0, todo: r.stops.map(({ min, mi, status, extra, ...s }) => s), leave: r.start, lays: [] };
      const f = w.finish(job, await solve(w.params(job)));
      for (const k of ["rerouted", "blocked", "cutAt", "done", "rest", "lays", "closure"]) delete f[k];
      return { ...f, updated: true };
    };
    const worker = async () => {
      while (i < jobs.length && !halt) {
        const j = jobs[i++], k = key(j.r);
        try {
          for (let go = 0; !answers.has(k); go++) try { answers.set(k, await one(j)); } catch (e) { if (e.stop || go) throw e; }
          const a = answers.get(k), size = new Map(j.r.stops.map((s) => [s.id, s]));      // sizes and crew can differ even when the roads are the same
          made.set(j.r, { ...j.r, stops: a.stops.map((s) => ({ ...s, items: size.get(s.id).items, skus: size.get(s.id).skus })), drive: a.drive, miles: a.miles, line: a.line, updated: true });
        } catch (e) { if (e.stop) halt = e; else failed.push(`${j.r.truck}: ${e.message}`); }
        tick(++n, jobs.length);
      }
    };
    await Promise.all([1, 2, 3, 4].map(worker));
    if (halt) throw halt;
    if (failed.length) throw new Error(`${failed.length} of ${jobs.length} routes had no answer (${failed[0]}). The rest are kept, so trying again only solves those`);
    const out = new Map();
    for (const [dc, x] of p.dcs) {
      const routes = [...x.keep, ...staff(x.data, x.solve.map((r) => made.get(r)), x.keep, rows)];
      routes.sort((a, b) => DAYS.indexOf(a.day) - DAYS.indexOf(b.day) || (a.id < b.id ? -1 : 1));
      out.set(dc, { ...x.data, planned: routes.length, routes });
    }
    return out;
  }
  const figures = (d) => ({ runs: d.routes.length, stops: sum(d.routes, (r) => r.stops.length), miles: sum(d.routes, (r) => r.miles), drive: sum(d.routes, (r) => r.drive), crews: sum(d.routes, (r) => (r.driver2 ? 2 : 1)) });

  // ---- saved results (IndexedDB), so a rehearsed change can be shown with no connection ----
  const db = () => new Promise((ok, no) => { const q = indexedDB.open("bobs-blinkers", 1); q.onupgradeneeded = () => q.result.createObjectStore("weeks"); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
  async function tx(mode, f) { const d = await db(); try { return await new Promise((ok, no) => { const t = d.transaction("weeks", mode), r = f(t.objectStore("weeks")); t.oncomplete = () => ok(r && r.result); t.onerror = t.onabort = () => no(t.error); }); } finally { d.close(); } }
  // Truck numbers in the route files (and in results saved before the rebrand) start with BB. The app shows NS.
  const brand = (rs) => { for (const r of rs) if (typeof r === "object") r.truck = r.truck.replace(/^BB-/, "NS-"); return rs; };
  // Only routes that differ from the original file are stored
  const pack = (now, first) => { const o = new Map(first.routes.map((r) => [r.id, r])); return { mark: figures(first).miles.toFixed(0), routes: now.routes.map((r) => (o.get(r.id) === r ? r.id : r)) }; };
  const unpack = (p, first) => { if (p.mark !== figures(first).miles.toFixed(0)) return null; brand(p.routes); const o = new Map(first.routes.map((r) => [r.id, r])); return { ...first, planned: p.routes.length, routes: p.routes.map((r) => (typeof r === "string" ? o.get(r) : r)) }; };
  const save = (sig, packed) => tx("readwrite", (s) => s.put(packed, sig));
  const saved = (sig) => tx("readonly", (s) => s.get(sig));

  window.BBLink = { spokes, diff, signature, dcsIn, plan, run, figures, pack, unpack, brand, save, saved };
})();

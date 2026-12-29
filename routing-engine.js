// =====================================================================================
// Ned's Sheds & Sleds · routing rules. No map code.
// Holds one DC's week of routes, works out where every truck is at a given minute,
// and re-routes around no-go areas. Routes are never changed in place: an edit makes
// new ones, so undo is just going back to the previous set. Nothing is written anywhere.
// Times are minutes after midnight at the DC.
// =====================================================================================
(function () {
  const DAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
  const DAY_NAMES = { SUN: "Sunday", MON: "Monday", TUE: "Tuesday", WED: "Wednesday", THU: "Thursday", FRI: "Friday", SAT: "Saturday" };
  const WEEK_OF = [2027, 0, 10];            // same typical week the routes were built for
  const LEGAL_DRIVE = 660, LEGAL_SHIFT = 840, BREAK_AFTER = 480, BREAK = 30, GRACE = 15, DAY = 1440;
  const LAY_BY = 960, HOME_BY = 1140, REST = 600, ROLL = 240;    // overnight runs: rest 10 h at the last stop done within 16 h, roll again from 4 AM
  const R = 6378137, RAD = Math.PI / 180;
  const mx = (lon) => R * lon * RAD, my = (lat) => R * Math.log(Math.tan(Math.PI / 4 + lat * RAD / 2));
  const lonOf = (x) => x / R / RAD, latOf = (y) => (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) / RAD;
  const miles = (la, lo, lb, lp) => {
    const x = Math.sin((lb - la) * RAD / 2) ** 2 + Math.cos(la * RAD) * Math.cos(lb * RAD) * Math.sin((lp - lo) * RAD / 2) ** 2;
    return 7917.5 * Math.asin(Math.sqrt(x));
  };
  const hash = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); h ^= h >>> 15; h = Math.imul(h, 2246822507); return ((h ^ (h >>> 13)) >>> 0) / 4294967296; };

  // ---- the line: packed as steps of [lon, lat] in 1/100,000 degree and seconds of driving ----
  const geo = new WeakMap();
  function path(r) {
    let g = geo.get(r);
    if (g) return g;
    const n = r.line.length / 3, x = new Float64Array(n), y = new Float64Array(n), s = new Float64Array(n), mi = new Float64Array(n);
    let a = 0, b = 0, c = 0, la = 0, lo = 0, run = 0;
    for (let i = 0; i < n; i++) {
      a += r.line[3 * i]; b += r.line[3 * i + 1]; c += r.line[3 * i + 2];
      const lon = a / 1e5, lat = b / 1e5;
      if (i) run += miles(la, lo, lat, lon);
      x[i] = mx(lon); y[i] = my(lat); s[i] = c; mi[i] = run; la = lat; lo = lon;
    }
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < n; i++) { if (x[i] < x0) x0 = x[i]; if (x[i] > x1) x1 = x[i]; if (y[i] < y0) y0 = y[i]; if (y[i] > y1) y1 = y[i]; }
    g = { n, x, y, s, mi, box: [x0, y0, x1, y1] };
    geo.set(r, g);
    return g;
  }
  // Position after a number of minutes of driving
  function along(r, min) {
    const g = path(r), t = Math.max(0, Math.min(g.s[g.n - 1], min * 60));
    let lo = 0, hi = g.n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (g.s[m] <= t) lo = m; else hi = m; }
    const w = g.s[hi] > g.s[lo] ? (t - g.s[lo]) / (g.s[hi] - g.s[lo]) : 0, f = (k) => k[lo] + (k[hi] - k[lo]) * w;
    return { i: lo, x: f(g.x), y: f(g.y), mi: f(g.mi), dx: g.x[hi] - g.x[lo], dy: g.y[hi] - g.y[lo] };
  }

  // ---- shapes, in Web Mercator ----
  const inside = (x, y, ring) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, yi] = ring[i], [xj, yj] = ring[j]; if (yi > y !== yj > y && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
  const boxOf = (ring) => { const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
  const cross = (ax, ay, bx, by, cx, cy, dx, dy) => {
    const o = (px, py, qx, qy, rx, ry) => Math.sign((qx - px) * (ry - py) - (qy - py) * (rx - px));
    return o(ax, ay, bx, by, cx, cy) !== o(ax, ay, bx, by, dx, dy) && o(cx, cy, dx, dy, ax, ay) !== o(cx, cy, dx, dy, bx, by);
  };
  // Does the route enter the shape after vertex `from`? Segments are tested too, since a straight highway has few vertices.
  function enters(r, ring, from = 0, to = Infinity) {
    const g = path(r), b = boxOf(ring);
    if (g.box[0] > b[2] || g.box[2] < b[0] || g.box[1] > b[3] || g.box[3] < b[1]) return false;
    for (let i = Math.max(1, from + 1); i < g.n && i <= to; i++) {
      const x0 = g.x[i - 1], y0 = g.y[i - 1], x1 = g.x[i], y1 = g.y[i];
      if (Math.max(x0, x1) < b[0] || Math.min(x0, x1) > b[2] || Math.max(y0, y1) < b[1] || Math.min(y0, y1) > b[3]) continue;
      if (inside(x1, y1, ring)) return true;
      for (let a = 0, c = ring.length - 1; a < ring.length; c = a++) if (cross(x0, y0, x1, y1, ring[c][0], ring[c][1], ring[a][0], ring[a][1])) return true;
    }
    return false;
  }
  // Miles of the route inside the shape after vertex `from` (used to check an answer, with room for line simplification)
  function milesInside(r, ring, from = 0) {
    const g = path(r); let m = 0;
    for (let i = from + 1; i < g.n; i++) if (inside((g.x[i] + g.x[i - 1]) / 2, (g.y[i] + g.y[i - 1]) / 2, ring)) m += g.mi[i] - g.mi[i - 1];
    return m;
  }
  function simplify(ring, tol) {
    const keep = new Set([0, ring.length - 1]), todo = [[0, ring.length - 1]];
    while (todo.length) {
      const [a, b] = todo.pop(); let k = -1, d = tol;
      const [ax, ay] = ring[a], [bx, by] = ring[b], len = Math.hypot(bx - ax, by - ay);
      for (let i = a + 1; i < b; i++) {
        const e = len ? Math.abs((bx - ax) * (ay - ring[i][1]) - (ax - ring[i][0]) * (by - ay)) / len : Math.hypot(ring[i][0] - ax, ring[i][1] - ay);
        if (e > d) { d = e; k = i; }
      }
      if (k > 0) { keep.add(k); todo.push([a, k], [k, b]); }
    }
    return ring.filter((_, i) => keep.has(i));
  }
  // The routing service allows a barrier to touch 2,000 streets. Closing every road that crosses the
  // edge seals the area just as well and touches far fewer, so the barrier is a thin fence, not the whole shape.
  function fence(ring, half = 35) {
    const out = [], n = ring.length;
    for (let i = 0; i < n; i++) {
      const [ax, ay] = ring[i], [bx, by] = ring[(i + 1) % n], d = Math.hypot(bx - ax, by - ay);
      if (d < 1) continue;
      const ux = (bx - ax) / d * half, uy = (by - ay) / d * half, p = (x, y) => [+lonOf(x).toFixed(6), +latOf(y).toFixed(6)];
      const q = [p(ax - ux - uy, ay - uy + ux), p(bx + ux - uy, by + uy + ux), p(bx + ux + uy, by + uy - ux), p(ax - ux + uy, ay - uy - ux)];
      out.push([...q, q[0]]);
    }
    return out;
  }

  class Week {
    constructor(data, rows) {
      this.dc = data.dc; this.mode = data.mode;
      this.places = new Map(rows.map((r) => [r[0], { id: r[0], name: r[1], type: r[2], lat: r[3], lon: r[4], city: r[5], state: r[6] }]));
      this.original = new Map(data.routes.map((r) => [r.id, r]));
      this.now = new Map(this.original);
      this.closures = []; this.held = []; this.history = []; this.commits = [];
      this.sched = new WeakMap(); this.delays = new Map(); this.planned = new Map();
      this.mark = `${data.routes.length}/${Math.round(data.routes.reduce((s, r) => s + r.miles, 0))}`;
      for (const r of data.routes) this.schedule(r, true).stops.forEach((s) => this.planned.set(`${r.day}|${s.id}`, s.arr));
      this.pickDelays(data.routes);
    }
    // Made-up dock delays, the same ones every time, so a few trucks each day are behind.
    // Trucks already planned close to the legal shift are left alone.
    pickDelays(routes) {
      for (const r of routes) {
        if (r.stops.length < 3 || hash(r.id + "late") > 0.18 || this.hours(r).shift > 750) continue;
        const s = r.stops[Math.floor(hash(r.id + "stop") * Math.min(3, r.stops.length - 1))];
        this.delays.set(`${r.day}|${s.id}`, 22 + Math.round(hash(r.id + "min") * 33));
      }
      this.sched = new WeakMap();
    }
    // Trucks in play on a day: those that leave that day, plus overnight runs still out from the day before.
    // Each route keeps its own clock, so a truck on its second day is at minute t + 1440.
    around(d) {
      const i = DAYS.indexOf(d), out = this.day(d);
      for (const k of [1, 2, 3]) out.push(...this.day(DAYS[(i + 7 - k) % 7]).filter((r) => r.overnight && !r.cancelled && this.schedule(r).end > DAY * k));
      return out;
    }
    off(r, d) { return DAY * ((DAYS.indexOf(d) - DAYS.indexOf(r.day) + 7) % 7); }
    // Stops where an overnight crew sleeps. A long run can need two nights.
    beds(r) {
      const out = new Set(r.lays || []), done = []; let svc = 0;
      if (!r.overnight || !r.stops.length) return out;
      r.stops.forEach((s) => { svc += s.svc; done.push(s.min + svc); });
      const all = r.drive + svc; let from = 0, i = 0;
      r.stops.forEach((s, k) => { if (out.has(s.id)) { from = done[k]; i = k + 1; } });
      i = Math.max(i, (r.done || 0) - 1);
      while (i < r.stops.length && !(out.size && all - from <= HOME_BY)) {
        let k = i; while (k + 1 < r.stops.length && done[k + 1] - from <= LAY_BY) k++;
        out.add(r.stops[k].id); from = done[k]; i = k + 1;
      }
      return out;
    }
    day(d) { return [...this.now.values()].filter((r) => r.day === d); }
    place(id) { return this.places.get(id); }

    // Arrival and departure for every stop. `plan` leaves the dock delays out.
    schedule(r, plan = false) {
      if (!plan && this.sched.has(r)) return this.sched.get(r);
      const beds = this.beds(r); let t = r.start, m = 0, rested = false; const segs = [], stops = [];
      r.stops.forEach((s, i) => {
        const arr = t + s.min - m, next = i + 1 < r.stops.length ? r.stops[i + 1].min : r.drive;
        let dep = arr + s.svc, late = plan ? 0 : this.delays.get(`${r.day}|${s.id}`) || 0, brk = 0;
        if (r.rest ? r.rest === s.id : !rested && !r.driver2 && r.drive > BREAK_AFTER && next > BREAK_AFTER && i >= (r.done || 0) - 1) { brk = BREAK; rested = true; }
        dep += late + brk;
        const bed = beds.has(s.id) ? dep : 0;
        if (bed) dep = Math.max(dep + REST, DAY * Math.ceil((dep + REST - DAY) / DAY) + ROLL);
        segs.push({ t0: t, t1: arr, m0: m, m1: s.min }); stops.push({ ...s, arr, dep, delay: late, brk, bed });
        t = dep; m = s.min;
      });
      const end = t + r.drive - m;
      segs.push({ t0: t, t1: end, m0: m, m1: r.drive });
      const out = { segs, stops, start: r.start, end };
      if (!plan) this.sched.set(r, out);
      return out;
    }
    hours(r) {
      const people = r.driver2 ? 2 : 1, s = this.schedule(r);
      // an overnight run is several working days with a legal rest between them; the longest one counts
      let drive = 0, shift = 0, m = 0, t = s.start;
      for (const x of s.stops) if (x.bed) { drive = Math.max(drive, x.min - m); shift = Math.max(shift, x.bed - t); m = x.min; t = x.dep; }
      drive = Math.max(drive, r.drive - m); shift = Math.max(shift, s.end - t);
      return { drive, shift, people, limit: LEGAL_DRIVE * people, over: !r.cancelled && (drive > LEGAL_DRIVE * people || (people === 1 && shift > LEGAL_SHIFT)), why: drive > LEGAL_DRIVE * people ? "drive" : "shift" };
    }
    // Everything there is to know about a truck at minute t
    at(r, t) {
      const s = this.schedule(r), done = s.stops.filter((x) => x.arr <= t).length;
      const left = s.stops.slice(done), here = done && t < s.stops[done - 1].dep ? s.stops[done - 1] : null;
      const phase = r.cancelled ? "cancelled" : t < s.start ? "before" : t >= s.end ? "after" : here ? "stop" : "drive";
      const seg = s.segs[Math.min(done, s.segs.length - 1)];
      const min = phase === "before" || phase === "cancelled" ? 0 : phase === "after" ? r.drive : here ? here.min : seg.m0 + (t - seg.t0);
      const lateOf = (x) => { const p = this.planned.get(`${r.day}|${x.id}`); return p === undefined ? 0 : Math.round(x.arr - p); };
      const next = left[0], ref = here || next || s.stops[s.stops.length - 1], late = ref ? Math.max(0, lateOf(ref)) : 0, h = this.hours(r);
      return {
        r, phase, asleep: !!(here && here.bed && t >= here.bed), min, done, left, here, next, late, end: s.end, start: s.start, stops: s.stops, lateOf, hours: h,
        items: left.reduce((a, x) => a + x.items, 0), skus: left.reduce((a, x) => a + x.skus, 0),
        state: phase === "cancelled" ? "cancelled" : r.blocked ? "blocked" : h.over ? "over" : late > GRACE ? "late" : "ok",
        pos: along(r, min), out: phase === "stop" || phase === "drive"
      };
    }

    // ---- no-go areas ----
    // Trucks that are on the road and inside the shape right now
    trapped(ring, day, t) { return this.around(day).map((r) => this.at(r, t + this.off(r, day))).filter((a) => a.out && inside(a.pos.x, a.pos.y, ring)); }
    holdsDC(ring) { return inside(mx(this.dc.lon), my(this.dc.lat), ring); }
    // What a shape does on the chosen days. The day on screen counts from minute t; other days count in full.
    preview(ring, days, day, t) {
      const out = { days: {}, routes: [], stops: 0 };
      const seen = new Set();
      for (const d of DAYS.filter((x) => days.includes(x))) {
        const hit = [];
        for (const r of this.around(d)) {
          if (r.cancelled || seen.has(r.id)) continue;
          const off = this.off(r, d), from = d === day ? t + off : off || -1, a = this.at(r, from);
          if (a.phase === "after") continue;
          const lost = a.left.filter((s) => inside(mx(s.lon), my(s.lat), ring));
          if (lost.length || enters(r, ring, a.phase === "before" ? 0 : a.pos.i)) { seen.add(r.id); hit.push({ r, from, lost: lost.map((s) => s.id) }); out.stops += lost.length; }
        }
        out.days[d] = hit; out.routes.push(...hit);
      }
      return out;
    }
    barriers(day) { return this.closures.filter((c) => c.days.includes(day)); }
    zones(r) {
      const i = DAYS.indexOf(r.day), n = r.overnight ? Math.ceil(this.schedule(r).end / DAY) : 1;
      return [...new Set(Array.from({ length: n }, (_, k) => this.barriers(DAYS[(i + k) % 7])).flat())];
    }
    snapshot(label) { this.history.push({ now: new Map(this.now), closures: [...this.closures], held: [...this.held], label }); }
    // Same idea as Planning: a commit is the new starting point for this session, and undo can reopen it
    commit() { if (!this.history.length) return null; const c = this.history; this.commits.push(c); this.history = []; return c; }
    undo() {
      if (!this.history.length && this.commits.length) { this.history = this.commits.pop(); return { reopened: true }; }
      const h = this.history.pop(); if (h) { this.now = h.now; this.closures = h.closures; this.held = h.held; } return h;
    }

    // Builds the request for a truck: keep what is done by minute t, then visit `todo` and go home
    job(r, t, todo) {
      const a = this.at(r, t), begun = a.phase !== "before", done = begun ? r.stops.slice(0, a.done) : [];
      const from = begun ? { lon: lonOf(a.pos.x), lat: latOf(a.pos.y) } : { lon: this.dc.lon, lat: this.dc.lat };
      return { r, begun, done, from, min: begun ? a.min : 0, todo, leave: Math.round(begun ? Math.max(t, a.here ? a.here.dep : t) : r.start), rest: (a.stops.slice(0, done.length).find((s) => s.brk) || {}).id, lays: a.stops.slice(0, done.length).filter((s) => s.bed).map((s) => s.id) };
    }
    params(job) {
      const { r, from, todo } = job, i = DAYS.indexOf(r.day);
      const pts = [{ id: "START", ...from }, ...todo, { id: "END", lon: this.dc.lon, lat: this.dc.lat }];
      const sr = { wkid: 4326 }, zones = this.zones(r).flatMap((c) => fence(c.ring));
      const p = {
        stops: JSON.stringify({ features: pts.map((s) => ({ geometry: { x: s.ax ?? s.lon, y: s.ay ?? s.lat, spatialReference: sr }, attributes: { Name: s.id, RouteName: r.id } })) }),
        travelMode: JSON.stringify(this.mode), startTime: Date.UTC(WEEK_OF[0], WEEK_OF[1], WEEK_OF[2] + i, 0, job.leave), startTimeIsUTC: "false",
        findBestSequence: String(todo.length > 1), preserveFirstStop: "true", preserveLastStop: "true",
        returnRoutes: "true", returnStops: "true", returnDirections: "false", outputLines: "esriNAOutputLineTrueShapeWithMeasure",
        outputGeometryPrecision: 10, outputGeometryPrecisionUnits: "esriMeters", ignoreInvalidLocations: "false", outSR: 4326
      };
      if (todo.length <= 1) { delete p.preserveFirstStop; delete p.preserveLastStop; }
      if (zones.length) p.polygonBarriers = JSON.stringify({ features: zones.map((z, k) => ({ geometry: { rings: [z], spatialReference: sr }, attributes: { Name: "No-go " + (k + 1), BarrierType: 0 } })) });
      return p;
    }
    // Joins the driven part of the old route to the answer from the routing service
    finish(job, answer, extra = {}) {
      const { r, done, todo, begun } = job, cost = this.mode.impedanceAttributeName, f = answer.routes?.features?.[0];
      if (!f?.geometry?.paths?.length) throw new Error("no route came back");
      const pts = f.geometry.paths.flat();
      if (pts.some((p) => p.length < 3 || !Number.isFinite(p[p.length - 1]))) throw new Error("the route came back without travel times");
      const at = new Map(answer.stops.features.map((s) => [s.attributes.Name, s.attributes]));
      const abs = []; let baseMi = 0;
      if (begun) {
        const p = along(r, job.min), g = path(r); let a = 0, b = 0, c = 0;
        for (let i = 0; i <= p.i; i++) { a += r.line[3 * i]; b += r.line[3 * i + 1]; c += r.line[3 * i + 2]; abs.push([a, b, c]); }
        abs.push([Math.round(lonOf(p.x) * 1e5), Math.round(latOf(p.y) * 1e5), Math.round(job.min * 60)]);
        baseMi = p.mi; void g;
      }
      const cutAt = Math.max(0, abs.length - 1);
      let run = 0; const legMi = [0];
      for (let i = 1; i < pts.length; i++) legMi.push(run += miles(pts[i - 1][1], pts[i - 1][0], pts[i][1], pts[i][0]));
      for (const p of pts) abs.push([Math.round(p[0] * 1e5), Math.round(p[1] * 1e5), Math.round((job.min + p[p.length - 1]) * 60)]);
      const line = []; let l = [0, 0, 0];
      for (const p of abs) { line.push(p[0] - l[0], p[1] - l[1], p[2] - l[2]); l = p; }
      let k = 0;
      const stops = todo.map((s) => { const x = at.get(s.id); if (!x || x["Cumul_" + cost] == null) throw new Error(`${s.id} is missing from the answer`); return { s, seq: x.Sequence, t: x["Cumul_" + cost] }; })
        .sort((x, y) => x.seq - y.seq).map(({ s, t }) => {
          while (k < pts.length - 1 && pts[k][pts[k].length - 1] < t - 1e-6) k++;
          return { ...s, min: +(job.min + t).toFixed(1), mi: +(baseMi + legMi[k]).toFixed(1) };
        });
      const total = f.attributes["Total_" + cost] ?? pts[pts.length - 1][pts[0].length - 1];
      const out = { ...r, stops: [...done, ...stops], drive: +(job.min + total).toFixed(1), miles: +(baseMi + run).toFixed(1), line, done: done.length, rest: job.rest, lays: job.lays, cutAt, rerouted: true, blocked: false, ...extra };
      const back = this.zones(r).reduce((m, c) => m + milesInside(out, c.ring, cutAt), 0);
      if (back > 0.5) throw new Error("the new route still runs through the closed area");
      return out;
    }
    cancel(r) { return { ...r, stops: [], drive: 0, miles: 0, line: [Math.round(this.dc.lon * 1e5), Math.round(this.dc.lat * 1e5), 0, 0, 0, 0], cancelled: true, rerouted: true, blocked: false, done: 0 }; }

    // Runs jobs a few at a time. solve(params) returns the service's answer.
    async run(jobs, solve, tick = () => {}, extra) {
      const made = [], failed = []; let i = 0, n = 0;
      const worker = async () => {
        while (i < jobs.length) {
          const j = jobs[i++];
          try { made.push(this.finish(j, await solve(this.params(j)), extra)); }
          catch (e) { if (e.stop) { i = jobs.length; e.jobs = true; } failed.push({ job: j, error: e }); }
          tick(++n, jobs.length);
        }
      };
      await Promise.all([1, 2, 3, 4].map(worker));
      return { made, failed };
    }

    // Close an area on some days and re-route every truck it affects.
    async close(ring, days, day, t, solve, tick) {
      const pre = this.preview(ring, days, day, t), id = this.closures.length + 1, before = new Map(this.now);
      this.snapshot("No-go area");
      const closure = { id, ring, days: DAYS.filter((d) => days.includes(d)), day, t };
      this.closures = [...this.closures, closure];
      const held = [], jobs = [], cancelled = [];
      // deliveries inside the area wait for that location's next drop on a day it is open
      for (const h of pre.routes) for (const sid of h.lost) {
        const s = h.r.stops.find((x) => x.id === sid);
        const to = DAYS.slice(DAYS.indexOf(h.r.day) + 1).find((d) => !this.shut(s, d) && this.day(d).some((r) => r.stops.some((x) => x.id === sid)));
        const x = { id: sid, from: h.r.day, to: to || null, route: null, items: s.items, skus: s.skus, closure: id };
        if (to) {
          const r = this.day(to).find((q) => q.stops.some((y) => y.id === sid));
          this.now.set(r.id, { ...r, stops: r.stops.map((y) => y.id === sid ? { ...y, items: y.items + s.items, skus: y.skus + s.skus, extra: (y.extra || 0) + s.items } : y) });
          x.route = r.id;
        }
        held.push(x);
      }
      this.held = [...this.held, ...held];
      for (const h of pre.routes) {
        const r = this.now.get(h.r.id), a = this.at(r, h.from), todo = a.left.filter((s) => !h.lost.includes(s.id)).map((s) => r.stops.find((x) => x.id === s.id));
        if (!todo.length && a.phase === "before") { this.now.set(r.id, this.cancel(r)); cancelled.push(r.id); continue; }
        jobs.push(this.job(r, h.from, todo));
      }
      const { made, failed } = await this.run(jobs, solve, tick, { closure: id });
      if (!made.length && !cancelled.length && failed.length) { this.undo(); throw failed[0].error; }
      made.forEach((r) => this.now.set(r.id, r));
      failed.forEach(({ job }) => this.now.set(job.r.id, { ...job.r, blocked: true }));
      Object.assign(closure, this.compare(before, [...made.map((r) => r.id), ...cancelled]), { cancelled: cancelled.length, held, failed: failed.map((f) => ({ id: f.job.r.id, error: f.error.message })), jobs: failed.map((f) => f.job) });
      return closure;
    }
    async retry(closure, solve, tick) {
      const before = new Map(this.now), { made, failed } = await this.run(closure.jobs, solve, tick, { closure: closure.id });
      made.forEach((r) => this.now.set(r.id, r));
      const c = this.compare(before, made.map((r) => r.id));
      closure.trucks += c.trucks; closure.miles += c.miles; closure.drive += c.drive; closure.over = [...new Set([...closure.over, ...c.over])];
      closure.failed = failed.map((f) => ({ id: f.job.r.id, error: f.error.message })); closure.jobs = failed.map((f) => f.job);
      return closure;
    }
    shut(s, d) { return this.barriers(d).some((c) => inside(mx(s.lon), my(s.lat), c.ring)); }
    compare(before, ids) {
      let mi = 0, drive = 0; const over = [];
      for (const id of ids) { const a = before.get(id), b = this.now.get(id); mi += b.miles - a.miles; drive += b.drive - a.drive; if (this.hours(b).over) over.push(id); }
      return { trucks: ids.length, miles: Math.round(mi), drive: Math.round(drive), over, ids };
    }

    // ---- handing stops to another truck, before either has left ----
    takers(r, ids, t) {
      const give = r.stops.filter((s) => ids.includes(s.id)), load = give.reduce((a, s) => a + s.items, 0);
      return this.day(r.day).filter((q) => q.id !== r.id && !q.overnight && !q.cancelled && !q.blocked && q.kind === r.kind && t < q.start).map((q) => {
        const pts = [...q.stops, this.dc], away = give.reduce((a, s) => a + Math.min(...pts.map((p) => miles(s.lat, s.lon, p.lat, p.lon))), 0) / give.length;
        const h = this.hours(q), items = q.stops.reduce((a, s) => a + s.items, 0) + load;
        return { r: q, away, items, full: items > q.cap, room: Math.min(h.limit - h.drive, h.people === 1 ? LEGAL_SHIFT - h.shift : Infinity) };
      }).sort((a, b) => (a.full - b.full) || a.away - b.away).slice(0, 4);
    }
    async hand(r, ids, to, solve, tick) {
      const before = new Map(this.now), give = r.stops.filter((s) => ids.includes(s.id)), keep = r.stops.filter((s) => !ids.includes(s.id));
      const jobs = [this.job(to, -1, [...to.stops, ...give])];
      if (keep.length) jobs.push(this.job(r, -1, keep));
      const { made, failed } = await this.run(jobs, solve, tick);
      if (failed.length) throw failed[0].error;                    // both or neither
      this.snapshot("Hand-off");
      made.forEach((x) => this.now.set(x.id, x));
      if (!keep.length) this.now.set(r.id, this.cancel(r));
      const c = this.compare(before, [r.id, to.id]);
      this.history[this.history.length - 1].note = { ...c, from: r.id, to: to.id, stops: give.length, day: r.day };
      return { ...c, stops: give.length };
    }
    get notes() { return [...this.commits.flat(), ...this.history].map((h) => h.note).filter(Boolean); }

    // Trucks and miles belong to the day a truck leaves; deliveries to the day they are made
    totals(d, t) {
      const all = this.around(d).filter((r) => !r.cancelled).map((r) => this.at(r, t + this.off(r, d))), own = all.filter((a) => a.r.day === d);
      const today = all.flatMap((a) => { const o = this.off(a.r, d); return a.stops.map((s) => s.arr - o); }).filter((x) => x >= 0 && x < DAY);
      return {
        trucks: own.length, inPlay: all.length, out: all.filter((a) => a.out).length, late: all.filter((a) => a.state === "late" && a.out).length,
        over: own.filter((a) => a.state === "over").length, blocked: all.filter((a) => a.state === "blocked").length,
        stops: today.length, done: today.filter((x) => x <= t).length,
        miles: own.reduce((s, a) => s + a.r.miles, 0), driven: own.reduce((s, a) => s + a.pos.mi, 0), drive: own.reduce((s, a) => s + a.r.drive, 0)
      };
    }
    // The last closure can be saved in the browser and played back with no connection
    save() {
      const c = this.closures[this.closures.length - 1];
      if (!c) return null;
      return { mark: this.mark, day: c.day, t: c.t, closures: this.closures.map(({ jobs, ...x }) => x), held: this.held, routes: [...this.now.values()].filter((r) => r !== this.original.get(r.id)) };
    }
    load(s) {
      if (!s || s.mark !== this.mark) return false;
      this.snapshot("Saved re-route");
      this.closures = s.closures; this.held = s.held; this.now = new Map(this.original);
      s.routes.forEach((r) => this.now.set(r.id, r));
      return true;
    }
  }
  window.BBRouting = { Week, DAYS, DAY_NAMES, path, along, inside, enters, simplify, fence, mx, my, lonOf, latOf, miles };
})();

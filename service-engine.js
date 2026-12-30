// =====================================================================================
// Ned's Sheds & Sleds · Service rules, no map code. window.BBServiceRules
//
//   • Depots are the DCs and super hubs that have service crews, plus any added in the plan.
//     Removing one takes the crew away. The building keeps shipping.
//   • Getting a technician out the door takes 30 minutes, so a 2-hour SLA is a 90-minute drive
//     and a 4-hour SLA is a 210-minute drive. Everywhere else can only be promised 24 hours.
//   • A customer is judged by the fastest open depot that has the part they need.
//     Every customer counts once, for that depot. Ties go to the closest.
//   • A national account bought one SLA for every location, so its locations are only ever within it or outside it.
//   • Oversold: promised faster than that. Undersold: could be promised faster than they bought.
// =====================================================================================
(function () {
  const TIERS = [{ name: "2-hour", hours: 2, drive: 90, rate: 1150 }, { name: "4-hour", hours: 4, drive: 210, rate: 640 }, { name: "24-hour", hours: 24, drive: null, rate: 320 }];   // rate: $ per unit covered, per year
  const MONEY = { credit: 0.45, depot: 140000, part: 9000 };        // share of the yearly fee credited back when a promise is missed; yearly cost of a crew; yearly cost to keep an extra part on hand
  const R = 6378137, RAD = Math.PI / 180;
  const mx = (lon) => R * lon * RAD, my = (lat) => R * Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2));
  const lonOf = (x) => x / R / RAD, latOf = (y) => (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) / RAD;
  const miles = (a, b) => 7917.5 * Math.asin(Math.sqrt(Math.sin((b.lat - a.lat) * RAD / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin((b.lon - a.lon) * RAD / 2) ** 2));

  // Real areas come with thousands of tiny wiggles. Dropping the ones under about a quarter mile keeps the map quick.
  const SMOOTH = 450;                                              // map units, about a quarter mile on the ground
  function simplify(p) {
    if (p.length < 60) return p;
    const keep = new Uint8Array(p.length), half = p.length >> 1, todo = [[0, half], [half, p.length - 1]]; keep[0] = keep[half] = keep[p.length - 1] = 1;
    while (todo.length) {
      const [a, b] = todo.pop(), [ax, ay] = p[a], dx = p[b][0] - ax, dy = p[b][1] - ay, n = dx * dx + dy * dy; let far = SMOOTH * SMOOTH, k = -1;
      for (let i = a + 1; i < b; i++) { let x = p[i][0] - ax, y = p[i][1] - ay; if (n) { const t = Math.max(0, Math.min(1, (x * dx + y * dy) / n)); x -= t * dx; y -= t * dy; } const d = x * x + y * y; if (d > far) { far = d; k = i; } }
      if (k > 0) { keep[k] = 1; todo.push([a, k], [k, b]); }
    }
    return p.filter((_, i) => keep[i]);
  }
  // One drive-time area: rings in map units with a box around them
  function shape(rings) {
    rings = rings.map(simplify);
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const r of rings) for (const [x, y] of r) { if (x < box[0]) box[0] = x; if (y < box[1]) box[1] = y; if (x > box[2]) box[2] = x; if (y > box[3]) box[3] = y; }
    return { rings, box };
  }
  const unpackRing = (f) => { const out = []; let x = 0, y = 0; for (let i = 0; i < f.length; i += 2) { x += f[i]; y += f[i + 1]; out.push([mx(x / 1e4), my(y / 1e4)]); } return out; };
  function inside(s, x, y) {
    if (x < s.box[0] || x > s.box[2] || y < s.box[1] || y > s.box[3]) return false;
    let c = false;
    for (const r of s.rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
    return c;
  }

  class Service {
    constructor(sla, areas) {
      this.parts = sla.parts; this.stock0 = sla.stock;
      this.customers = sla.customers.map((c, i) => ({ i, num: c[0], name: c[1], type: c[2], lat: c[3], lon: c[4], x: mx(c[4]), y: my(c[3]), place: c[5].replace("|", ", "), sla0: c[6], part: c[7], units: c[8], contact: c[9], acct: c[10] ?? null }));
      this.accounts = sla.accounts || [];
      this.depots = new Map();
      for (const [id, a] of Object.entries(areas.depots)) this.addShape({ id, name: a.name, lat: a.y, lon: a.x, est: !!a.est, kind: id.startsWith("DC") ? "DC" : "SH" }, a.a.map((b) => shape(b.map(unpackRing))));
      this.gone = new Map();                                       // closed or moved in Planning: id -> why
      this.state = { removed: new Set(), added: [], sla: new Map(), stock: new Map(), log: [] };
      this.history = []; this.commits = []; this.base = this.state; this.count = 0;
      this.now = this.evaluate(); this.was = this.now;
    }
    // reach: per customer, 0 inside the 2-hour area, 1 inside the 4-hour area, 2 outside both
    addShape(d, areas) {
      const reach = new Uint8Array(this.customers.length), mi = new Float32Array(this.customers.length), inA = [0, 0];
      for (const c of this.customers) { const k = inside(areas[0], c.x, c.y) ? 0 : inside(areas[1], c.x, c.y) ? 1 : 2; reach[c.i] = k; mi[c.i] = miles(d, c); if (k < 1) inA[0]++; if (k < 2) inA[1]++; }
      this.depots.set(d.id, { ...d, x: mx(d.lon), y: my(d.lat), areas, reach, mi, inA });
      return this.depots.get(d.id);
    }
    isOpen(id, s = this.state) { return this.depots.has(id) && !s.removed.has(id) && !this.gone.has(id) && (!!this.stock0[id] || s.added.includes(id)); }
    open(s = this.state) { return [...this.depots.values()].filter((d) => this.isOpen(d.id, s)); }
    has(id, part, s = this.state) { const v = s.stock.get(`${id}|${part}`); return v ?? (this.stock0[id] ? !!this.stock0[id][part] : true); }   // a new depot opens fully stocked
    slaOf(c, s = this.state) { return s.sla.get(c.i) ?? c.sla0; }
    fee(c, t) { return c.units * TIERS[t].rate; }

    evaluate(s = this.state, without) {
      const open = this.open(s).filter((d) => d.id !== without), rows = new Array(this.customers.length), by = new Map(open.map((d) => [d.id, { served: 0, over: 0, under: 0, credits: 0, missed: 0, fees: 0 }]));
      const stocked = this.parts.map((_, p) => open.filter((d) => this.has(d.id, p, s)));
      const t = { customers: rows.length, over: 0, under: 0, right: 0, credits: 0, missed: 0, fees: 0, depots: open.length, cost: 0 };
      const best = (list, c) => { let b = null, k = 3, m = Infinity; for (const d of list) { const r = d.reach[c.i]; if (r < k || (r === k && d.mi[c.i] < m)) { b = d; k = r; m = d.mi[c.i]; } } return [b, b ? k : 2]; };
      for (const c of this.customers) {
        const sla = this.slaOf(c, s), [d, can] = best(stocked[c.part], c), status = sla < can ? "over" : sla > can && c.acct === null ? "under" : "right", fee = this.fee(c, sla);
        const credits = status === "over" ? fee * MONEY.credit : 0, missed = status === "under" ? this.fee(c, can) - fee : 0;
        rows[c.i] = { c, d, can, sla, status, fee, credits, missed };
        t[status]++; t.credits += credits; t.missed += missed; t.fees += fee;
        const u = d && by.get(d.id); if (u) { u.served++; u.credits += credits; u.missed += missed; u.fees += fee; if (status !== "right") u[status]++; }
      }
      const extra = [...s.stock].filter(([k, v]) => { const [id, p] = k.split("|"); return v && this.stock0[id] && !this.stock0[id][p] && this.isOpen(id, s) && id !== without; }).length;
      t.cost = open.length * MONEY.depot + extra * MONEY.part; t.rightPct = 100 * t.right / t.customers; t.net = t.fees - t.credits - t.cost;
      return { rows, by, t, open };
    }
    // One national account: how many locations are within its SLA, and why the rest are not
    account(a, e = this.now, s = this.state) {
      const t = { n: 0, within: 0, outside: 0, far: 0, part: 0, credits: 0, by: new Map() };
      for (const r of e.rows) if (r.c.acct === a) {
        t.n++; const u = r.d && (t.by.get(r.d.id) || t.by.set(r.d.id, { n: 0, outside: 0, credits: 0 }).get(r.d.id)); if (u) u.n++;
        if (r.status !== "over") { t.within++; continue; }
        t.outside++; t.credits += r.credits; if (u) { u.outside++; u.credits += r.credits; }
        this.open(s).some((d) => d.reach[r.c.i] <= r.sla) ? t.part++ : t.far++;
      }
      t.pct = t.n ? 100 * t.within / t.n : 0; return t;
    }
    // What a depot is worth a year: credits it avoids plus faster SLAs it makes possible, against what the crew costs
    worth(id) {
      const a = this.now.t, b = this.evaluate(this.state, id).t;
      const avoided = b.credits - a.credits, opens = a.missed - b.missed, cost = MONEY.depot;
      return { avoided, opens, cost, gain: avoided + opens - cost, pays: avoided + opens >= cost };
    }
    // The part a customer needs is out at a depot that would otherwise be faster
    partGap(c, s = this.state) {
      const r = this.now.rows[c.i]; let b = null;
      for (const d of this.open(s)) if (d.reach[c.i] < r.can && !this.has(d.id, c.part, s) && (!b || d.reach[c.i] < b.reach[c.i] || (d.reach[c.i] === b.reach[c.i] && d.mi[c.i] < b.mi[c.i]))) b = d;
      return b;
    }
    // Before a sale: what can be promised at a spot, for every part
    quote(lon, lat) {
      const x = mx(lon), y = my(lat), at = { lon, lat }; const list = this.open().map((d) => ({ d, mi: miles(d, at), can: inside(d.areas[0], x, y) ? 0 : inside(d.areas[1], x, y) ? 1 : 2 })).sort((a, b) => a.can - b.can || a.mi - b.mi);
      const parts = this.parts.map((name, p) => { const f = list.find((q) => this.has(q.d.id, p)); return { name, can: f ? f.can : 2, d: f?.d }; });
      return { lon, lat, best: list[0] || null, can: list[0] ? list[0].can : 2, parts };
    }

    // ---- edits: each keeps the state before it, so undo is exact ----
    edit(label, note, change) {
      const before = this.now, s = { removed: new Set(this.state.removed), added: [...this.state.added], sla: new Map(this.state.sla), stock: new Map(this.state.stock), log: [...this.state.log] };
      change(s); this.history.push(this.state); this.state = s; this.now = this.evaluate();
      s.log.unshift({ label, note: typeof note === "function" ? note(before.t, this.now.t) : note });
      return { before, after: this.now };
    }
    remove(id) { const d = this.depots.get(id); return this.edit(`${short(d.name)} crew removed`, (a, b) => diff(a, b), (s) => { s.removed.add(id); s.added = s.added.filter((k) => k !== id); }); }
    restore(id) { const d = this.depots.get(id); return this.edit(`${short(d.name)} crew added back`, (a, b) => diff(a, b), (s) => { s.removed.delete(id); if (!this.stock0[id] && !s.added.includes(id)) s.added.push(id); }); }
    add(lon, lat, name, areas, est) {
      const id = `SD-${++this.count}`; this.addShape({ id, name, lat, lon, est, kind: "NEW", raw: areas }, areas.map(shape));
      return { id, ...this.edit(`${name} added`, (a, b) => diff(a, b), (s) => s.added.push(id)) };
    }
    setSla(list, tier) { const one = list.length === 1 ? list[0].name : `${list.length} customers`; return this.edit(tier === null ? `${one} moved to the SLA that fits` : `${one} moved to ${TIERS[tier].name}`, (a, b) => diff(a, b), (s) => { for (const c of list) { const t = tier ?? this.now.rows[c.i].can; if (t === c.sla0) s.sla.delete(c.i); else s.sla.set(c.i, t); } }); }
    setStock(id, part, on) { return this.edit(`${this.parts[part]} ${on ? "stocked at" : "taken out of"} ${short(this.depots.get(id).name)}`, (a, b) => diff(a, b), (s) => { if ((this.stock0[id] ? !!this.stock0[id][part] : true) === on) s.stock.delete(`${id}|${part}`); else s.stock.set(`${id}|${part}`, on); }); }
    get dirty() { return this.history.length > 0; }
    undo() {
      if (!this.history.length) { const c = this.commits.pop(); if (!c) return null; this.history = c.history; this.base = c.base; this.was = this.evaluate(this.base); return this.now = this.evaluate(), { reopened: true }; }
      this.state = this.history.pop(); this.now = this.evaluate(); return {};
    }
    reset() { this.state = this.base; this.history = []; this.now = this.evaluate(); }
    commit() { if (!this.history.length) return null; const n = this.history.length; this.commits.push({ history: this.history, base: this.base }); this.history = []; this.base = this.state = { ...this.state, log: [{ label: "Changes committed", note: `${n} change${n === 1 ? "" : "s"} kept for this session`, commit: true }, ...this.state.log] }; this.now = this.evaluate(); this.was = this.now; return n; }
    // Planning closed or moved a building: its crew goes with it
    follow(gone) { this.gone = gone; this.now = this.evaluate(); this.was = this.evaluate(this.base); }
    pack() { const s = this.base; return { removed: [...s.removed], sla: [...s.sla], stock: [...s.stock], count: this.count, added: s.added.map((id) => { const d = this.depots.get(id); return { id, name: d.name, lat: d.lat, lon: d.lon, est: d.est, raw: d.raw }; }), log: s.log }; }
    unpack(p) {
      this.count = p.count; for (const d of p.added) this.addShape({ ...d, kind: "NEW" }, d.raw.map(shape));
      this.state = this.base = { removed: new Set(p.removed), added: p.added.map((d) => d.id), sla: new Map(p.sla), stock: new Map(p.stock), log: p.log }; this.now = this.evaluate(); this.was = this.now;
    }
  }
  const short = (n) => n.replace(" Distribution Center", " DC").replace(" Super Hub", " SH");
  const usd = (v) => `$${Math.abs(v) >= 1e6 ? (Math.abs(v) / 1e6).toFixed(2) + "M" : Math.round(Math.abs(v) / 1e3) + "K"}`;
  const diff = (a, b) => { const c = b.credits - a.credits, m = b.missed - a.missed, out = []; if (Math.abs(c) >= 500) out.push(`credits at risk ${c < 0 ? "down" : "up"} ${usd(c)}`); if (Math.abs(m) >= 500) out.push(`missed revenue ${m < 0 ? "down" : "up"} ${usd(m)}`); const t = out.join(", "); return t ? t[0].toUpperCase() + t.slice(1) : "No change to any promise"; };

  // Rough areas for when the drive-time service can't be used: a plain circle for each promise
  const estimate = (lon, lat) => [62, 160].map((r) => { const p = []; for (let i = 0; i <= 72; i++) { const a = -i / 36 * Math.PI; p.push([mx(lon + r * 0.95 * Math.cos(a) / (69.17 * Math.cos(lat * RAD))), my(lat + r * 0.95 * Math.sin(a) / 69)]); } return [p]; });
  window.BBServiceRules = { Service, TIERS, MONEY, mx, my, lonOf, latOf, miles, inside, estimate, usd };
})();

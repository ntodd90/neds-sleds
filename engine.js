// =====================================================================================
// Planning rules. Plain JavaScript with no map code, so it can be tested on its own.
//
//   • Every location has one parent. Stores: DC, Super Hub or Hub. Hubs and Super Hubs: DC only.
//   • An edit reassigns only the locations it affects, by straight-line distance.
//   • A new or moved hub or super hub takes its nearest stores, within its reach (miles), until it has
//     a typical workload: about 8 stores for a hub (5 to 10), about 15 for a super hub (10 to 20).
//     Stores fed straight from a DC come first. Hub-served stores are used only to reach the low end.
//     These are not limits: people can assign any number by hand.
//   • A new or moved DC takes the locations it is the closest DC to, nearest first, and stops under 90% full.
//   • Manual choices are locked: automatic changes skip them unless their parent closes.
//   • DC capacity counts what the DC delivers to directly: stores, hubs and super hubs.
//     Going over by hand, or when a DC closes, is allowed. It is reported, never blocked.
//   • commit() makes the current plan the new starting point for this session.
//   • Everything lives in memory. Nothing is saved, so a refresh starts over.
// =====================================================================================
(function (root) {
  const TYPES = { D: "DC", S: "Super Hub", H: "Hub", T: "Store" };
  const DEFAULTS = {
    D: { skus: 120000, sales: 0, capacity: 100 },
    S: { skus: 85000, sales: 5400000, reach: 50, serves: 15 },
    H: { skus: 50000, sales: 3500000, reach: 35, serves: 8 },
    T: { skus: 20000, sales: 2200000 }
  };
  const COST_SHARE = 0.48;               // cost of goods as a share of sales, as in the base data
  const STORE_VALUE = 88000;             // average store's monthly product at cost, used to size a typical workload
  const FILL = 0.9;                      // a DC near this full counts as near capacity, so a new or moved DC stops short of it
  const RAD = Math.PI / 180;
  // Typical number of stores around a target: 8 gives 5 to 10, 15 gives 10 to 20
  const range = (serves) => ({ low: Math.round(serves * 0.65), high: Math.max(1, Math.round(serves * 1.3)) });

  function miles(a, b) {
    const p1 = a.lat * RAD, p2 = b.lat * RAD, dl = (b.lon - a.lon) * RAD;
    const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    return 7917.6 * Math.asin(Math.sqrt(h));
  }

  class Plan {
    constructor(rows, inventory = {}) {
      this.base = rows.map(([id, name, type, lat, lon, city, state, skus, sales, value, parent, capacity]) => ({
        id, name: name || `Store ${id.replace("ST-", "")}`, type, lat, lon, city, state, skus, sales, value,
        parent: parent || null, capacity: capacity || 0, reach: DEFAULTS[type].reach || 0, serves: DEFAULTS[type].serves || 0,
        inventory: inventory[id] || 0, own: value, locked: false, closed: false, added: false
      }));
      // own: what a location uses itself. For a hub, that is its inbound product less what it passes to its stores.
      const byId = new Map(this.base.map((l) => [l.id, l]));
      for (const l of this.base) if (l.type === "T" && byId.get(l.parent)?.type !== "D") byId.get(l.parent).own -= l.value;
      const dcs = this.base.filter((l) => l.type === "D"), sum = (k) => dcs.reduce((t, l) => t + l[k], 0);
      this.valuePerSku = sum("inventory") / sum("skus");           // sizes the stock of a DC added in the plan
      this.origin = new Map(this.base.map((l) => [l.id, l]));
      this.counter = { D: 0, S: 0, H: 0, T: 0 };
      this.commits = [];
      this.reset();
    }

    // Back to the last commit, or to the original data if there isn't one
    reset() {
      this.map = new Map([...this.origin].map(([id, l]) => [id, { ...l }]));
      this.history = [];
      this.baseStats = this.stats();
    }
    // Every location touched since the last commit
    touched() { return [...new Set(this.history.flatMap((h) => h.changed))]; }

    commit() {
      if (!this.history.length) return null;
      const i = this.impact(), was = this.baseLoad(), now = this.load();
      const dcs = [...now.values()].filter((u) => was.get(u.dc.id) !== u.used)
        .map((u) => ({ id: u.dc.id, name: u.dc.name, before: was.has(u.dc.id) ? Math.round(100 * was.get(u.dc.id) / u.dc.capacity) : null, after: Math.round(u.pct) }));
      const c = { origin: this.origin, baseStats: this.baseStats, history: this.history, ids: this.touched(), edits: this.history.length, reassigned: i.reassigned, addedMiles: i.addedMiles, dcs };
      this.commits.push(c);
      this.origin = new Map([...this.map].map(([id, l]) => [id, { ...l }]));
      this.history = [];
      this.baseStats = this.stats();
      return c;
    }
    // Reopen the last commit so its edits can be changed or undone
    uncommit() {
      const c = this.commits.pop();
      if (!c) return null;
      this.origin = c.origin; this.baseStats = c.baseStats; this.history = c.history;
      return c;
    }
    // The committed plan as a list of locations that differ from the original data, and back again.
    // Used only to carry a plan through the ArcGIS sign-in, which reloads the page.
    pack() {
      const first = new Map(this.base.map((l) => [l.id, JSON.stringify(l)]));
      return { counter: this.counter, changed: [...this.origin.values()].filter((l) => first.get(l.id) !== JSON.stringify(l)) };
    }
    unpack(p) {
      if (!p || !p.changed || !p.changed.length) return null;
      this.step("Kept through sign-in", () => {
        for (const l of p.changed) { const m = this.map.get(l.id); if (m) { this.touch(m); Object.assign(m, l); } else this.create({ ...l }); }
        return {};
      });
      this.counter = { ...p.counter };
      return this.commit();
    }
    baseLoad() {
      const used = new Map();
      for (const l of this.origin.values()) if (l.type === "D" && !l.closed) used.set(l.id, 0);
      for (const l of this.origin.values()) if (!l.closed && used.has(l.parent)) used.set(l.parent, used.get(l.parent) + 1);
      return used;
    }

    get(id) { return this.map.get(id); }
    all() { return [...this.map.values()].filter((l) => !l.closed); }
    ofType(...t) { return this.all().filter((l) => t.includes(l.type)); }
    children(id) { return this.all().filter((l) => l.parent === id); }
    distance(l) { const p = l.parent && this.map.get(l.parent); return p ? miles(l, p) : 0; }
    dcOf(l) {
      if (l.type === "D") return l;
      const p = this.map.get(l.parent);
      return p ? (p.type === "D" ? p : this.map.get(p.parent)) : null;
    }
    canServe(parent, child) {
      if (!parent || !child || parent.closed || parent.id === child.id || child.type === "D") return false;
      return child.type === "T" ? parent.type !== "T" : parent.type === "D";
    }

    // ---- one undoable step: records every location it touches ----
    step(label, fn) {
      const before = new Map();
      this.touch = (l) => { if (!before.has(l.id)) before.set(l.id, { ...l }); };
      this.create = (l) => { before.set(l.id, null); this.map.set(l.id, l); };
      const extra = fn() || {};
      this.touch = this.create = null;
      const changed = [...before.keys()];
      const reassigned = changed.filter((id) => {
        const b = before.get(id), a = this.map.get(id);
        return b && !a.closed && a.parent !== b.parent;
      });
      const result = { label, before, changed, reassigned, ...extra };
      if (changed.length) this.history.push(result);
      return result;
    }
    undo() {
      const h = this.history.pop();
      if (!h) return null;
      for (const [id, l] of h.before) { if (l) this.map.set(id, l); else this.map.delete(id); }
      return h;
    }
    setParent(l, parentId, locked = false) { this.touch(l); l.parent = parentId; l.locked = locked; }

    nearestDC(l) {
      let best = null, d = Infinity;
      for (const c of this.ofType("D")) { if (c.id === l.id) continue; const m = miles(l, c); if (m < d) { d = m; best = c; } }
      return best;
    }
    // Closest allowed parent. Hubs and super hubs count only if the store is within their reach
    // and they aren't already at the top of their typical range.
    nextBest(l) {
      if (l.type !== "T") return this.nearestDC(l);
      const n = new Map();
      for (const c of this.map.values()) if (!c.closed && c.id !== l.id) n.set(c.parent, (n.get(c.parent) || 0) + 1);
      let best = null, d = Infinity;
      for (const c of this.map.values()) {
        if (c.closed || c.type === "T") continue;
        const m = miles(l, c);
        if (m < d && (c.type === "D" || (m <= c.reach && (n.get(c.id) || 0) < range(c.serves).high))) { d = m; best = c; }
      }
      return best;
    }
    // A new or moved DC takes only locations that it is the closest DC to, nearest first, and stops while it is
    // still under 90% full, so it never fills itself past its capacity. The rest stay where they are.
    // On a move, only locations the DC got closer to are considered. Hub-served stores follow their hub.
    pickUp(fac, from) {
      if (fac.type !== "D") return this.pickUpStores(fac, from);
      let room = Math.ceil(fac.capacity * FILL) - 1 - this.children(fac.id).length;
      const others = this.ofType("D").filter((c) => c.id !== fac.id), near = [];
      for (const l of this.all()) {
        if (l.locked || l.parent === fac.id || !this.canServe(fac, l)) continue;
        const parent = this.map.get(l.parent), d = miles(l, fac);
        if ((parent && parent.type !== "D") || (from && d >= miles(l, from)) || others.some((c) => miles(l, c) <= d)) continue;
        near.push({ l, d });
      }
      near.sort((a, b) => a.d - b.d);
      for (const { l } of near) { if (room-- <= 0) break; this.setParent(l, fac.id); }
    }

    // A hub or super hub takes on a typical workload, nearest stores first.
    pickUpStores(fac, from) {
      const { low, high } = range(fac.serves), mine = this.children(fac.id);
      let count = mine.length, value = mine.reduce((s, l) => s + l.value, 0);
      const near = [];
      for (const l of this.all()) {
        if (l.type !== "T" || l.locked || l.parent === fac.id) continue;
        const d = miles(l, fac), parent = this.map.get(l.parent);
        if (d > fac.reach || (from && d >= miles(l, from)) || (parent && d >= miles(l, parent))) continue;
        near.push({ l, d, direct: !parent || parent.type === "D" });
      }
      near.sort((a, b) => a.d - b.d);
      for (const { l } of near.filter((x) => x.direct)) {
        if (count >= high || (count >= low && value + l.value / 2 > fac.serves * STORE_VALUE)) break;
        this.setParent(l, fac.id); count++; value += l.value;
      }
      for (const { l } of near.filter((x) => !x.direct)) {
        if (count >= low) break;
        this.setParent(l, fac.id); count++;
      }
    }

    // ---- edits ----
    add(type, lat, lon, opt = {}) {
      const def = DEFAULTS[type];
      return this.step("", () => {
        const n = ++this.counter[type];
        const sales = opt.sales ?? def.sales;
        const l = {
          id: `NEW-${type === "D" ? "DC" : type === "S" ? "SH" : type === "H" ? "HUB" : "ST"}-${n}`,
          name: opt.name || `New ${TYPES[type]} ${n}`, type, lat, lon, city: "", state: "",
          skus: opt.skus ?? def.skus, sales, value: Math.round(sales * COST_SHARE / 12), own: Math.round(sales * COST_SHARE / 12), parent: null,
          inventory: type === "D" ? Math.round((opt.skus ?? def.skus) * this.valuePerSku) : 0,
          capacity: type === "D" ? (opt.capacity ?? def.capacity) : 0, reach: opt.reach ?? def.reach ?? 0, serves: opt.serves ?? def.serves ?? 0,
          locked: false, closed: false, added: true
        };
        this.create(l);
        if (type !== "D") l.parent = this.nextBest(l)?.id || null;
        if (type !== "T") this.pickUp(l);
        return { id: l.id, label: `Added ${l.name}` };
      });
    }

    move(id, lat, lon) {
      const l = this.get(id);
      return this.step(`Moved ${l.name}`, () => {
        const from = { lat: l.lat, lon: l.lon };
        const kids = this.children(id);
        this.touch(l);
        l.lat = lat; l.lon = lon;
        if (l.type !== "D" && !l.locked) this.setParent(l, this.nextBest(l)?.id || null);
        for (const k of kids) {
          if (k.locked) continue;
          const now = miles(k, l);
          if (now <= miles(k, from)) continue;                   // got closer: stays
          const best = this.nextBest(k);
          if (best && best.id !== id) this.setParent(k, best.id);
        }
        if (l.type !== "T") this.pickUp(l, from);
        return { id };
      });
    }

    close(id) {
      const l = this.get(id);
      return this.step(l.added ? `Removed ${l.name}` : `Closed ${l.name}`, () => {
        const kids = this.children(id);
        this.touch(l);
        l.closed = true;
        for (const k of kids) this.setParent(k, this.nextBest(k)?.id || null);
        return { id };
      });
    }

    reassign(ids, parentId) {
      const parent = this.get(parentId), skipped = [];
      const r = this.step("", () => {
        let n = 0;
        for (const id of ids) {
          const l = this.get(id);
          if (!this.canServe(parent, l)) { skipped.push(id); continue; }
          if (l.parent === parentId) continue;
          this.setParent(l, parentId, true); n++;
        }
        return { label: `Reassigned ${n} to ${parent.name}`, id: parentId };
      });
      return { ...r, skipped };
    }
    rename(id, name) {
      const l = this.get(id), was = l.name;
      return this.step(`Renamed ${was} to ${name}`, () => { if (name !== was) { this.touch(l); l.name = name; } return { id }; });
    }
    unlock(id) {
      const l = this.get(id);
      return this.step(`Unlocked ${l.name}`, () => { this.touch(l); l.locked = false; return { id }; });
    }

    // ---- numbers ----
    load() {
      const used = new Map(this.ofType("D").map((d) => [d.id, { dc: d, used: 0, stores: 0, hubs: 0, superHubs: 0 }]));
      for (const l of this.all()) {
        const u = used.get(l.parent);
        if (!u) continue;
        u.used++;
        if (l.type === "T") u.stores++; else if (l.type === "H") u.hubs++; else u.superHubs++;
      }
      for (const u of used.values()) {
        u.pct = u.dc.capacity ? (100 * u.used) / u.dc.capacity : 0;
        u.status = u.pct > 100 ? "over" : u.pct >= 90 ? "near" : "ok";
      }
      return used;
    }
    // Everything a DC supports, directly and through its hubs. Pass this.origin for the figures at the last commit.
    dcInfo(id, src = this.map) {
      const dc = src.get(id);
      if (!dc || dc.closed) return null;
      const all = [...src.values()].filter((l) => !l.closed), direct = all.filter((l) => l.parent === id), hubs = new Set(direct.filter((l) => l.type !== "T").map((l) => l.id));
      const net = [...direct, ...all.filter((l) => hubs.has(l.parent))];
      const ships = net.reduce((t, l) => t + l.own, 0), far = direct.map((l) => ({ l, d: miles(l, dc) })).sort((a, b) => b.d - a.d);
      return {
        skus: dc.skus, inventory: dc.inventory, ships, weeks: ships ? dc.inventory / (ships * 12 / 52.14) : null,
        sales: net.reduce((t, l) => t + l.sales, 0), stores: net.filter((l) => l.type === "T").length, viaHubs: net.length - direct.length,
        ids: net.map((l) => l.id), avg: far.length ? far.reduce((t, x) => t + x.d, 0) / far.length : 0, farthest: far[0] || null
      };
    }
    stats() {
      let sum = 0, n = 0;
      for (const l of this.all()) if (l.parent) { sum += this.distance(l); n++; }
      return { avgMiles: sum / n, over: [...this.load().values()].filter((u) => u.status === "over").length };
    }
    impact() {
      let reassigned = 0, value = 0, added = 0;
      for (const l of this.all()) {
        const o = this.origin.get(l.id);
        if (!o || l.parent === o.parent) continue;
        reassigned++; value += l.value;
        const op = this.origin.get(o.parent);
        added += this.distance(l) - (op ? miles(o, op) : 0);
      }
      return { reassigned, value, addedMiles: added, before: this.baseStats, after: this.stats() };
    }
    // Locations that relieve an over-capacity DC for the fewest extra miles, only where there is room.
    // Stores, hubs and super hubs each count as one.
    hints(dcId) {
      const load = this.load(), me = load.get(dcId);
      if (!me || me.used <= me.dc.capacity) return [];
      const need = me.used - me.dc.capacity;
      const options = [];
      for (const s of this.children(dcId)) {
        const now = miles(s, me.dc);
        for (const u of load.values()) if (u.dc.id !== dcId) options.push({ store: s, to: u.dc, extra: miles(s, u.dc) - now });
      }
      options.sort((a, b) => a.extra - b.extra);
      const picked = new Set(), out = [];
      // First only DCs that stay under 90% full, then any with room
      for (const share of [0.9, 1]) {
        const room = new Map([...load.values()].map((u) => [u.dc.id, Math.ceil(u.dc.capacity * share) - (share < 1 ? 1 : 0) - u.used - out.filter((o) => o.to === u.dc).length]));
        for (const o of options) {
          if (out.length >= need) break;
          if (picked.has(o.store.id) || room.get(o.to.id) <= 0) continue;
          picked.add(o.store.id); room.set(o.to.id, room.get(o.to.id) - 1); out.push(o);
        }
      }
      return out;
    }
  }

  root.BBEngine = { Plan, miles, range, TYPES, DEFAULTS };
  if (typeof module !== "undefined") module.exports = root.BBEngine;
})(typeof window !== "undefined" ? window : globalThis);

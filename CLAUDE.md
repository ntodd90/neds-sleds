# Ned's Sheds & Sleds · Distribution Planner

Rebranded from Bob's Blinkers (Dec 29, 2026). Visual only: routes, assignments and capacities are unchanged. Internal names (`window.BB*`, `bb-*` events, the `bobs-blinkers` browser store) kept on purpose. The route files still say `BB-` truck numbers; `Link.brand()` shows them as `NS-`. This local folder is dev, GitHub is prod: never edit GitHub.

Static files, no build step. ArcGIS Maps SDK for JavaScript 5.1 from the CDN. Data is bundled. Sign-in (OAuth, esri-cgs, shared client ID) is needed only to re-route live in the Routing view.

| File | What it does |
|---|---|
| `index.html`, `styles.css` | Page and look |
| `data.js` | 5,359 locations from the geodatabase, DC capacities, the four map symbols (`BB_SYMBOLS`) and the header logo (`BB_LOGO`). Built by `source/app_data.py` |
| `customers/` | 314,034 B2B customers in 68 map tiles plus `index.js`, loaded by script tag as you zoom in. Built by `source/app_customers.py` |
| `fonts/` | Google Sans Flex (SIL Open Font License, `OFL.txt`), bundled so it works offline |
| `engine.js` | All planning rules, no map code. `window.BBEngine` |
| `routing-engine.js` | Routing rules, no map code. `window.BBRouting` |
| `routing.js`, `routing.css` | Routing view and its light sand palette. `window.BB_R` for debugging |
| `routes/` | One file per DC, made by `build_routes.py` in Pro. `index.js` lists the DCs that have routes |
| `welcome.js` | Pop-up after sign-in, by first name from the portal: three orange drivers walk up to three staggered blue semis reading "Ned's Gnarly Sleds & Okay Sheds" and wait at the doors; the button sends them in, they drive off, and it closes. Two colors plus grey and white, kept simple on purpose. Clicking the name in the header replays it |
| `app.js` | Planning view: map layers, tools, panel. `window.BB` exposes the plan and view for debugging |

## Rules (agreed with Nathan, Dec 2026)
- Edits live in memory only. Refresh resets everything, commits included.
- An edit reassigns only the locations it affects, by straight-line distance.
- Only DCs have capacity: count of stores, hubs and super hubs delivered to directly. Hub-served stores use the hub's trucks.
- Over capacity is allowed but must be obvious (steady red ring, alert, suggestions; no flashing, Nathan found it distracting). Red over 100%, amber from 90%.
- A new or moved DC takes only locations it is the closest DC to, nearest first, and stops under 90% full (Nathan, Dec 29: a new DC must not fill itself past capacity, and must not take Las Vegas from Phoenix when Riverside is closer). By hand it can still go over.
- Suggestions never move anything by themselves.
- Manual reassignments are locked until their parent closes or the user unlocks them.
- A new or moved hub takes on about 8 stores (5 to 10), a super hub about 15 (10 to 20): nearest first, DC-direct stores before hub-served ones, sized by the stores' product volume. Automatic changes don't push a hub past the top of its range. Manual assignment has no limit.
- Four DCs start over capacity: Atlanta (112%), Dallas-Fort Worth (107%), St. Louis (106%), Baltimore (103%; shown as "Baltimore DC", the geodatabase and `routes/DC-01.js` still say Baltimore-Washington). Seven start near it (90 to 100%): Phoenix, Seattle, Denver, Minneapolis-St. Paul, Miami, New York-Newark, Los Angeles. `add_dc_capacity.py` holds the same numbers for Pro.
- On the Planning map, a DC over capacity swaps to the red `DX` symbol, 20% smaller, inside a bolder ring with a bigger percentage; it goes back to green when the DC is within capacity.
- DCs that start over are marked with the turning star in the DC list, not an alert (Nathan asked). An alert appears only when an edit pushes a DC over.
- Suggested moves prefer DCs that stay under 90% full.
- B2B customers appear below 1:250,000 (`CUSTOMER_SCALE` in `app.js`). They are read-only and stay with their store. Selecting a super hub, hub or store shows its own customers at any zoom and hides the rest.
- Selecting a location filters the lines to its immediate relations (`applyFocus()`): its supplier, what it supplies, and its customers. Locations this plan moved away from it stay visible. "Show all lines" turns the filter off until the next click.
- Locations added in the plan can be renamed.
- Lasso picks spokes: anything a DC delivers to directly (stores, hubs, super hubs count the same). Hub-served stores follow their hub and are offered separately. While a group is selected, clicking a DC reassigns it; clicking a hub or super hub reassigns the stores in it and leaves any hubs where they were.
- Commit Changes makes the plan the new starting point for this session only. Reset returns to the last commit; Undo with nothing left reopens it. Refresh restores the original data.

## Routing view (Dec 2026)
- DC routes only. A DC truck stops at hubs and super hubs, but no route starts from one. Its own map and light theme; Planning stays dark. No pure white.
- Connected to Planning (`routing-link.js`, `window.BBLink`). Every commit fires `bb-plan`; Routing compares the committed plan with the plan its routes match and shows a notice with **Update routes**. Never automatic, because it spends credits.
  - A location keeps its delivery days and sizes when it changes DC. Stops go on the truck where they add the least driving; new trucks are added only when none has room; runs left with 3 stops or fewer are folded in. Crews are made legal after the real drive times are back.
  - Only routes whose stops change are solved. Solved answers are kept for the session, undoing a commit is free, and each result is saved in the browser (IndexedDB `bobs-blinkers`) as an offline backup for that exact change.
  - Locations given to a DC added in Planning have no routes; the notice says so. Building a new DC's week is not supported.
  - Signing in reloads the page. The committed plan is carried through in sessionStorage, once. A normal refresh still resets everything.
- Loads are planned by `source/plan_week.py`, then `build_routes.py` gets real roads (0.5 credits a route). Drivers, trucks, SKUs and dock delays are made up. The delays are the same every time.
- No-go area: drawn shape plus the days it applies. The day on screen re-routes from where trucks are on the clock; other days re-route in full. Finished stops never change.
- A drawn shape with a truck on the road inside it is refused: "Teleportation is not allowed, per union regulations". A shape over the DC is refused too.
- The barrier sent to the service is a thin fence along the edge, not the filled shape, to stay under the 2,000-street limit. Every answer is checked for crossing the area.
- Deliveries inside wait for that location's next drop on an open day, or next week. That can overload a truck, which is flagged, not fixed.
- All 30 DCs are routed on real roads: 2,522 routes, 935,053 miles a week. Far stops use two drivers; 134 runs a week rest overnight (some two nights) at the last stop finished within 16 hours. `source/fix_hours.py` set those crews after the real drive times were known. The truck shows on every day it is out ("Since Monday"), and a closure on a later day catches it too.
- Trucks and miles count on the day a truck leaves, deliveries on the day they are made. Times are DC local time.
- Legal limits: 11 h driving per driver, 14 h shift for one driver. Over is allowed but flagged.
- Stops can be handed to another truck only before both have left.
- The last re-route is kept in the browser (`bb-reroute` in localStorage) as an offline backup.
- `?view=routing` opens on Routing. Signing in reloads the page, so do it before the demo.
Routing keys: V select · N no-go area · Space play or pause · Ctrl+Z undo · Esc cancel.

Keys: V select · L lasso · M move · Shift+click or Shift+lasso adds to the selection · Ctrl+Z undo · Esc cancel · H header · P side panel. `?header=hide` starts with the header hidden.

## Look
Calcite dark surfaces and status colors with Pixel-style shapes, type and motion. Tokens are at the top of `styles.css`. Color is reserved for actions (blue) and DCs that need attention (orange from 90%, red over 100%); healthy DCs stay neutral.

## DC figures
Inventory value is synthetic (`BB_INVENTORY` in `data.js`): 7 to 10 weeks of each DC's shipments, at cost. It stays fixed while planning, so shipments and weeks of supply move as locations are reassigned. A DC added in the plan gets the average value per SKU.

## Moving between Planning and Routing (`switch.js`)
- Agreed order: panel flips, tools and legend flip, the clock drops in with a small landing (lifts out on the way back), map fades, header wipes (left to right into Routing, right to left into Planning). Under 5 seconds, capped in code (`MOST`).
- Pop-up text is Nathan's wording: "Time to put on our planning hat" (PLANNER trucker hat drops in) and "You're giving Routing, initiating routing agent".
- Both maps keep the same center and scale. If Routing opens zoomed in where the current DC doesn't deliver, it switches to the DC that does.
- One header for both views; only its colors change. Colors come from the `dark` and `sand` classes on each part, not from the page.
- Routing has its own Commit Changes: keeps no-go areas and hand-offs as the new starting point for the session, per DC. Undo with nothing left reopens it.
- People who turn on reduced motion get a quick cut instead.

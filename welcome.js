// =====================================================================================
// Ned's Sheds & Sleds · the pop-up after someone signs in. window.BBWelcome(name, "dark" | "sand")
// Three small drivers walk up and wait at their cab doors. The button sends them in, they
// drive off, and the pop-up closes. Kept simple on
// purpose: blue trucks with grey and white, orange drivers in grey hard hats.
// =====================================================================================
(function () {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const BLUE = "#1f6fa8", GREY = "#4b555c", LIGHT = "#c3ccd1", WHITE = "#f7f5ef", ORANGE = "#ef7d1a";
  const wheel = (x) => `<circle cx="${x}" cy="-9" r="9" fill="${GREY}"/><circle cx="${x}" cy="-9" r="3.5" fill="${LIGHT}"/>`;
  // Drawn with the road at y = 0 and the back of the trailer at x = 0
  const truck = `<rect x="6" y="-15" width="226" height="6" fill="${GREY}"/>
    <rect width="164" height="55" y="-69" rx="4" fill="${BLUE}"/><rect y="-24" width="164" height="5" fill="${WHITE}"/>
    <g text-anchor="middle" style="font-family:var(--font)" font-weight="700" font-size="15.5" fill="${WHITE}"><text x="82" y="-49">Ned's Gnarly Sleds</text><text x="82" y="-31">&amp; Okay Sheds</text></g>
    <path d="M172-54a5 5 0 0 1 5-5h25a6 6 0 0 1 5.500 3.600L215-37l15 3.500a5 5 0 0 1 4 5V-13h-62z" fill="${BLUE}"/>
    <path d="M181-53h19.500a3 3 0 0 1 2.800 1.900L208.500-38H181z" fill="${WHITE}"/><rect x="228" y="-27" width="6" height="6" rx="1.500" fill="${WHITE}"/>
    ${[20, 42, 150, 188, 218].map(wheel).join("")}`;
  // Hard hat, small body, two arms, two legs, walking to the left. Feet at 0,0
  const limb = (x, y, h, c = "") => `<rect ${c} x="${x}" y="${y}" width="4" height="${h}" rx="2" fill="${ORANGE}"/>`;
  const driver = `${limb(-5, -10, 10, 'class="w-step"')}${limb(1, -10, 10, 'class="w-step b"')}${limb(-9.5, -20, 9)}${limb(5.5, -20, 9)}
    <rect x="-6" y="-22" width="12" height="15" rx="5" fill="${ORANGE}"/><circle cy="-28" r="7.500" fill="${ORANGE}"/>
    <circle cx="-4" cy="-27" r="2.200" fill="${WHITE}"/><circle cx="1.500" cy="-27" r="2.200" fill="${WHITE}"/><circle cx="-4.600" cy="-27" r="1" fill="${GREY}"/><circle cx=".9" cy="-27" r="1" fill="${GREY}"/>
    <path d="M-7.500-30.500a7.500 7.500 0 0 1 15 0z" fill="${GREY}"/><path d="M-11-30.500H7.500" stroke="${GREY}" stroke-width="2.400" stroke-linecap="round"/>`;
  const lane = (x, y, i) => `<path d="M0 ${y}h520" stroke="${LIGHT}" stroke-width="3"/><g style="--i:${i}" transform="translate(${x} ${y - 1})">
      <g class="w-truck">${truck}<rect class="w-door" x="181" y="-53" width="21" height="38" rx="2" fill="${GREY}"/>
        <g class="w-face"><path d="M187-38v-5a6 6 0 0 1 12 0v5z" fill="${ORANGE}"/><path d="M187-44a6 6 0 0 1 12 0h2.500v1.500H187z" fill="${GREY}"/><circle cx="197" cy="-41" r="1.100" fill="${GREY}"/></g></g>
      <g transform="translate(192 0)"><g class="w-man"><g class="w-hop">${driver}</g></g></g></g>`;
  const SCENE = `<svg viewBox="0 0 520 244" aria-hidden="true">${lane(30, 78, 0)}${lane(85, 152, 1)}${lane(140, 226, 2)}</svg>`.replace(/(\.\d)00\b/g, "$1");
  window.BBWelcome = (name, theme) => {
    let d = document.getElementById("welcome");
    if (!d) { d = document.createElement("dialog"); d.id = "welcome"; d.setAttribute("aria-labelledby", "wTitle"); document.body.append(d); }
    if (d.open) return;
    d.className = theme || "dark";
    d.innerHTML = `<div class="scene">${SCENE}</div><h2 id="wTitle">${esc(name)}, plan carefully, our lives are in your hands</h2><p>What's fiction to you, is real to us.</p><button class="btn main" autofocus>I'll plan carefully</button>`;
    const b = d.querySelector("button"), anims = (q) => Promise.all([...d.querySelectorAll(q)].flatMap((g) => g.getAnimations()).map((a) => a.finished.catch(() => {})));
    b.onclick = async () => {
      b.disabled = true;
      await anims(".w-man");                                       // clicked early? let them reach the door first
      d.firstElementChild.classList.add("go");
      await anims(".w-truck");
      d.close();
    };
    d.showModal();
  };
})();

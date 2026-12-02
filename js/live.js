/* Live: a full-screen court for film sessions. The coach drags the ball handler (or any
   offensive player) and Lock Left moves with him in real time: the string, the drive
   rotation as deep as he's driven (Wall, Bear helping the helper, Gap's snipe and grab),
   and on a pass (tap a teammate) everyone shifts, the X-out sticks and the catcher's man
   closes out. It starts from the whiteboard step on screen. */
(function () {
  const BH = window.BH;
  const { esc, icons } = BH;
  const DF = () => BH.defense;
  const D = () => BH.diagram;
  const RIM = [BH.court.RIM.x, BH.court.RIM.y]; // court.js keeps it as { x, y }
  const P = (t) => [t.x, t.y];
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const lerp = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const wrap = (deg) => ((((deg + 180) % 360) + 360) % 360) - 180;
  const angTo = (a, b) => (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
  const HAND = [13, -12];
  const DRIVE_IN = 165, // inside this (from the rim) after being outside: a drive
    DRIVE_OUT = 175; // back out past this: the drive's over

  const L = {
    start: null, // the lined-up picture: { court, tokens, holder, guard }
    court: "half",
    off: {}, // offense: { o1: { id, t, n, x, y } }
    holder: null,
    guard: {}, // defender number -> man number (after X-outs)
    xs: {}, // our X's: { dx1: { id, t, n, x, y } }
    face: {},
    vel: {},
    rot: null, // a drive: { pid, from, snap }
    lastOut: null, // where the ball handler last was outside the drive line
    rotR: null,
    rotK: 0,
    fly: null, // a pass in the air: { from, to (receiver id), t, dur }
    closer: null, // the catcher's man, closing out hands high
    closeT: 0,
    slow: false,
    showJobs: true,
    showLines: true,
    raf: 0,
    last: 0,
    drag: null,
  };
  let root = null,
    svg = null;

  /* ---------- the frame the defense reads ---------- */
  const ballTok = () => {
    const h = L.off[L.holder];
    if (L.fly) {
      const r = L.off[L.fly.to];
      const k = L.fly.t * L.fly.t * (3 - 2 * L.fly.t);
      const q = lerp(L.fly.from, [r.x + HAND[0], r.y + HAND[1]], k);
      return { id: "ball", t: "ball", n: "", x: q[0], y: q[1] };
    }
    return h ? { id: "ball", t: "ball", n: "", x: h.x + HAND[0], y: h.y + HAND[1], h: h.id } : { id: "ball", t: "ball", n: "", x: 263, y: 273 };
  };
  // The defense reads the ball as the receiver's from the moment it's thrown.
  const readBall = () => {
    const h = L.off[L.holder];
    return h ? { id: "ball", t: "ball", n: "", x: h.x + HAND[0], y: h.y + HAND[1], h: h.id } : ballTok();
  };
  const offFrame = () => ({ tokens: [...Object.values(L.off).map((o) => ({ ...o })), readBall()] });
  const xToks = () =>
    Object.values(L.xs).map((x) => {
      const t = { id: x.id, t: "x", n: x.n, x: x.x, y: x.y };
      const m = L.guard[x.n];
      if (m && m !== x.n) t.m = m;
      if (L.closer === x.id && L.closeT > 0) t.hh = true;
      return t;
    });
  const fullFrame = () => ({ tokens: [...Object.values(L.off).map((o) => ({ ...o })), readBall(), ...xToks()] });

  function swap(a, b) {
    a = String(a);
    b = String(b);
    const ma = L.guard[a] || a,
      mb = L.guard[b] || b;
    L.guard[a] = mb;
    L.guard[b] = ma;
    if (L.guard[a] === a) delete L.guard[a];
    if (L.guard[b] === b) delete L.guard[b];
  }

  /* ---------- start ---------- */
  function load(st) {
    if (!st) return;
    L.start = BH.clone(st);
    L.court = st.court === "full" ? "full" : "half";
    L.off = {};
    (st.tokens || []).filter((t) => t.t === "o").forEach((o) => (L.off[o.id] = { id: o.id, t: "o", n: String(o.n), x: o.x, y: o.y }));
    const ball = (st.tokens || []).find((t) => t.t === "ball");
    L.holder = st.holder && L.off[st.holder] ? st.holder : null;
    if (!L.holder && ball) {
      const near = Object.values(L.off).reduce((b, o) => (!b || dist(P(o), P(ball)) < dist(P(b), P(ball)) ? o : b), null);
      L.holder = near ? near.id : null;
    }
    L.guard = { ...(st.guard || {}) };
    L.rot = null;
    L.rotR = null;
    L.rotK = 0;
    L.fly = null;
    L.closer = null;
    L.closeT = 0;
    const h = L.off[L.holder];
    L.lastOut = h && dist(P(h), RIM) > DRIVE_OUT ? P(h) : null;
    L.xs = {};
    L.face = {};
    L.vel = {};
    DF()
      .place(offFrame(), L.guard)
      .forEach((x) => (L.xs[x.id] = { id: x.id, t: "x", n: x.n, x: x.x, y: x.y }));
    const f0 = DF().facing(fullFrame());
    Object.keys(f0).forEach((id) => (L.face[id] = f0[id]));
  }

  /* ---------- the defense, every frame ---------- */
  function targets() {
    const out = {};
    DF()
      .place(offFrame(), L.guard)
      .forEach((x) => (out[x.id] = [x.x, x.y]));
    L.rotK = 0;
    L.rotR = null;
    const h = L.off[L.holder];
    if (!h || L.fly) return out;
    const dH = dist(P(h), RIM);
    if (dH > DRIVE_OUT) {
      L.lastOut = P(h);
      L.rot = null;
    } else if (!L.rot && dH < DRIVE_IN && L.lastOut) {
      // He's driving: everyone's jobs as he crossed the line, for the whole rotation.
      L.rot = { pid: h.id, from: L.lastOut.slice(), snap: BH.clone(fullFrame()) };
    }
    if (L.rot && L.rot.pid === h.id) {
      const to = P(h);
      const side = Math.abs(to[0] - 250) > 15 ? Math.sign(to[0] - 250) : Math.sign(L.rot.from[0] - 250) || 1;
      const drive = { pid: h.id, from: L.rot.from, to, mid: lerp(L.rot.from, to, 0.5), side, beat: false };
      try {
        const r = DF().respond(L.rot.snap, drive, offFrame());
        const k = clamp((dist(L.rot.from, RIM) - dH) / 60, 0, 1);
        r.ends.forEach((x) => {
          if (out[x.id]) out[x.id] = lerp(out[x.id], [x.x, x.y], k);
        });
        L.rotR = r;
        L.rotK = k;
      } catch (e) {
        console.warn(e);
      }
    }
    return out;
  }

  function tick(ts) {
    L.raf = requestAnimationFrame(tick);
    const dt = L.last ? clamp((ts - L.last) / 1000, 0.001, 0.05) : 0.016;
    L.last = ts;
    if (L.fly) {
      L.fly.t += dt / L.fly.dur;
      if (L.fly.t >= 1) L.fly = null;
    }
    if (L.closeT > 0) L.closeT -= dt;
    const tg = targets();
    // Glide toward the spot: quick but smooth, with a top speed ("Slow" halves both).
    const tau = L.slow ? 0.3 : 0.14,
      top = L.slow ? 170 : 380;
    Object.values(L.xs).forEach((x) => {
      const t = tg[x.id];
      if (!t) return;
      const d = dist(P(x), t);
      if (d < 0.05) return void (L.vel[x.id] = 0);
      let step = d * (1 - Math.exp(-dt / tau));
      step = Math.min(step, top * dt);
      const u = [(t[0] - x.x) / d, (t[1] - x.y) / d];
      x.x += u[0] * step;
      x.y += u[1] * step;
      L.vel[x.id] = { s: step / dt, dir: Math.atan2(u[1], u[0]) * (180 / Math.PI) };
    });
    // Facing: his stance for where the ball is; turn and sprint on a long move; the Wall
    // faces the ball through the drive. Turns at a realistic speed.
    const f = fullFrame();
    const want = DF().facing(f);
    const wallX = L.rot ? Object.keys(DF().roles(L.rot.snap)).find((id) => DF().roles(L.rot.snap)[id] === "wall") : null;
    const ball = P(readBall());
    Object.keys(L.xs).forEach((id) => {
      const x = L.xs[id];
      let w = want[id];
      if (w == null) return;
      if (id === wallX) w = angTo(P(x), ball);
      else {
        const v = L.vel[id];
        if (v && v.s > 120) w = w + wrap(v.dir - w) * clamp((v.s - 120) / 140, 0, 1);
      }
      const was = L.face[id];
      if (was == null) return void (L.face[id] = w);
      const most = (L.slow ? 360 : 720) * dt;
      L.face[id] = was + clamp(wrap(w - was), -most, most);
    });
    render();
  }

  /* ---------- pass ---------- */
  function pass(toId) {
    if (!L.off[toId] || toId === L.holder || L.fly) return;
    const from = P(ballTok());
    // Out of a rotation: the X-out sticks (help the helper).
    if (L.rot && L.rotR && L.rotK > 0.5) (L.rotR.xout || []).forEach(([a, b]) => swap(a, b));
    L.rot = null;
    L.rotR = null;
    const r = L.off[toId];
    L.fly = { from, to: toId, t: 0, dur: clamp(dist(from, P(r)) / 900, 0.25, 0.6) };
    L.holder = toId;
    L.lastOut = dist(P(r), RIM) > DRIVE_OUT ? P(r) : null;
    // The catcher's man closes out, hands high.
    const m = DF().matchups(fullFrame());
    L.closer = Object.keys(m).find((xId) => m[xId] === toId) || null;
    L.closeT = 1.4;
  }

  /* ---------- drawing ---------- */
  function render() {
    if (!svg) return;
    const f = fullFrame();
    const fly = L.fly ? ballTok() : null;
    const ball = fly || readBall();
    const jobs = L.rot ? DF().jobsOf(L.rot.snap) : DF().jobsOf(f);
    const lines = L.showLines ? `<g class="matchups">${D().matchupMarkup(f, jobs, {})}</g>` : "";
    const offM = Object.values(L.off)
      .map((o) => D().tokenMarkup(o, {}).replace('class="tok tok-o', `class="tok tok-o${o.id === L.holder ? " has-ball" : ""}`))
      .join("");
    const xM = xToks()
      .map((x) => {
        const js = jobs[x.id] || [];
        const tag = L.showJobs && js.length ? js.map((j) => (DF().role(j) || {}).tag).filter(Boolean).join("/") : "";
        const label = tag ? `<g class="live-tag" transform="translate(${x.x.toFixed(1)},${(x.y + (x.y < 70 ? 30 : -30)).toFixed(1)})"><rect x="${-(tag.length * 4.3 + 7).toFixed(1)}" y="-9" width="${(tag.length * 8.6 + 14).toFixed(1)}" height="18" rx="9" /><text y="4.3">${esc(tag)}</text></g>` : "";
        return D().tokenMarkup(x, { face: L.face[x.id] }) + label;
      })
      .join("");
    const ballM = D().tokenMarkup({ ...ball, id: "ball" }, {});
    BH.$(".live-layer", svg).innerHTML = lines + offM + xM + ballM;
  }

  function svgPoint(evt) {
    const pt = svg.createSVGPoint();
    pt.x = evt.clientX;
    pt.y = evt.clientY;
    const m = svg.getScreenCTM();
    if (!m) return [0, 0];
    const q = pt.matrixTransform(m.inverse());
    const e = BH.court.PAD - 8;
    return [clamp(q.x, -e, BH.court.W + e), clamp(q.y, -e, BH.court.height(L.court) + e)];
  }
  function onDown(evt) {
    const el = evt.target.closest("[data-tok]");
    const id = el && el.dataset.tok;
    if (!id || !L.off[id]) return;
    evt.preventDefault();
    const p = svgPoint(evt);
    L.drag = { id, dx: L.off[id].x - p[0], dy: L.off[id].y - p[1], sx: evt.clientX, sy: evt.clientY, moved: false };
    svg.setPointerCapture && svg.setPointerCapture(evt.pointerId);
  }
  function onMove(evt) {
    if (!L.drag) return;
    if (!L.drag.moved && Math.hypot(evt.clientX - L.drag.sx, evt.clientY - L.drag.sy) < 6) return;
    L.drag.moved = true;
    const p = svgPoint(evt);
    const o = L.off[L.drag.id];
    o.x = Math.round((p[0] + L.drag.dx) * 10) / 10;
    o.y = Math.round((p[1] + L.drag.dy) * 10) / 10;
  }
  function onUp() {
    const d = L.drag;
    L.drag = null;
    if (d && !d.moved) pass(d.id);
  }

  /* ---------- view ---------- */
  function controls() {
    const groups = [...new Set(((BH.board && BH.board.SCENARIOS) || []).map((s) => s.group))];
    const opts = groups
      .map((g) => `<optgroup label="${esc(g)}">${BH.board.SCENARIOS.filter((s) => s.group === g).map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("")}</optgroup>`)
      .join("");
    return `
      <div class="live-bar">
        <button class="btn" data-act="back">${icons.prev}<span>Whiteboard</span></button>
        <button class="btn" data-act="reset">${icons.undo}<span>Reset</span></button>
        <label class="live-pick"><span class="sr">Scenario</span><select data-act="scenario"><option value="">Scenarios…</option>${opts}</select></label>
        <div class="seg">
          <button data-act="jobs" class="${L.showJobs ? "on" : ""}" aria-pressed="${L.showJobs}">Jobs</button>
          <button data-act="lines" class="${L.showLines ? "on" : ""}" aria-pressed="${L.showLines}">Lines</button>
          <button data-act="slow" class="${L.slow ? "on" : ""}" aria-pressed="${L.slow}">Slow</button>
        </div>
        <span class="live-hint">Drag any player · tap a teammate to pass</span>
        <button class="btn" data-act="full">Full screen</button>
      </div>`;
  }
  function wire() {
    const bar = BH.$(".live-bar", root);
    BH.$('[data-act="back"]', bar).addEventListener("click", () => (location.hash = "#board"));
    BH.$('[data-act="reset"]', bar).addEventListener("click", () => load(L.start));
    BH.$('[data-act="scenario"]', bar).addEventListener("change", (e) => {
      const id = e.target.value;
      if (!id || !BH.board.liveFromScenario) return;
      const st = BH.board.liveFromScenario(id);
      if (st) load(st);
      e.target.blur();
    });
    const toggle = (act, key) =>
      BH.$(`[data-act="${act}"]`, bar).addEventListener("click", (e) => {
        L[key] = !L[key];
        e.currentTarget.classList.toggle("on", L[key]);
        e.currentTarget.setAttribute("aria-pressed", L[key]);
      });
    toggle("jobs", "showJobs");
    toggle("lines", "showLines");
    toggle("slow", "slow");
    BH.$('[data-act="full"]', bar).addEventListener("click", fullScreen);
    svg.addEventListener("pointerdown", onDown);
    svg.addEventListener("pointermove", onMove);
    svg.addEventListener("pointerup", onUp);
    svg.addEventListener("pointercancel", () => (L.drag = null));
  }
  function fullScreen() {
    const el = document.documentElement;
    try {
      if (document.fullscreenElement) document.exitFullscreen();
      else if (el.requestFullscreen) el.requestFullscreen().catch(() => BH.toast("Full screen isn't allowed here. The court already fills the window."));
      else BH.toast("Full screen isn't allowed here. The court already fills the window.");
    } catch (e) {
      BH.toast("Full screen isn't allowed here. The court already fills the window.");
    }
  }
  function onKey(e) {
    if (document.body.dataset.view !== "live" || /input|select|textarea/i.test((e.target && e.target.tagName) || "")) return;
    if (e.key === "r" || e.key === "R") load(L.start);
    else if (e.key === "f" || e.key === "F") fullScreen();
    else if (e.key === "Escape" && !document.fullscreenElement) location.hash = "#board";
  }

  function render0(host) {
    root = host;
    const st = BH.board && BH.board.liveStart ? BH.board.liveStart() : null;
    if (st) load(st);
    host.innerHTML = `
      <section class="view-live">
        ${controls()}
        <div class="live-stage">
          <svg class="court live-svg" viewBox="${BH.court.viewBox(L.court)}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Live court: drag the offense, the defense reacts">
            <g class="court-host">${BH.court.markup(L.court)}</g>
            <g class="live-layer"></g>
          </svg>
        </div>
      </section>`;
    svg = BH.$(".live-svg", host);
    wire();
    document.addEventListener("keydown", onKey);
    L.last = 0;
    cancelAnimationFrame(L.raf);
    L.raf = requestAnimationFrame(tick);
  }

  BH.live = {
    render: render0,
    leave() {
      cancelAnimationFrame(L.raf);
      L.raf = 0;
      document.removeEventListener("keydown", onKey);
      svg = null;
    },
    /* For tests: the state, and a way to drag or pass without a mouse. */
    state: () => L,
    moveTo(id, x, y) {
      if (L.off[id]) (L.off[id].x = x), (L.off[id].y = y);
    },
    pass,
  };
})();

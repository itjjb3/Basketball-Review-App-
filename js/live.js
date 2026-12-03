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
  const DRIVE_IN = 188, // inside this (from the rim) after being outside: a drive (just inside the arc: the Wall helps early)
    DRIVE_OUT = 198; // back out past this: the drive's over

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
    screen: null, // a ball screen: { sid, hid, dir, h0, spot, side, used }
    cv: {}, // coverage tags on X's this frame: { dx1: "over" }
    hdir: null, // which way the ball handler is going (smoothed)
    hlast: null,
    moves: {}, // players running a move from the menu: { o4: { pts, t, dur, after, wait } }
    offScreen: null, // an off-ball screen: { sid, rid }
    status: "",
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
      if (L.cv[x.id]) t.cv = L.cv[x.id];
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
    L.screen = null;
    L.cv = {};
    L.slipUntil = 0;
    L.sprintUntil = {};
    L.hdir = null;
    L.hlast = null;
    L.moves = {};
    L.offScreen = null;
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
  /* ---------- ball screens (the same rules as the whiteboard) ----------
     A teammate dragged up to the ball handler sets a ball screen. Going RIGHT: the on-ball
     gets over the top and the screener's man comes up level, ready to hedge; when the
     handler comes off it the big HARD HEDGES into his path and the on-ball fights OVER;
     when the screener rolls, the roll-side corner defender tags him until the big recovers.
     Going LEFT: the on-ball forces him into it and the big DROPS and contains, the on-ball
     chases on his hip. Driving the other way (reject) is a drive. */
  const SCREEN_ON = 38,
    SCREEN_OFF = 115;
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
  const mul = (a, k) => [a[0] * k, a[1] * k];
  const unit = (v) => {
    const L2 = Math.hypot(v[0], v[1]) || 1;
    return [v[0] / L2, v[1] / L2];
  };
  const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
  function screenCheck(h) {
    const H = P(h);
    const sc = L.screen;
    if (sc) {
      const sOn = L.off[sc.sid];
      if (!sOn || L.holder !== sc.hid) return void (L.screen = null);
      if (!sc.used && dist(H, sc.h0) < 10) {
        // Until he starts coming off it, the screen's direction follows where the screener sets it.
        const dx = sOn.x - h.x;
        sc.dir = dx > 8 ? "right" : dx < -8 ? "left" : "straight";
        sc.side = Math.sign(cross(sub(RIM, sc.h0), sub(P(sOn), sc.h0)));
        sc.spot = P(sOn).slice();
        sc.kind = null;
        sc.kind = screenKind(sc);
      }
      if (!sc.used && sc.slip) {
        // Slip: he never sets it. No screen, no hedge or drop: his man goes with him.
        L.screen = null;
        L.slipUntil = performance.now() + 2200;
        L.slipId = sc.sid;
        return;
      }
      const away = dist(H, sc.h0);
      if (!sc.used && away > 30) {
        // He came off it: over the screen's side (use it), or the other way (reject: a drive).
        const side = Math.sign(cross(sub(RIM, sc.h0), sub(H, sc.h0)));
        if (sc.side && side && side !== sc.side) return void (L.screen = null);
        sc.used = true;
      }
      if (dist(H, sc.spot) > SCREEN_OFF && dist(P(sOn), H) > SCREEN_OFF) L.screen = null;
      return;
    }
    if (dist(H, RIM) < 140) return;
    const slipping = L.slipUntil && performance.now() < L.slipUntil ? L.slipId : null;
    const near = Object.values(L.off).find((o) => o.id !== h.id && o.id !== slipping && dist(P(o), H) < SCREEN_ON);
    if (!near) return;
    const dx = near.x - h.x;
    L.screen = {
      sid: near.id,
      hid: h.id,
      dir: dx > 8 ? "right" : dx < -8 ? "left" : "straight",
      h0: H.slice(),
      spot: P(near).slice(),
      side: Math.sign(cross(sub(RIM, H), sub(P(near), H))),
      used: false,
    };
  }
  function applyScreen(out) {
    const sc = L.screen;
    const h = L.off[sc.hid],
      sOn = L.off[sc.sid];
    const H = P(h),
      S = P(sOn);
    const m = DF().matchups(fullFrame());
    const guardOf = (oid) => Object.keys(m).find((xId) => m[xId] === oid);
    const onX = guardOf(h.id),
      bigX = guardOf(sOn.id);
    const toS = unit(sub(S, H)),
      outward = unit(sub(H, RIM)),
      toRim = unit(sub(RIM, H));
    const dirH = L.hdir || toS;
    let on = null,
      big = null;
    if (!sc.used) {
      if (sc.dir === "right") {
        on = add(add(H, mul(toS, 12)), mul(outward, 14));
        big = add(S, mul(unit(sub(RIM, S)), 16)); // level with the screen, ready to jump out
        Object.assign(L.cv, { [onX]: "over", [bigX]: "hedge" });
      } else if (sc.dir === "left") {
        on = add(add(H, mul(toS, -20)), mul(toRim, 12)); // forcing him into it
        big = lerp(S, RIM, 0.4);
        Object.assign(L.cv, { [onX]: "force", [bigX]: "drop" });
      } else {
        big = lerp(S, RIM, 0.4);
        Object.assign(L.cv, { [bigX]: "contain" });
      }
    } else if (sc.dir === "right") {
      // He hedges only while the handler is coming off the screen, then sprints back to his
      // man: rolling, popping or still standing there.
      const moved = dist(S, sc.spot) > 35;
      const rolled = moved && dist(S, RIM) < dist(sc.spot, RIM) - 15;
      const popped = moved && !rolled; // he moved off the screen, not toward the rim
      const recover = dist(H, sc.spot) > (popped ? 25 : 38);
      big = recover ? add(S, mul(unit(sub(H, S)), 20)) : add(add(H, mul(dirH, 24)), mul(outward, 6));
      if (recover && bigX) L.sprint[bigX] = true;
      on = add(add(H, mul(dirH, -20)), mul(outward, 8));
      Object.assign(L.cv, { [onX]: "over", [bigX]: "hedge" });
      if (rolled && !recover) {
        // The roll-side corner defender tags the roller until the big gets back.
        const rs = S[0] >= 250 ? 1 : -1;
        const cornerMan = Object.values(L.off).find((o) => o.id !== h.id && o.id !== sOn.id && o.y < 130 && Math.abs(o.x - 250) > 150 && (o.x >= 250 ? 1 : -1) === rs);
        const tagX = cornerMan && guardOf(cornerMan.id);
        if (tagX && out[tagX] && tagX !== onX && tagX !== bigX) out[tagX] = lerp(out[tagX], add(S, mul(unit(sub(H, S)), 18)), 0.6);
      }
    } else {
      const moved = dist(S, sc.spot) > 35;
      const popped = moved && !(dist(S, RIM) < dist(sc.spot, RIM) - 15); // off the screen, not rolling
      if (sc.used && popped && dist(H, sc.spot) > 25) {
        // A pick and pop out of the drop: the big closes out to the popper.
        big = add(S, mul(unit(sub(H, S)), 20));
        if (bigX) L.sprint[bigX] = true;
      } else big = lerp(add(H, mul(toRim, 34)), S, 0.3); // the drop: between him and the rim, near the roller
      on = add(H, mul(dirH, -22)); // chasing on his hip
      Object.assign(L.cv, sc.dir === "left" ? { [onX]: "force", [bigX]: "drop" } : { [bigX]: "contain" });
    }
    if (onX && on && out[onX]) out[onX] = on;
    if (bigX && big && out[bigX]) out[bigX] = big;
    return bigX;
  }

  function targets() {
    const out = {};
    DF()
      .place(offFrame(), L.guard)
      .forEach((x) => (out[x.id] = [x.x, x.y]));
    L.rotK = 0;
    L.rotR = null;
    L.cv = {};
    L.sprint = {};
    const nowT = performance.now();
    Object.keys(L.sprintUntil || {}).forEach((id) => {
      if (L.sprintUntil[id] > nowT) L.sprint[id] = true;
      else delete L.sprintUntil[id];
    });
    L.bigX = null;
    const h = L.off[L.holder];
    if (!h || L.fly) return out;
    const dH = dist(P(h), RIM);
    // A ball screen: its coverage, instead of a drive rotation, while it's on.
    screenCheck(h);
    if (L.screen) {
      if (dH > DRIVE_OUT) L.lastOut = P(h);
      L.rot = null;
      L.bigX = applyScreen(out);
      applyOffScreen(out);
      return out;
    }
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
        const early = r.early || [];
        r.ends.forEach((x) => {
          // The Wall (early help) and the Bear (jumps in front) get there ahead of the drive.
          const kk = early.includes(x.id) ? clamp(k * 2.2, 0, 1) : k;
          if (out[x.id]) out[x.id] = lerp(out[x.id], [x.x, x.y], kk);
          if (early.includes(x.id) && k > 0) L.sprint[x.id] = true;
        });
        if (k > 0.15) (r.snipe || []).forEach((id) => (L.cv[id] = "snipe"));
        L.rotR = r;
        L.rotK = k;
      } catch (e) {
        console.warn(e);
      }
    }
    applyOffScreen(out);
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
    const hh = L.off[L.holder];
    if (hh) {
      if (L.hlast && L.hlast.id === hh.id) {
        const mv = [hh.x - L.hlast.x, hh.y - L.hlast.y];
        if (Math.hypot(mv[0], mv[1]) > 0.4) {
          const u = unit(mv);
          L.hdir = L.hdir ? unit(lerp(L.hdir, u, 0.25)) : u;
        }
      } else L.hdir = null;
      L.hlast = { id: hh.id, x: hh.x, y: hh.y };
    }
    stepMoves(dt);
    const tg = targets();
    // Glide toward the spot: quick but smooth, with a top speed ("Slow" halves both).
    const tau = L.slow ? 0.3 : 0.14,
      top = L.slow ? 170 : 380;
    Object.values(L.xs).forEach((x) => {
      const t = tg[x.id];
      if (!t) return;
      const d = dist(P(x), t);
      if (d < 0.05) return void (L.vel[x.id] = 0);
      const fast = L.sprint && L.sprint[x.id];
      let step = d * (1 - Math.exp(-dt / (fast ? tau * 0.55 : tau)));
      step = Math.min(step, (fast ? top * 1.5 : top) * dt);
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
      if (id === wallX || id === L.bigX || (L.rotR && L.rotR.front === id && L.rotK > 0.3)) w = angTo(P(x), ball);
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
    L.screen = null;
    const r = L.off[toId];
    let before = {};
    try {
      before = DF().roles(fullFrame());
    } catch (e) {}
    L.fly = { from, to: toId, t: 0, dur: clamp(dist(from, P(r)) / 900, 0.25, 0.6) };
    L.holder = toId;
    // When the ball moves, we move: whoever goes from two passes away to one pass away
    // sprints to the gap or the deny.
    try {
      const after = DF().roles(fullFrame());
      const until = performance.now() + 900;
      Object.keys(after).forEach((id) => {
        const was = before[id];
        if ((after[id] === "gap" || after[id] === "deny") && was !== "gap" && was !== "deny" && was !== "ball") L.sprintUntil[id] = until;
      });
    } catch (e) {}
    L.lastOut = dist(P(r), RIM) > DRIVE_OUT ? P(r) : null;
    // The catcher's man closes out, hands high.
    const m = DF().matchups(fullFrame());
    L.closer = Object.keys(m).find((xId) => m[xId] === toId) || null;
    L.closeT = 1.4;
  }

  /* ---------- drawing ---------- */
  const HINT = "Drag any player · tap a teammate to pass · right-click or hold a player for his moves";
  function statusText() {
    if (L.screen) {
      const sc = L.screen;
      const cov = sc.dir === "right" ? "OVER / HEDGE" : sc.dir === "left" ? "FORCE / DROP" : "CONTAIN";
      return `${(sc.kind || screenKind(sc)) === "side" ? "Side" : "Middle"} ball screen going ${sc.dir === "straight" ? "straight" : sc.dir}: ${cov}${sc.used ? " · he's using it" : ""}`;
    }
    if (L.slipUntil && performance.now() < L.slipUntil) return "Slip: no screen · his man goes with him";
    if (L.rot) return "Drive: the Wall helps, the Bear helps the helper, the Gap and the Deny snipe and grab";
    if (L.offScreen) return "Off-ball screen: shoot the gap (his man goes under)";
    return HINT;
  }
  function render() {
    if (!svg) return;
    const st = statusText();
    if (st !== L.status) {
      L.status = st;
      const el = root && BH.$(".live-hint", root);
      if (el) {
        el.textContent = st;
        el.classList.toggle("on", st !== HINT);
      }
    }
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
        // An X playing the ball screen shows his coverage (OVER, HEDGE...) instead of his job.
        const tag = L.showJobs && js.length && !x.cv ? js.map((j) => (DF().role(j) || {}).tag).filter(Boolean).join("/") : "";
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
    if (evt.button === 2) return; // right click: the menu (contextmenu)
    closeMenu();
    const p = svgPoint(evt);
    delete L.moves[id]; // you take him over
    L.drag = { id, dx: L.off[id].x - p[0], dy: L.off[id].y - p[1], sx: evt.clientX, sy: evt.clientY, moved: false };
    // Press and hold (a tablet's right click): his moves.
    const cx = evt.clientX,
      cy = evt.clientY;
    L.drag.hold = setTimeout(() => {
      if (L.drag && !L.drag.moved && L.drag.id === id) {
        L.drag.menu = true;
        openMenu(id, cx, cy);
      }
    }, 520);
    svg.setPointerCapture && svg.setPointerCapture(evt.pointerId);
  }
  function onMove(evt) {
    if (!L.drag) return;
    if (!L.drag.moved && Math.hypot(evt.clientX - L.drag.sx, evt.clientY - L.drag.sy) < 6) return;
    if (L.drag.menu) return;
    clearTimeout(L.drag.hold);
    L.drag.moved = true;
    const p = svgPoint(evt);
    const o = L.off[L.drag.id];
    o.x = Math.round((p[0] + L.drag.dx) * 10) / 10;
    o.y = Math.round((p[1] + L.drag.dy) * 10) / 10;
    if (o.id !== L.holder && (!L.offScreen || L.offScreen.sid !== o.id)) {
      const near = Object.values(L.off).find((t) => t.id !== o.id && t.id !== L.holder && dist(P(t), P(o)) < 40);
      if (near) L.offScreen = { sid: o.id, rid: near.id };
    }
  }
  function onUp() {
    const d = L.drag;
    L.drag = null;
    if (d) clearTimeout(d.hold);
    if (d && !d.moved && !d.menu) pass(d.id);
  }

  /* ---------- moves from the menu ---------- */
  const NAMES = { 1: "Racker", 2: "Lock", 3: "Lock", 4: "Rabbit", 5: "Dragon" };
  const who = (o) => `${o.n}${NAMES[o.n] ? " · " + NAMES[o.n] : ""}`;
  const sideOf = (q) => (q[0] >= 250 ? 1 : -1);
  const SP = {
    corner: (s) => [s > 0 ? 470 : 30, 42],
    wing: (s) => [s > 0 ? 415 : 85, 215],
    slot: (s) => [250 + s * 78, 268],
    elbow: (s) => [250 + s * 60, 190],
    nail: () => [250, 190],
    block: (s) => [250 + s * 75, 76],
    rim: (s) => [250 + s * 24, 82],
  };
  const isOpen = (q, except) => Object.values(L.off).every((o) => o.id === except || dist(P(o), q) > 45);
  function polyLen(pts) {
    let n = 0;
    for (let i = 1; i < pts.length; i++) n += dist(pts[i - 1], pts[i]);
    return n;
  }
  function pointAlong(pts, k) {
    const total = polyLen(pts);
    let want = total * k;
    for (let i = 1; i < pts.length; i++) {
      const seg = dist(pts[i - 1], pts[i]);
      if (want <= seg || i === pts.length - 1) return lerp(pts[i - 1], pts[i], seg ? clamp(want / seg, 0, 1) : 1);
      want -= seg;
    }
    return pts[pts.length - 1];
  }
  /* He runs to the end of pts at game speed ("Slow" halves it), then after() runs. */
  function moveAlong(id, pts, after, wait = 0) {
    const o = L.off[id];
    if (!o) return;
    const raw = pts.map((q) => [clamp(q[0], 14, 486), clamp(q[1], 14, 470)]);
    const speed = L.slow ? 140 : 280;
    L.moves[id] = { raw, pts: [P(o), ...raw], t: 0, dur: Math.max(0.35, polyLen([P(o), ...raw]) / speed), after, wait };
  }
  function stepMoves(dt) {
    Object.keys(L.moves).forEach((id) => {
      const mv = L.moves[id];
      const o = L.off[id];
      if (!o) return void delete L.moves[id];
      if (mv.wait > 0) {
        mv.wait -= dt;
        if (mv.wait <= 0) mv.pts = [P(o), ...mv.raw]; // he starts from wherever he is now
        return;
      }
      mv.t = Math.min(1, mv.t + dt / mv.dur);
      const e = mv.t < 0.5 ? 2 * mv.t * mv.t : 1 - Math.pow(-2 * mv.t + 2, 2) / 2;
      const q = pointAlong(mv.pts, e);
      o.x = q[0];
      o.y = q[1];
      if (mv.t >= 1) {
        delete L.moves[id];
        if (mv.after) mv.after();
      }
    });
  }
  const ballSide = (o) => {
    const h = L.off[L.holder];
    return h && Math.abs(h.x - 250) > 15 ? sideOf(P(h)) : sideOf(P(o));
  };
  /* Which shoulder is the middle of the floor: +1 his right, -1 his left (as he faces the rim). */
  function middleSign(H) {
    const toR = unit(sub(RIM, H));
    const right = [-toR[1], toR[0]];
    if (Math.abs(H[0] - 250) < 20) return 1;
    return Math.sign(right[0] * (250 - H[0])) || 1;
  }
  /* A ball screen on his middle shoulder (he goes to the middle) or his sideline shoulder
     (he goes to the sideline / baseline). Lock Left plays it by direction: going right is
     Hard Hedge, going left is Force + Drop. */
  function ballScreen(id, kind = "middle") {
    const h = L.off[L.holder];
    if (!h || id === L.holder || !L.off[id]) return;
    const H = P(h);
    const toR = unit(sub(RIM, H));
    const right = [-toR[1], toR[0]];
    const sgn = kind === "side" ? -middleSign(H) : middleSign(H);
    const spot = add(add(H, mul(right, 24 * sgn)), mul(toR, 10));
    moveAlong(id, [lerp(P(L.off[id]), spot, 0.5), spot]);
  }
  /* Is the screen set for the middle or the side? (Where the screener is, from the handler.) */
  function screenKind(sc) {
    const h = L.off[sc.hid];
    if (!h) return "";
    const H = P(h);
    const toR = unit(sub(RIM, H));
    const right = [-toR[1], toR[0]];
    const sOn = L.off[sc.sid];
    const lat = sOn ? Math.sign((sOn.x - H[0]) * right[0] + (sOn.y - H[1]) * right[1]) : 0;
    return lat === middleSign(H) ? "middle" : "side";
  }
  const edgeToward = (q) => clampPt(add(RIM, mul(unit(sub(q, RIM)), 125)));
  const clampPt = (q) => [clamp(q[0], 14, 486), clamp(q[1], 14, 470)];
  /* The ball handler uses the screen: over the top of it, then turn the corner toward the
     edge of the paint on the screen's side. */
  function useScreen(then) {
    const sc = L.screen;
    const h = sc && L.off[sc.hid],
      sOn = sc && L.off[sc.sid];
    if (!h || !sOn) return;
    const H = P(h),
      S = P(sOn);
    const top = add(S, mul(unit(sub(S, RIM)), 22));
    const through = unit(sub(S, H));
    moveAlong(h.id, [top, edgeToward(add(S, mul(through, 70)))]);
    if (then) screenerGoes(sOn.id, then, 0.25);
  }
  /* The screener after the screen: pick and roll (to the rim) or pick and pop (to the arc). */
  function screenerGoes(id, how, wait = 0) {
    const o = L.off[id];
    if (!o) return;
    const S = P(o);
    const s = sideOf(S);
    if (how === "roll") return moveAlong(id, [lerp(S, SP.rim(s), 0.5), SP.rim(s)], null, wait);
    if (how === "slip") {
      // Slip: out of the screen before it's set, straight to the rim.
      if (L.screen && L.screen.sid === id && !L.screen.used) L.screen.slip = true;
      return moveAlong(id, [lerp(S, SP.rim(s), 0.45), SP.rim(s)], null, wait);
    }
    const h = L.off[L.holder];
    const H = h ? P(h) : S;
    // Pop: back out to the open spot on the arc, away from where the ball is going.
    const spots = [SP.slot(s), SP.wing(s), SP.slot(-s), [250, 285]].filter((q) => isOpen(q, id) && dist(q, H) > 70);
    const to = spots.sort((a, b) => dist(a, S) - dist(b, S))[0] || add(S, mul(unit(sub(S, RIM)), 60));
    moveAlong(id, [to], null, wait);
  }
  /* He rejects it: drives the other way (Lock Left plays it as a drive). */
  function rejectScreen() {
    const sc = L.screen;
    const h = sc && L.off[sc.hid],
      sOn = sc && L.off[sc.sid];
    if (!h || !sOn) return;
    const H = P(h);
    const away = unit(sub(H, P(sOn)));
    const end = edgeToward(add(H, mul(away, 60)));
    moveAlong(h.id, [lerp(H, end, 0.5), end]);
  }
  /* Dribble at a teammate: the ball handler dribbles at him, he cuts back door. */
  function dribbleAt(tid) {
    const h = L.off[L.holder],
      t = L.off[tid];
    if (!h || !t || tid === h.id) return;
    const H = P(h),
      T = P(t);
    const stop = add(T, mul(unit(sub(H, T)), 42));
    moveAlong(h.id, [lerp(H, stop, 0.5), stop]);
    const s = sideOf(T);
    moveAlong(tid, [lerp(T, SP.rim(s), 0.5), SP.rim(s)], null, 0.3);
  }
  /* An off-ball screen's read for the man it's set for: take it (come off to the wing),
     curl it (tight into the lane), or reject it (back door to the rim). */
  function offRead(rid, read) {
    const r = L.off[rid];
    if (!r) return;
    let sc = L.offScreen && L.offScreen.rid === rid ? L.offScreen : null;
    if (!sc) {
      const near = Object.values(L.off).find((o) => o.id !== rid && o.id !== L.holder && dist(P(o), P(r)) < 45);
      if (!near) return;
      sc = L.offScreen = { sid: near.id, rid };
    }
    const S = P(L.off[sc.sid]),
      T = P(r);
    const s = sideOf(T);
    if (read === "take") moveAlong(rid, [add(S, [s * 22, 0]), T[1] < 120 ? SP.wing(s) : SP.slot(s)]);
    else if (read === "curl") moveAlong(rid, [add(S, mul(unit(sub(S, RIM)), 20)), [250 + s * 35, 165]]);
    else moveAlong(rid, [lerp(T, SP.rim(s), 0.5), SP.rim(s)]);
  }
  const ACTIONS = {
    basket: (o) => moveAlong(o.id, [lerp(P(o), SP.rim(sideOf(P(o))), 0.6), SP.rim(sideOf(P(o)))]),
    elbow: (o) => moveAlong(o.id, [SP.elbow(ballSide(o))]),
    nail: (o) => moveAlong(o.id, [SP.nail()]),
    lift: (o) => moveAlong(o.id, [SP.wing(sideOf(P(o)))]),
    drift: (o) => {
      const s = sideOf(P(o));
      const next = o.y > 240 ? SP.wing(s) : SP.corner(s);
      moveAlong(o.id, [next]);
    },
    corner: (o) => {
      const c = [SP.corner(sideOf(P(o))), SP.corner(-sideOf(P(o)))].find((q) => isOpen(q, o.id)) || SP.corner(sideOf(P(o)));
      moveAlong(o.id, [lerp(P(o), c, 0.5), c]);
    },
    slot: (o) => {
      const c = [SP.slot(sideOf(P(o))), SP.slot(-sideOf(P(o)))].find((q) => isOpen(q, o.id)) || SP.slot(sideOf(P(o)));
      moveAlong(o.id, [c]);
    },
    post: (o) => {
      const b = SP.block(ballSide(o));
      moveAlong(o.id, [lerp(P(o), b, 0.6), b]);
    },
    screen: (o) => ballScreen(o.id),
    roll: (o) => moveAlong(o.id, [lerp(P(o), SP.rim(sideOf(P(o))), 0.5), SP.rim(sideOf(P(o)))]),
    pop: (o) => screenerGoes(o.id, "pop"),
    popOld: (o) => {
      const s = sideOf(P(o));
      const c = [SP.slot(s), SP.wing(s), SP.slot(-s)].filter((q) => isOpen(q, o.id)).sort((a, b) => dist(a, P(o)) - dist(b, P(o)))[0] || SP.slot(s);
      moveAlong(o.id, [c]);
    },
  };
  // A down screen: he sets it just above his teammate, who comes off it to the wing.
  function downScreen(id, forId, read = "take") {
    const t = L.off[forId];
    if (!t || !L.off[id]) return;
    const T = P(t);
    const ds = add(T, [sideOf(T) * -10, 32]);
    moveAlong(id, [lerp(P(L.off[id]), ds, 0.5), ds], () => {
      L.offScreen = { sid: id, rid: forId };
      offRead(forId, read);
    });
  }
  /* Off-ball screen defense, live: SHOOT THE GAP. The cutter's man goes under, between the
     screener and the rim, strongest near the screen; the screener's man stays home. */
  function applyOffScreen(out) {
    const sc = L.offScreen;
    if (!sc) return;
    const sOn = L.off[sc.sid],
      r = L.off[sc.rid];
    if (!sOn || !r) return void (L.offScreen = null);
    const S = P(sOn),
      R = P(r);
    const dR = dist(R, S);
    if (dR > 115) return void (L.offScreen = null);
    const m = DF().matchups(fullFrame());
    const rX = Object.keys(m).find((xId) => m[xId] === r.id);
    if (!rX || !out[rX]) return;
    const gap = add(S, mul(unit(sub(RIM, S)), 24));
    const k = dR < 30 ? 0.5 : clamp(1 - (dR - 30) / 85, 0, 1);
    out[rX] = lerp(out[rX], gap, k);
    L.cv[rX] = "under";
  }

  /* The menu: right click or press and hold a player. */
  function closeMenu() {
    const m = root && BH.$(".live-menu", root);
    if (m) m.remove();
  }
  function openMenu(id, cx, cy, page) {
    closeMenu();
    const o = L.off[id];
    if (!o) return;
    const mates = Object.values(L.off).filter((t) => t.id !== id);
    const hasBall = id === L.holder;
    const item = (act, label) => `<button type="button" data-m="${esc(act)}">${esc(label)}</button>`;
    let body = "";
    if (page === "pass") body = `<p class="lm-h">Pass to</p>${mates.map((t) => item("pass:" + t.id, who(t))).join("")}${item("back", "‹ Back")}`;
    else if (page === "call-middle" || page === "call-side") {
      const kind = page.slice(5);
      const order = mates.slice().sort((a, b) => (b.n === "4") - (a.n === "4"));
      body = `<p class="lm-h">${kind === "side" ? "Side" : "Middle"} ball screen: who sets it?</p>${order.map((t) => item(`call:${kind}:${t.id}`, who(t))).join("")}${item("back", "‹ Back")}`;
    } else if (page === "dribble") body = `<p class="lm-h">Dribble at (he cuts back door)</p>${mates.map((t) => item("dribble:" + t.id, who(t))).join("")}${item("back", "‹ Back")}`;
    else if (page === "down") body = `<p class="lm-h">Down screen for</p>${mates.filter((t) => t.id !== L.holder).map((t) => item("page:read-" + t.id, who(t) + " ›")).join("")}${item("back", "‹ Back")}`;
    else if (page && page.startsWith("read-")) {
      const fid = page.slice(5);
      const f = L.off[fid];
      body = `<p class="lm-h">How does ${esc(f ? who(f) : "he")} read it?</p>${item(`down:${fid}:take`, "Take it (come off to the wing)")}${item(`down:${fid}:curl`, "Curl it")}${item(`down:${fid}:back`, "Back door (reject)")}${item("page:down", "‹ Back")}`;
    } else if (hasBall) {
      const onHim = L.screen && L.screen.hid === id;
      body = `<p class="lm-h">${esc(who(o))} · has the ball</p>
        ${onHim ? `<p class="lm-g">The ball screen</p>${item("use", "Use the screen")}${item("use:roll", "Use it · he rolls (pick and roll)")}${item("use:pop", "Use it · he pops (pick and pop)")}${item("slip", "He slips it (no screen)")}${item("reject", "Reject the screen")}` : ""}
        ${item("page:pass", "Pass to ›")}${item("page:call-middle", "Middle ball screen ›")}${item("page:call-side", "Side ball screen ›")}${item("page:dribble", "Dribble at ›")}`;
    } else {
      const screened = L.offScreen && L.offScreen.rid === id;
      const screening = L.screen && L.screen.sid === id;
      body = `<p class="lm-h">${esc(who(o))}</p>
        ${screening ? `<p class="lm-g">After the ball screen</p>${item("after:roll", "Pick and roll (roll to the rim)")}${item("after:pop", "Pick and pop (pop to the arc)")}${L.screen && !L.screen.used ? item("after:slip", "Slip the screen (cut to the rim)") : ""}` : ""}
        ${screened ? `<p class="lm-g">Read the screen</p>${item("read:take", "Take it (come off to the wing)")}${item("read:curl", "Curl it")}${item("read:back", "Back door (reject)")}` : ""}
        <p class="lm-g">Cuts</p>${item("basket", "Basket cut")}${item("elbow", "Flash to the elbow")}${item("nail", "Flash to the nail")}
        <p class="lm-g">Spacing</p>${item("lift", "Lift to the wing")}${item("drift", "Drift (toward the corner)")}${item("corner", "Fill the corner")}${item("slot", "Fill the slot")}
        <p class="lm-g">Screens</p>${item("screen", "Set a ball screen")}${item("page:down", "Down screen for ›")}${item("roll", "Roll to the rim")}${item("pop", "Pop out")}
        <p class="lm-g">Post</p>${item("post", "Post up (ball-side block)")}`;
    }
    const m = document.createElement("div");
    m.className = "live-menu";
    m.setAttribute("role", "menu");
    m.innerHTML = body;
    BH.$(".view-live", root).appendChild(m);
    // Near the finger, kept on screen.
    const r = m.getBoundingClientRect();
    m.style.left = clamp(cx + 8, 8, innerWidth - r.width - 8) + "px";
    m.style.top = clamp(cy + 8, 8, innerHeight - r.height - 8) + "px";
    BH.$$("[data-m]", m).forEach((b) =>
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        const act = b.dataset.m;
        if (act === "back") return openMenu(id, cx, cy);
        if (act.startsWith("page:")) return openMenu(id, cx, cy, act.slice(5));
        closeMenu();
        const cur = L.off[id];
        if (!cur) return;
        if (act.startsWith("pass:")) return pass(act.slice(5));
        if (act.startsWith("call:")) {
          const [, kind, sid] = act.split(":");
          return ballScreen(sid, kind);
        }
        if (act.startsWith("down:")) {
          const [, fid, read] = act.split(":");
          return downScreen(id, fid, read);
        }
        if (act.startsWith("dribble:")) return dribbleAt(act.slice(8));
        if (act.startsWith("read:")) return offRead(id, act.slice(5));
        if (act === "use") return useScreen();
        if (act.startsWith("use:")) return useScreen(act.slice(4));
        if (act === "slip") return L.screen && screenerGoes(L.screen.sid, "slip");
        if (act.startsWith("after:")) return screenerGoes(id, act.slice(6));
        if (act === "reject") return rejectScreen();
        if (ACTIONS[act]) ACTIONS[act](cur);
      })
    );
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
        <span class="live-hint" aria-live="polite">Drag any player · tap a teammate to pass · right-click or hold a player for his moves</span>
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
    svg.addEventListener("pointercancel", () => {
      if (L.drag) clearTimeout(L.drag.hold);
      L.drag = null;
    });
    svg.addEventListener("contextmenu", (evt) => {
      evt.preventDefault();
      const el = evt.target.closest("[data-tok]");
      if (el && L.off[el.dataset.tok]) openMenu(el.dataset.tok, evt.clientX, evt.clientY);
    });
    root.addEventListener("pointerdown", (evt) => {
      if (!evt.target.closest(".live-menu") && !evt.target.closest("[data-tok]")) closeMenu();
    });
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
    else if (e.key === "Escape" && root && BH.$(".live-menu", root)) closeMenu();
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
    act(id, action) {
      if (ACTIONS[action] && L.off[id]) ACTIONS[action](L.off[id]);
    },
    downScreen,
    callScreen: ballScreen,
    useScreen,
    rejectScreen,
    screenerGoes,
    offRead,
    dribbleAt,
    openMenu,
  };
})();

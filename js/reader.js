/* Play reader: looks at a drawn play step by step and names the parts that are our
   terms and actions (Swing, Kick, Skip, Post Entry, Chin screen, Down screen, Thumb
   Down, Twist, Rub, Get, Pitch, Zoom, Twirl, Drive, Lift, Flash...). Used on the
   playbook page ("What's in this play"), on the whiteboard ("This step") and by
   Continuity to keep a drawn play's identity when it repeats. */
(function () {
  const BH = window.BH;
  const D = () => BH.diagram;
  const RIM = [250, 52.5];
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const side = (p) => (p[0] >= 250 ? 1 : -1);
  const inPaint = (p) => p[0] > 185 && p[0] < 315 && p[1] < 195;
  const isPerimeter = (p) => dist(p, RIM) > 155;
  const isTop = (p) => Math.abs(p[0] - 250) < 60 && p[1] > 215;
  const inCorner = (p) => p[1] < 95 && Math.abs(p[0] - 250) > 150;
  const highArea = (p) => Math.abs(p[0] - 250) < 95 && p[1] > 165 && p[1] < 300; // top of the key to the nail
  const arcKey = (p) => -Math.atan2(Math.max(p[1], 53) - RIM[1], p[0] - RIM[0]);
  const isSlotPt = (p) => isPerimeter(p) && p[1] > 180;
  // Closest the polyline comes to a point (by segment, not just its corners).
  function polyDist(poly, q) {
    let best = Infinity;
    for (let k = 0; k < poly.length; k++) {
      const a = poly[k],
        b = poly[k + 1] || a;
      const dx = b[0] - a[0],
        dy = b[1] - a[1],
        L = dx * dx + dy * dy;
      const u = L ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / L)) : 0;
      best = Math.min(best, Math.hypot(a[0] + u * dx - q[0], a[1] + u * dy - q[1]));
    }
    return best;
  }

  /* One step: frame i of the frames (the step's lines are on frame i). */
  function readStep(frames, i) {
    const f = frames[i];
    if (!f) return [];
    const strokes = (f.strokes || []).filter((s) => s.pts && s.pts.length > 1 && !/^dz/.test(s.id || ""));
    if (!strokes.length) return [];
    const toks = (f.tokens || []).filter((t) => t.t === "o");
    const paths = D().assignPaths(f);
    const name = (t) => (t ? t.n || "?" : "?");
    const P = (t) => [t.x, t.y];
    const ownerOf = (sid) => toks.find((t) => paths[t.id] && (paths[t.id].parts || []).some((x) => x.sid === sid));
    const seqOf = D().seqOf;
    const holderOf = (fr) => {
      const b = (fr.tokens || []).find((t) => t.t === "ball");
      if (!b) return null;
      const os = (fr.tokens || []).filter((t) => t.t === "o");
      return os.find((t) => t.id === b.h) || os.reduce((m, t) => (!m || dist([t.x, t.y], [b.x, b.y]) < dist([m.x, m.y], [b.x, b.y]) ? t : m), null);
    };
    const holder0 = holderOf(f);
    // Who catches a pass: the teammate whose path runs through the catch point (or who is standing there).
    const catcher = (pt, except) => {
      let best = null,
        bd = 40;
      toks.forEach((t) => {
        if (except && t.id === except) return;
        const dd = paths[t.id] ? polyDist(paths[t.id], pt) : dist(P(t), pt);
        if (dd < bd) (bd = dd), (best = t);
      });
      return best;
    };
    const nextFrame = frames[i + 1] && (frames[i + 1].strokes || []).length ? frames[i + 1] : null;
    const nextPaths = nextFrame ? D().assignPaths(nextFrame) : {};
    const prev = i > 0 ? frames[i - 1] : null;
    const screenEndsOf = (fr) => (fr ? (fr.strokes || []).filter((z) => z.t === "screen" && z.pts && z.pts.length > 1).map((z) => z.pts[z.pts.length - 1]) : []);
    const prevScreenEnds = screenEndsOf(prev);
    // The screener stays put until he rolls or pops, maybe a step or two later.
    const recentScreenEnds = prevScreenEnds.concat(screenEndsOf(frames[i - 2]), screenEndsOf(frames[i - 3]));
    const out = [];
    const add = (id, label, who, extra) => {
      if (!out.some((o) => o.label === label && o.who === who)) out.push({ id, label, who, ...(extra || {}) });
    };
    const passes = [];

    // --- screens ---
    const screens = strokes.filter((s) => s.t === "screen");
    const users = {}; // screen id -> the teammate who comes off it
    const screenOwner = {};
    screens.forEach((s) => (screenOwner[s.id] = ownerOf(s.id)));
    const inDouble = new Set();
    for (let a = 0; a < screens.length; a++)
      for (let b = a + 1; b < screens.length; b++) {
        const ea = screens[a].pts[screens[a].pts.length - 1],
          eb = screens[b].pts[screens[b].pts.length - 1];
        if (dist(ea, eb) < 75 && seqOf(screens[a]) === seqOf(screens[b])) inDouble.add(screens[a].id).add(screens[b].id);
      }
    screens.forEach((s) => {
      const S = screenOwner[s.id];
      const E = s.pts[s.pts.length - 1];
      const A = s.pts[0];
      // Who uses it: a teammate (not a screener in the same beat) whose path, at or after the screen, runs by it;
      // or, if no one does this step, the one who does next step.
      const busy = new Set(screens.filter((z) => seqOf(z) === seqOf(s) && screenOwner[z.id]).map((z) => screenOwner[z.id].id));
      const reach = (t) => (t === "dribble" || inDouble.has(s.id) ? 62 : 52);
      const moves = (x) => x.t === "cut" || x.t === "dribble";
      // Best user: earliest beat, then closest to the screen.
      const pick = (list, pathsOf, sameStep) => {
        let best = null;
        list.forEach((t) => {
          if (t.t !== "o" || busy.has(t.id) || (S && t.id === S.id) || !pathsOf[t.id]) return;
          const poly = pathsOf[t.id];
          (poly.parts || []).forEach((x) => {
            if (!moves(x)) return;
            const q = sameStep ? seqOf(strokes.find((z) => z.id === x.sid) || {}) : 99;
            if (sameStep && q < seqOf(s)) return;
            const d = polyDist(poly.slice(x.from, x.to + 1), E);
            if (d >= reach(x.t)) return;
            const score = q * 1000 + d;
            if (!best || score < best.score) best = { id: t.id, score, poly, dribble: x.t === "dribble" };
          });
        });
        return best;
      };
      const hit = pick(toks, paths, true) || (nextFrame ? pick(nextFrame.tokens || [], nextPaths, false) : null);
      const C = hit ? toks.find((z) => z.id === hit.id) : null;
      const Cpath = hit ? hit.poly : null;
      const Cdribbles = !!(hit && hit.dribble);
      users[s.id] = C;
      if (inDouble.has(s.id)) return; // named once below, as a double screen
      const who = `${name(S)}${C ? " for " + name(C) : ""}`;
      const Cend = Cpath ? Cpath[Cpath.length - 1] : null;
      const Cstart = Cpath ? Cpath[0] : null;
      if (C && Cdribbles) {
        if (S && S.n === "4") add("twirl", "Twirl (ball screen)", who);
        else add(null, "Ball screen", who);
        return;
      }
      const downward = E[1] < A[1] - 25;
      const cutterUp = Cstart && Cend && Cend[1] > Cstart[1] + 40;
      const cutterToRim = Cend && (dist(Cend, RIM) < 110 || Cend[1] < Math.min(E[1], Cstart ? Cstart[1] : 999) - 50);
      if (downward && (cutterUp || !C)) {
        if (S && C && S.n === "5" && C.n === "4") add("thumb-down", "Thumb Down (pin-down)", who);
        else add(null, "Down screen", who);
      } else if (C && cutterToRim && highArea(E)) add("chin", "Chin screen", who);
      else if (C && cutterToRim) add(null, "Back screen", who);
      else add(null, "Screen", who);
    });
    // Two screens set together: a double screen (a double ball screen when the man dribbles off it).
    const doneDouble = new Set();
    screens.forEach((a) => {
      if (!inDouble.has(a.id) || doneDouble.has(a.id)) return;
      const ea = a.pts[a.pts.length - 1];
      const b = screens.find((z) => z !== a && inDouble.has(z.id) && !doneDouble.has(z.id) && dist(z.pts[z.pts.length - 1], ea) < 75);
      if (!b) return;
      doneDouble.add(a.id).add(b.id);
      const C = users[a.id] || users[b.id];
      const ballMan = C && holder0 && C.id === holder0.id;
      add(null, ballMan ? "Double ball screen" : "Double screen", `${name(screenOwner[a.id])} and ${name(screenOwner[b.id])}${C ? " for " + name(C) : ""}`);
    });

    // --- the ball: passes and handoffs ---
    const chain = D().ballChain(f, paths);
    const handoffs = []; // player ids who hand it off this step
    let lastPasser = null;
    if (chain) {
      let holderId = holder0 && holder0.id;
      chain.phases.forEach((ph) => {
        if (ph.kind === "carry") {
          if (ph.pid) holderId = ph.pid;
          return;
        }
        const s = strokes.find((z) => z.id === ph.sid);
        if (!s) return;
        const a = s.pts[0],
          b = s.pts[s.pts.length - 1];
        const from = toks.find((t) => t.id === holderId) || catcher(a);
        if (s.t === "shot") return add(null, "Shot", name(from));
        const to = catcher(b, from && from.id);
        const who = `${name(from)} → ${name(to)}`;
        if (s.t === "handoff") {
          if (from) handoffs.push(from.id);
          const dribbled = from && strokes.some((z) => z.t === "dribble" && ownerOf(z.id) && ownerOf(z.id).id === from.id);
          const downBefore = to && Object.values(users).some((u) => u && u.id === to.id);
          if (downBefore) add("zoom", "Zoom (down screen into a handoff)", who);
          else if (from && from.n === "4" && lastPasser && to && lastPasser === to.id) add("get", "Get", who);
          else if (isTop(a)) add("pitch", "Pitch (handoff at the top)", who);
          else if (dribbled) add("rub", "Rub (dribble handoff)", who);
          else add(null, "Handoff", who);
        } else {
          passes.push({ from, to, a, b, s });
          const cutsInside = (pid) => {
            // the passer cuts through the lane after the pass (this step or next)
            const later = (paths[pid] && (paths[pid].parts || []).filter((x) => x.t === "cut" && seqOf(strokes.find((z) => z.id === x.sid) || {}) >= seqOf(s)).map((x) => paths[pid].slice(x.from, x.to + 1))) || [];
            [i + 1, i + 2].forEach((j) => {
              if (!frames[j + 1] || !(frames[j].strokes || []).length) return;
              const pp = D().assignPaths(frames[j])[pid];
              if (pp) later.push(pp);
            });
            return later.some((poly) => poly.some((q) => Math.abs(q[0] - 250) < 80));
          };
          // The Lock: he started the step in the corner, and catches it up the floor or rises with it.
          const lockLifts = to && inCorner(P(to)) && (b[1] > 150 || (paths[to.id] && (paths[to.id].parts || []).some((x) => seqOf(strokes.find((z) => z.id === x.sid) || {}) >= seqOf(s) && paths[to.id][x.to][1] > 150)));
          if (to && lastPasser && to.id === lastPasser) add("back-to-you", "Back to You", who);
          else if (dist(b, RIM) < 115 || (inPaint(b) && b[1] < 150)) add("post-entry", "Post Entry", who);
          else if (!isPerimeter(b)) add(null, "Entry", who);
          else if (from && isSlotPt(a) && side(a) === side(b) && lockLifts && cutsInside(from.id)) add("twist", "Twist", who);
          else if (Math.abs(a[0] - 250) > 25 && Math.abs(b[0] - 250) > 25 && side(a) !== side(b)) {
            const lo = Math.min(arcKey(a), arcKey(b)),
              hi = Math.max(arcKey(a), arcKey(b));
            const between = toks.filter((t) => t !== from && t !== to && dist(P(t), RIM) > 205 && arcKey(P(t)) > lo + 0.05 && arcKey(P(t)) < hi - 0.05);
            if (between.length) add("skip", "Skip", who);
            else add("swing", "Swing", who);
          } else if (Math.abs(a[0] - 250) <= 25 || Math.abs(b[0] - 250) <= 25) add("swing", "Swing", who);
          else add("kick-out", "Kick", who);
        }
        lastPasser = from ? from.id : null;
        holderId = to ? to.id : null;
      });
    }
    // Next step's handoffs (a dribble into a handoff is a Rub, not a drive).
    const nextHandoff = new Set();
    if (nextFrame) {
      const nb = (nextFrame.tokens || []).filter((t) => t.t === "o");
      (nextFrame.strokes || []).filter((z) => z.t === "handoff" && z.pts && z.pts.length > 1).forEach((z) => {
        const q = z.pts[0];
        const m = nb.reduce((best, t) => (!best || dist([t.x, t.y], q) < dist([best.x, best.y], q) ? t : best), null);
        if (m && dist([m.x, m.y], q) < 45) nextHandoff.add(m.id);
      });
    }

    // --- cuts and dribbles ---
    const screenEnds = screens.map((z) => z.pts[z.pts.length - 1]).concat(prevScreenEnds);
    toks.forEach((t) => {
      const poly = paths[t.id];
      if (!poly || !poly.parts) return;
      poly.parts.forEach((x) => {
        const seg = poly.slice(x.from, x.to + 1);
        const a = seg[0],
          b = seg[seg.length - 1];
        if (x.t === "dribble") {
          if (isPerimeter(a) && (inPaint(b) || dist(b, RIM) < 120) && !handoffs.includes(t.id) && !nextHandoff.has(t.id)) add("drive", "Drive", name(t));
          return;
        }
        if (x.t !== "cut") return;
        if (inCorner(a) && !inCorner(b) && b[1] > a[1] + 100 && side(a) === side(b) && isPerimeter(b)) return add("lift", "Lift", name(t));
        // Coming off last step's screen (he's the cutter, not the screener): nothing more to name.
        if (prevScreenEnds.some((e) => dist(e, a) > 20 && polyDist(seg, e) < 52)) return;
        // The screener after his screen: rolls to the rim or pops out.
        const prevScreener = recentScreenEnds.some((e) => dist(e, a) < 12);
        if (prevScreener && dist(b, RIM) < 110) return add(null, "Roll", name(t));
        if (prevScreener && isPerimeter(b)) return add(null, "Pop", name(t));
        if (t.n === "4" && dist(a, RIM) < 115 && b[1] > a[1] + 70 && !isPerimeter(b)) return add(null, "Flash", name(t));
        const usedScreen = Object.values(users).some((u) => u && u.id === t.id) || screenEnds.some((e) => polyDist(seg, e) < 34);
        if (!usedScreen && dist(b, RIM) < 75 && isPerimeter(a)) add(null, "Basket cut", name(t));
      });
    });
    return out;
  }

  /* The whole play: a list per step (empty steps included, so indexes match). */
  function read(diagram) {
    const frames = (diagram && diagram.frames) || [];
    return frames.slice(0, Math.max(0, frames.length - 1)).map((_, i) => readStep(frames, i));
  }

  /* Plain words for one step's terms, e.g. "Swing 1 → 2 · Chin screen 4 for 1". */
  const words = (terms) => terms.map((t) => `${t.label}${t.who ? " " + t.who : ""}`).join(" · ");

  /* Chips for a step's terms: ours link to the playbook page, the rest are plain words. */
  function chips(terms) {
    const esc = BH.esc;
    return terms
      .map((t) => {
        const inner = `${esc(t.label)}${t.who ? ` <small>${esc(t.who)}</small>` : ""}`;
        return t.id && BH.store.get(t.id) ? `<a class="chip term-chip" href="#item-${esc(t.id)}">${inner}</a>` : `<span class="chip term-chip plain">${inner}</span>`;
      })
      .join("");
  }

  /* The play's main actions (what makes it that play): screens, handoffs, Twist, Pitch... */
  const MAIN = /screen|Thumb Down|Twist|Rub|Get|Pitch|Zoom|Twirl|Handoff/;
  const isMain = (t) => MAIN.test(t.label);
  /* For each step k, how many main actions run from step k to the end. */
  function cover(diagram) {
    const r = read(diagram);
    const per = r.map((st) => st.filter(isMain).length);
    return per.map((_, k) => per.slice(k).reduce((a, b) => a + b, 0));
  }


  /* ---- Order of actions: why things move when they do ----
     Learned from the coach's Chin. The rules:
     1. The screen and the man coming off it go together. If he has to get there first, the
        screen is set first. Two men off one screen go one at a time (the passer last).
     2. Pass and cut: the passer cuts right after his pass.
     3. Get there before the catch: a screener's pop or slide, a lift (corner up to the wing)
        and a dribble up with the ball all come before the pass to him. A fill down to the
        corner runs with the pass (they get there together).
     4. When the ball moves, we move: fills and clears go with the ball's first move after
        the screen action. A cut through to the basket goes after the ball is passed.
     5. The easy basket first: we look for the layup or the advantage before the next read,
        so the screener holds until the cutter uses it, then pops, rolls or clears. */
  function orderModel(frames, i) {
    const f = frames[i];
    if (!f) return null;
    const moves = (f.strokes || []).filter(D().isMove);
    if (!moves.length) return null;
    const toks = (f.tokens || []).filter((t) => t.t === "o");
    const paths = D().assignPaths(f);
    const P = (t) => [t.x, t.y];
    const idx = new Map(moves.map((s, k) => [s.id, k]));
    const part = {}; // stroke id -> { pid, k (place in his chain), poly, t }
    toks.forEach((t) => {
      const poly = paths[t.id];
      if (!poly || !poly.parts) return;
      poly.parts.forEach((x, k) => {
        if (idx.has(x.sid)) part[x.sid] = { pid: t.id, k, poly: poly.slice(x.from, x.to + 1), t: x.t };
      });
    });
    const chainOf = (pid) =>
      Object.keys(part)
        .filter((sid) => part[sid].pid === pid)
        .sort((a, b) => part[a].k - part[b].k);
    const role = {}; // stroke id -> { r: role, ...}
    const gt = []; // [a, b]: a after b
    const eq = []; // [a, b]: same time
    const lead = []; // [a, pass]: a goes the beat before the pass
    // Each player's own lines go one after another.
    toks.forEach((t) => {
      const c = chainOf(t.id);
      for (let k = 1; k < c.length; k++) gt.push([c[k], c[k - 1]]);
    });
    // The ball: who passes to whom.
    const b0 = (f.tokens || []).find((t) => t.t === "ball");
    const holder0 = b0 ? toks.find((t) => t.id === b0.h) || toks.reduce((m, t) => (!m || dist(P(t), [b0.x, b0.y]) < dist(P(m), [b0.x, b0.y]) ? t : m), null) : null;
    const catcher = (pt, except) => {
      let best = null,
        bd = 40;
      toks.forEach((t) => {
        if (except && t.id === except) return;
        const dd = paths[t.id] ? polyDist(paths[t.id], pt) : dist(P(t), pt);
        if (dd < bd) (bd = dd), (best = t);
      });
      return best;
    };
    const chain = D().ballChain(f, paths);
    const passes = [];
    const ballMoves = [];
    let holder = holder0 && holder0.id;
    let lastFly = null;
    (chain ? chain.phases : []).forEach((ph) => {
      if (ph.kind === "carry") {
        if (ph.pid) holder = ph.pid;
        (ph.sids || []).forEach((sid) => idx.has(sid) && ballMoves.push(sid));
        return;
      }
      const s = moves.find((z) => z.id === ph.sid);
      if (!s) return;
      const a = s.pts[0],
        b = s.pts[s.pts.length - 1];
      const to = s.t === "shot" ? null : catcher(b, holder);
      passes.push({ sid: s.id, from: holder, to: to && to.id, a, b, t: s.t });
      ballMoves.push(s.id);
      role[s.id] = { r: s.t === "shot" ? "shot" : "pass", from: holder, to: to && to.id };
      if (lastFly) gt.push([s.id, lastFly]);
      lastFly = s.id;
      holder = to ? to.id : holder;
    });
    passes.forEach((p) => {
      chainOf(p.from).forEach((sid) => {
        const x = part[sid];
        const st = x.poly[0],
          en = x.poly[x.poly.length - 1];
        if (dist(en, p.a) < 20 && x.t === "dribble") {
          gt.push([p.sid, sid]);
          role[sid] = role[sid] || { r: "lift-ball", pass: p.sid };
        } else if (dist(en, p.a) < 20) gt.push([p.sid, sid]);
        else if (dist(st, p.a) < 20) {
          gt.push([sid, p.sid]);
          if (x.t === "cut") role[sid] = role[sid] || { r: "pass-cut", pass: p.sid };
        }
      });
      if (!p.to) return;
      chainOf(p.to).forEach((sid) => {
        const x = part[sid];
        const st = x.poly[0],
          en = x.poly[x.poly.length - 1];
        if (dist(en, p.b) < 30) {
          if (x.t === "cut" && en[1] < st[1] - 30) {
            eq.push([sid, p.sid]);
            role[sid] = { r: "fill-with-pass", pass: p.sid };
          } else {
            gt.push([p.sid, sid]);
            lead.push([sid, p.sid]);
            role[sid] = { r: x.t === "screen" ? "screener-catch" : "before-catch", pass: p.sid };
          }
        } else if (dist(st, p.b) < 20) gt.push([sid, p.sid]);
      });
    });
    // Screens and the men coming off them.
    const screenAction = [];
    const passers = new Set(passes.map((p) => p.from));
    moves
      .filter((s) => s.t === "screen" && part[s.id])
      .forEach((s) => {
        const E = s.pts[s.pts.length - 1];
        const owner = part[s.id].pid;
        // His run to his own screen is part of the screen, not a fill.
        chainOf(owner)
          .filter((g) => part[g].k < part[s.id].k)
          .forEach((g) => (role[g] = role[g] || { r: "to-own-screen", screen: s.id }));
        const double = moves.some((z) => z !== s && z.t === "screen" && dist(z.pts[z.pts.length - 1], E) < 75);
        const users = Object.keys(part)
          .filter((sid) => {
            const x = part[sid];
            if (x.pid === owner || (x.t !== "cut" && x.t !== "dribble")) return false;
            if (moves.some((z) => z.t === "screen" && part[z.id] && part[z.id].pid === x.pid && dist(z.pts[z.pts.length - 1], x.poly[0]) < 12)) return false; // a screener rolling or popping
            return polyDist(x.poly, E) < (x.t === "dribble" || double ? 62 : 52);
          })
          .sort((a, b) => (passers.has(part[a].pid) ? 1 : 0) - (passers.has(part[b].pid) ? 1 : 0) || idx.get(a) - idx.get(b));
        const seen = new Set();
        const firsts = users.filter((sid) => (seen.has(part[sid].pid) ? false : seen.add(part[sid].pid)));
        role[s.id] = { r: "screen", users: firsts.map((sid) => part[sid].pid) };
        // Only a screen someone uses this step holds up the fills.
        if (firsts.length) screenAction.push(s.id);
        // The easy basket first: the screener holds until the cutter uses it, then pops, rolls or clears.
        if (firsts[0])
          chainOf(owner)
            .filter((g) => part[g].k > part[s.id].k)
            .forEach((g) => {
              gt.push([g, firsts[0]]);
              role[g] = role[g] || { r: "screener-after", user: part[firsts[0]].pid, screen: s.id };
            });
        firsts.forEach((sid, n) => {
          const c = chainOf(part[sid].pid);
          const pos = c.indexOf(sid);
          role[sid] = { r: n ? "second-user" : "user", screen: s.id };
          screenAction.push(sid);
          // A screener who runs a long way to his spot sets it before the cutter goes.
          const trip = s.pts.reduce((L, q, k) => (k ? L + dist(q, s.pts[k - 1]) : 0), 0);
          if (n) gt.push([sid, firsts[n - 1]]);
          else if (pos === 0 && trip > 200) {
            gt.push([sid, s.id]);
            role[s.id].far = true;
          } else if (pos === 0) eq.push([s.id, sid]);
          else {
            gt.push([c[0], s.id]);
            c.slice(0, pos).forEach((g) => {
              role[g] = role[g] || { r: "to-screen", screen: s.id };
              screenAction.push(g);
            });
          }
        });
      });
    // Everything else: fills and clears, cuts to the basket.
    const fills = [];
    const cutsIn = [];
    Object.keys(part).forEach((sid) => {
      if (role[sid]) return;
      const x = part[sid];
      if (x.t === "dribble") return (role[sid] = { r: "dribble" });
      if (x.t !== "cut") return (role[sid] = { r: "move" });
      const en = x.poly[x.poly.length - 1];
      if (dist(en, RIM) < 115 && x.poly.some((q) => Math.abs(q[0] - 250) < 70)) {
        role[sid] = { r: "basket-cut" };
        cutsIn.push(sid);
      } else {
        role[sid] = { r: "fill" };
        fills.push(sid);
      }
    });
    return { moves, part, role, gt, eq, lead, passes, ballMoves, screenAction, fills, cutsIn, idx };
  }

  /* A suggested order for step i: { strokeId: seq } (1 = first), from the rules above. */
  function suggestOrder(frames, i) {
    const m = orderModel(frames, i);
    if (!m) return null;
    const v = {};
    m.moves.forEach((s) => (v[s.id] = 1));
    const firstPass = m.passes[0] ? m.passes[0].sid : null;
    for (let it = 0; it < 80; it++) {
      let changed = false;
      const up = (id, val) => {
        if (v[id] != null && val > v[id]) (v[id] = val), (changed = true);
      };
      m.gt.forEach(([a, b]) => up(a, v[b] + 1));
      m.eq.forEach(([a, b]) => {
        const mx = Math.max(v[a], v[b]);
        up(a, mx);
        up(b, mx);
      });
      m.lead.forEach(([a, p]) => up(a, v[p] - 1));
      const A = m.screenAction.reduce((mx, id) => Math.max(mx, v[id] || 0), 0);
      const after = m.ballMoves.map((id) => v[id]).filter((x) => x > A);
      // With the ball's next move after the screen action. If the ball already moved, with the
      // last of the screen action; if the ball doesn't move at all, once the screen action is done.
      const fillAt = after.length ? Math.min(...after) : m.ballMoves.length ? A || 1 : A + 1;
      m.fills.forEach((id) => up(id, fillAt));
      if (firstPass) m.cutsIn.forEach((id) => up(id, v[firstPass] + 1));
      if (!changed) break;
    }
    const uniq = [...new Set(Object.values(v))].sort((a, b) => a - b);
    const out = {};
    Object.keys(v).forEach((id) => (out[id] = uniq.indexOf(v[id]) + 1));
    return out;
  }

  /* Why each line of step i moves when it does: { strokeId: "after his pass (pass and cut)" }. */
  function orderWhy(frames, i) {
    const m = orderModel(frames, i);
    if (!m) return {};
    const toks = (frames[i].tokens || []).filter((t) => t.t === "o");
    const n = (pid) => (toks.find((t) => t.id === pid) || {}).n || "?";
    const out = {};
    Object.keys(m.role).forEach((sid) => {
      const r = m.role[sid];
      const firstUserPart = r.r === "screen" && Object.keys(m.role).find((z) => m.role[z].r === "user" && m.role[z].screen === sid);
      const walks = (firstUserPart && m.part[firstUserPart] && m.part[firstUserPart].k > 0) || r.far;
      out[sid] = {
        screen: r.users && r.users.length ? (walks ? (r.far ? `set first: he has a long way to go, then ${n(r.users[0])} comes off it` : `set first: ${n(r.users[0])} has to get to it`) : `with ${n(r.users[0])} coming off it`) : "sets his screen",
        user: m.role[r.screen] && m.role[r.screen].far ? "comes off it once it's set" : "comes off the screen with it",
        "second-user": "second man off the screen",
        "screener-after": `holds the screen until ${n(r.user)} uses it, then goes`,
        "to-screen": "gets to the screen once it's set",
        "to-own-screen": "runs to set his screen",
        "lift-ball": "lifts with the ball before the pass",
        "pass-cut": "after his pass (pass and cut)",
        "before-catch": "gets to his spot before the catch",
        "screener-catch": "screens, then gets the pass",
        "fill-with-pass": "fills the corner with the pass",
        fill: m.ballMoves.length || !m.screenAction.length ? "fills when the ball moves" : "fills once the screen action is done",
        "basket-cut": "cuts once the ball is passed",
        pass: r.to ? `once ${n(r.to)} is ready for it` : "pass",
        shot: "the shot",
        dribble: "dribbles",
        move: "",
      }[r.r];
    });
    return out;
  }

  BH.reader = { read, readStep, words, chips, isMain, cover, orderModel, suggestOrder, orderWhy };
})();

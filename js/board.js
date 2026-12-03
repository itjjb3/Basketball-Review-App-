/* Whiteboard: draw, drag players, and build the call. Sets, triggers and
   formations play as drawn. Actions like Rub, Twirl and Swing run from wherever
   the ball is, so a chain of them on the call bar plays as one possession. */
(function () {
  const BH = window.BH;
  const { esc, icons } = BH;
  const D = () => BH.diagram;
  const E = () => BH.engine;
  const SAVE_KEY = "bh.call";
  const OLD_KEY = "bh.board";
  const STYLE_KEY = "bh.boardStyle";

  const TOOLS = [
    { id: "move", label: "Move", key: "v", icon: "move" },
    { id: "cut", label: "Cut", key: "c", icon: "cut" },
    { id: "dribble", label: "Dribble", key: "d", icon: "dribble" },
    { id: "pass", label: "Pass", key: "p", icon: "pass" },
    { id: "handoff", label: "Handoff", key: "h", icon: "handoff" },
    { id: "shot", label: "Shot", key: "t", icon: "shot" },
    { id: "screen", label: "Screen", key: "s", icon: "screen" },
    { id: "pen", label: "Marker", key: "m", icon: "pen" },
    { id: "erase", label: "Erase", key: "e", icon: "eraser" },
  ];
  const COLORS = [
    { id: "", label: "Ink" },
    { id: "#5b2f9e", label: "Purple" },
    { id: "#c62828", label: "Red" },
    { id: "#1565c0", label: "Blue" },
  ];
  const TRAY = [
    ...[1, 2, 3, 4, 5].map((n) => ({ id: "o" + n, t: "o", n: String(n), label: "Offense " + n })),
    ...[1, 2, 3, 4, 5].map((n) => ({ id: "x" + n, t: "x", n: String(n), label: "Defense " + n })),
    { id: "ball", t: "ball", n: "", label: "Ball" },
    { id: "cone", t: "cone", n: "", label: "Cone" },
  ];

  const S = {
    board: null,
    step: 0,
    segs: [], // the call: [{ id, itemId, start, base?, parts? }]
    history: [],
    note: null, // an item without a diagram whose notes are showing
    tool: "move",
    color: "",
    style: BH.local.get(STYLE_KEY, "floor"),
    libQ: "",
    pendingOpen: null,
    sheetOpen: false,
    sel: null, // the line being edited (its handles show)
    paused: false, // Run it was paused: the next Run it picks up from here instead of step 1
    defense: null, // "lock-left": our X's guard the offense on every step
    hl: null, // the defensive job lit up ("gap", "deny"...)
    selX: null, // the defender picked to turn (his rotate dot shows)
    switching: null, // a defender's number waiting for the X he switches with
    stance: {}, // stances turned on this device, not saved for everyone yet: { ball: 40, ... }
    editing: null, // a coach editing an item's diagram: its id (the call bar becomes Save / Done)
    editOrig: null, // the diagram as it was when editing started (to know if it changed)
    pendingEdit: null,
  };
  let root = null;
  let svg = null;
  let playToken = { cancelled: true };

  /* ---------- the board ---------- */
  function scratchBoard() {
    // A friendly start: our five on the floor with the ball at the top.
    const sp = BH.court.SPOTS;
    return {
      court: "half",
      frames: [{ tokens: ["o1", "o2", "o3", "o4", "o5"].map((id) => ({ id, t: "o", n: id.slice(1), x: sp[id][0], y: sp[id][1] })).concat([{ id: "ball", t: "ball", n: "", x: sp.ball[0], y: sp.ball[1] }]), strokes: [] }],
    };
  }
  const okBoard = (b) => b && Array.isArray(b.frames) && b.frames.length;
  function load() {
    const saved = BH.local.get(SAVE_KEY, null);
    if (saved && okBoard(saved.board)) {
      S.board = saved.board;
      S.segs = Array.isArray(saved.segs) ? saved.segs : [];
      S.step = Math.min(saved.step || 0, S.board.frames.length - 1);
      S.tool = saved.tool || "move";
      S.defense = saved.defense === "lock-left" ? "lock-left" : null;
      S.stance = saved.stance && typeof saved.stance === "object" ? saved.stance : {};
      return;
    }
    // Earlier versions kept a board per tab: carry over the one that was open.
    const old = BH.local.get(OLD_KEY, null);
    const t = old && Array.isArray(old.tabs) && (old.tabs.find((x) => x.key === old.active) || old.tabs[0]);
    if (t && okBoard(t.board)) {
      S.board = t.board;
      S.step = Math.min(t.step || 0, t.board.frames.length - 1);
      S.segs = t.itemId ? [{ id: BH.uid("g"), itemId: t.itemId, start: 0, base: true }] : [];
      S.tool = old.tool || "move";
    } else {
      S.board = scratchBoard();
      S.segs = [];
      S.step = 0;
    }
  }
  let saveTimer;
  function persist() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => BH.local.set(SAVE_KEY, { board: S.board, step: S.step, segs: S.segs, tool: S.tool, defense: S.defense, stance: S.stance }), 300);
  }
  const frame = () => S.board.frames[S.step];
  /* What's drawn: the board as is, or with Lock Left on the offense for the whole
     possession (X's move with the ball and rotate on drives). */
  const viewBoard = (b) => (S.defense && BH.defense ? { ...b, frames: BH.defense.defendFrames(b.frames) } : b);
  const shownFrame = () => (S.defense && BH.defense ? viewBoard(S.board).frames[S.step] : frame());
  function snapshot() {
    S.paused = false; // the board changed, so Run it starts over
    S.history.push(JSON.stringify({ board: S.board, step: S.step, segs: S.segs, defense: S.defense, stance: S.stance }));
    if (S.history.length > 60) S.history.shift();
  }
  function undo() {
    const last = S.history.pop();
    if (!last) return BH.toast("Nothing to undo.");
    const v = JSON.parse(last);
    S.board = v.board;
    S.step = v.step;
    S.segs = v.segs;
    S.defense = v.defense || null;
    S.stance = v.stance || {};
    if (!S.defense) S.hl = null;
    S.paused = false;
    changedAll();
  }
  function changed() {
    persist();
    drawBoard();
    renderSteps();
    renderInfo();
    renderCallBar();
  }
  function changedAll() {
    persist();
    drawBoard();
    renderToolbar();
    renderSteps();
    renderInfo();
    renderCallBar();
  }

  /* ---------- the call ---------- */
  const segItem = (seg) => (seg ? BH.store.get(seg.itemId) : null);
  function segAt(step) {
    let cur = null;
    S.segs.forEach((g) => {
      if (g.start <= step) cur = g;
    });
    return cur;
  }
  /* The item whose notes go with a step (inside Continuity, the action it's replaying). */
  function itemAt(step) {
    const g = segAt(step);
    if (!g) return null;
    if (g.parts) {
      let p = g.parts[0];
      g.parts.forEach((x) => {
        if (x.start <= step) p = x;
      });
      return BH.store.get(p.itemId);
    }
    return segItem(g);
  }
  function isModified() {
    const g = S.segs.length === 1 && S.segs[0].base ? S.segs[0] : null;
    const it = segItem(g);
    return !!(it && BH.hasDiagram(it) && JSON.stringify(it.diagram) !== JSON.stringify(S.board));
  }

  /* Add an item to the end of the call. Returns true if it went on the court. */
  function addToCall(itemId, opts = {}) {
    const it = BH.store.get(itemId);
    if (!it) return false;
    if (it.rule === "lock-left") return defenseOn(opts);
    const rule = BH.isAuto(it) ? it.rule : null;
    if (!opts.silent) {
      stopPlay();
      snapshot();
    }
    if (rule && rule !== "continuity" && !S.segs.length && JSON.stringify(S.board) === JSON.stringify(scratchBoard()) && BH.store.get("4-out")) appendDrawn(BH.store.get("4-out"));
    let ok;
    if (rule === "continuity") ok = runContinuity(it, opts);
    else if (rule) ok = appendRule(it, opts);
    else if (BH.hasDiagram(it)) ok = appendDrawn(it);
    else {
      if (!opts.silent) {
        S.history.pop();
        S.note = it.id;
        renderInfo();
        BH.toast(`${it.name} doesn't have a diagram yet. Its notes are on the right.`);
      }
      return false;
    }
    if (!opts.silent) {
      if (!ok) S.history.pop();
      S.note = null;
      changedAll();
    }
    return ok;
  }
  /* Put Lock Left on the offense (every step, moving with the ball). */
  function defenseOn(opts = {}) {
    if (!opts.silent) {
      stopPlay();
      snapshot();
    }
    // Nothing to guard on an empty board: start from 4-Out.
    if (!S.segs.length && JSON.stringify(S.board) === JSON.stringify(scratchBoard()) && BH.store.get("4-out")) appendDrawn(BH.store.get("4-out"));
    S.defense = "lock-left";
    S.note = null;
    if (!opts.silent) {
      rebuildForDefense();
      changedAll();
      BH.toast("Lock Left is on. Tap a job (Gap, Deny...) to light up who's doing it.");
    }
    return true;
  }
  function defenseOff() {
    stopPlay();
    snapshot();
    S.defense = null;
    S.hl = null;
    rebuildForDefense();
    changedAll();
  }
  /* Twirl plays out differently against Lock Left (Hedge, Drop), so rebuild a call that has one. */
  function rebuildForDefense() {
    const segs = S.segs.map((g) => ({ id: g.itemId, to: g.to, read: g.read }));
    if (!segs.some((g) => (BH.store.get(g.id) || {}).rule === "twirl")) return;
    S.board = scratchBoard();
    S.segs = [];
    segs.forEach((g) => addToCall(g.id, { silent: true, to: g.to, read: g.read }));
    S.step = Math.min(S.step, S.board.frames.length - 1);
  }
  /* Who the Rabbit is for the next action. It starts as the 4 (and the 5 is the Dragon).
     The two switch jobs when the Rabbit is the one who runs a Rub, Twist or Pitch (passes,
     hands off or catches in it): he's now the Dragon, and the other one is the Rabbit for
     Gets, Twirls and post ups. A drawn play can also hand off the job: the big who set its
     last screen is the Rabbit (in Power Chin Swing the passer, 5, sets the Chin screens; in Power Chin Keep the popper, 4, set the last one); with no
     such screen, if it ends with the Rabbit out on the perimeter and the Dragon inside, they switch. */
  const ENGAGE = ["rub", "twist", "pitch"];
  /* The big (one of `bigs`) who set the last screen in frames a..b-1, or null (no screen, a
     guard set it, or both bigs screened together, like Power Double). */
  function lastScreener(fr, a, b, bigs) {
    for (let i = Math.min(b, fr.length) - 1; i >= a; i--) {
      const f = fr[i];
      const screens = (f.strokes || []).filter((z) => z.t === "screen" && z.pts && z.pts.length > 1).sort((x, y) => D().seqOf(x) - D().seqOf(y));
      if (!screens.length) continue;
      const paths = D().assignPaths(f);
      const owners = screens.map((z) => Object.keys(paths).find((id) => (paths[id].parts || []).some((x) => x.sid === z.id))).filter(Boolean);
      const last = owners[owners.length - 1];
      const bigsIn = new Set(owners.filter((id) => bigs.includes(id)));
      return last && bigs.includes(last) && bigsIn.size === 1 ? last : null;
    }
    return null;
  }
  function rabbitInCall() {
    const fr = S.board.frames;
    const os = ((fr[0] && fr[0].tokens) || []).filter((t) => t.t === "o");
    let rab = (os.find((t) => t.n === "4") || {}).id || null;
    let drag = (os.find((t) => t.n === "5") || {}).id || null;
    const flat = [];
    S.segs.forEach((g) => (g.parts ? g.parts.forEach((x) => flat.push(x)) : flat.push(g)));
    const holderAt = (i) => {
      const b = fr[i] && (fr[i].tokens || []).find((t) => t.t === "ball");
      return b && b.h ? b.h : null;
    };
    flat.forEach((g, k) => {
      const it = segItem(g);
      if (!it) return;
      const end = k + 1 < flat.length ? flat[k + 1].start : fr.length - 1;
      if (!BH.isAuto(it)) {
        // The Rabbit sets our screens (the chin screens in Chin): if one of the bigs set the
        // play's last screen on his own, he's the Rabbit when it ends.
        const setter = lastScreener(fr, g.start, end, [rab, drag]);
        if (setter) {
          if (setter === drag) [rab, drag] = [drag, rab];
          return;
        }
        // Otherwise by where everyone stands when the play ends (the next action's lines start from there).
        let f = fr[end];
        if (k + 1 === flat.length && f && f.strokes && f.strokes.length) f = D().advanceFrame(f);
        const r = E().rabbitAfter(f, rab);
        if (r && r !== rab) [rab, drag] = r === drag ? [drag, rab] : [r, rab];
        return;
      }
      if (!ENGAGE.includes(it.rule)) return;
      const h0 = holderAt(g.start);
      let rec = null;
      for (let i = g.start + 1; i <= end && !rec; i++) if (holderAt(i) && holderAt(i) !== h0) rec = holderAt(i);
      const engaged = [h0, rec].filter(Boolean);
      if (rab && drag && engaged.includes(rab) && !engaged.includes(drag)) [rab, drag] = [drag, rab];
    });
    return { rabbit: rab, dragon: drag };
  }
  function appendRule(it, opts) {
    // Straight out of a trigger, the trigger's down screen is the backside action.
    const prev = segItem(S.segs[S.segs.length - 1]);
    const res = E().extend(S.board.frames, it.rule, { noBackside: !!(prev && prev.kind === "trigger"), defense: S.defense, to: opts.to, read: opts.read, ...rabbitInCall() });
    if (res.error) {
      if (!opts.silent) BH.toast(`Couldn't run ${it.name}: ${res.error}`);
      return false;
    }
    S.board.frames = res.frames;
    S.segs.push({ id: BH.uid("g"), itemId: it.id, start: res.start, ...(opts.to ? { to: opts.to } : {}), ...(opts.read ? { read: opts.read } : {}) });
    S.step = res.start;
    return true;
  }
  function appendDrawn(it) {
    const dg = BH.clone(it.diagram);
    if (!S.segs.length) {
      S.board = dg;
      S.segs = [{ id: BH.uid("g"), itemId: it.id, start: 0, base: true }];
      S.step = 0;
      return true;
    }
    // Players walk from where they are into the play's first spots, then run it.
    const fr = S.board.frames;
    const last = fr[fr.length - 1];
    if (last.strokes && last.strokes.length) fr.push(D().advanceFrame(last));
    const start = fr.length - 1;
    fr.push(...dg.frames);
    if (dg.court === "full") S.board.court = "full";
    S.segs.push({ id: BH.uid("g"), itemId: it.id, start });
    S.step = start;
    return true;
  }
  /* The Auto actions in the call since the last drawn play (what Continuity repeats). */
  function baseActions(upto) {
    let from = 0;
    S.segs.slice(0, upto).forEach((g, i) => {
      const x = segItem(g);
      if (!BH.isAuto(x) || x.kind === "trigger") from = i + 1;
    });
    return S.segs
      .slice(from, upto)
      .map(segItem)
      .filter((x) => x && BH.isAuto(x) && x.rule !== "continuity" && x.kind !== "trigger")
      .map((x) => x.id);
  }
  /* Run the actions once more inside a Continuity piece. Returns how many ran. */
  function runCycle(cont, actions) {
    const before = S.segs.length;
    actions.forEach((id) => appendRule(BH.store.get(id), { silent: true }));
    const parts = S.segs.splice(before);
    cont.parts.push(...parts.map((p) => ({ itemId: p.itemId, start: p.start })));
    if (parts.length) cont.cycles = (cont.cycles || 0) + 1;
    return parts.length;
  }
  /* Continuity right after a drawn play (Chin, Thumb Down Chin...): run the play again from
     where everyone ended. It restarts at the step that keeps the play's main action (its
     screens, handoffs, Twist...) with the shortest walk to the spots, flipped to the other
     side when that fits better. */
  function lastDrawnPlay() {
    const g = S.segs[S.segs.length - 1];
    const it = segItem(g);
    return it && !BH.isAuto(it) && BH.hasDiagram(it) && it.diagram.frames.length > 1 && it.kind !== "formation" ? it : null;
  }
  function runDrawnCycle(cont) {
    const play = BH.store.get(cont.drawn);
    if (!play || !BH.hasDiagram(play)) return 0;
    const pfs = play.diagram.frames;
    const res = E().repeatDrawn(S.board.frames, pfs, { flip: "auto", cover: BH.reader ? BH.reader.cover(play.diagram) : null });
    if (res.error) return 0;
    S.board.frames = res.frames;
    cont.parts.push({ itemId: play.id, start: res.start });
    cont.cycles = (cont.cycles || 0) + 1;
    return 1;
  }
  const START_CYCLES = 4;
  const MAX_CYCLES = 12;
  function runContinuity(it, opts) {
    const actions = baseActions(S.segs.length);
    const play = actions.length ? null : lastDrawnPlay();
    if (!actions.length && !play) {
      if (!opts.silent) BH.toast("Add a play or some actions first. Continuity keeps running them side to side.");
      return false;
    }
    const cont = { id: BH.uid("g"), itemId: it.id, start: 0, parts: [], cycles: 0, ...(play ? { drawn: play.id } : {}) };
    // Side to side twice (four trips); Run it keeps going from there.
    for (let c = 0; c < START_CYCLES; c++) if (!(play ? runDrawnCycle(cont) : runCycle(cont, actions))) break;
    if (!cont.parts.length) {
      if (!opts.silent) BH.toast("Continuity can't run from here.");
      return false;
    }
    cont.start = cont.parts[0].start;
    S.segs.push(cont);
    S.step = cont.start;
    return true;
  }
  /* While Run it plays a call that ends in Continuity, keep adding trips side to side. */
  function keepGoing() {
    const cont = S.segs[S.segs.length - 1];
    const it = segItem(cont);
    if (!cont || !it || it.rule !== "continuity" || !cont.parts || (cont.cycles || 0) >= MAX_CYCLES) return false;
    const ran = cont.drawn ? runDrawnCycle(cont) : runCycle(cont, baseActions(S.segs.length - 1));
    if (ran) renderCallBar();
    return ran > 0;
  }
  /* Take one item out of the call; everything after it is rebuilt. */
  function removeSeg(i) {
    stopPlay();
    snapshot();
    const g = S.segs[i];
    const rest = S.segs.slice(i + 1).map((x) => ({ id: x.itemId, to: x.to, read: x.read }));
    if (g.base) {
      S.board = scratchBoard();
      S.segs = [];
    } else {
      S.board.frames.length = g.start + 1;
      S.board.frames[g.start].strokes = [];
      S.segs = S.segs.slice(0, i);
    }
    const skipped = rest.filter((g) => !addToCall(g.id, { silent: true, to: g.to, read: g.read })).map((g) => g.id);
    S.step = Math.min(S.step, S.board.frames.length - 1);
    if (skipped.length) BH.toast(`Couldn't run ${skipped.map((id) => (BH.store.get(id) || {}).name).join(", ")} from here, so it came off the call.`);
    changedAll();
  }
  function newCall() {
    endEdit();
    stopPlay();
    snapshot();
    S.board = scratchBoard();
    S.segs = [];
    S.step = 0;
    S.note = null;
    changedAll();
  }
  /* Start a fresh call with one item. Actions start from 4-Out so there's a possession to run. */
  /* A coach edits an item's diagram: its drawing on the court (a drawn play), the example
     the playbook shows (an auto action), or a fresh start from 4-Out. Lock Left comes off,
     so only the offense is saved. */
  function beginEdit(id) {
    const it = BH.store.get(id);
    if (!it) return;
    stopPlay();
    snapshot();
    S.defense = null;
    S.hl = null;
    S.note = null;
    S.sel = null;
    S.selX = null;
    let dg = BH.hasDiagram(it) ? it.diagram : BH.isAuto(it) ? BH.viewDiagram(it) : null;
    if (!dg && BH.store.get("4-out") && BH.hasDiagram(BH.store.get("4-out"))) dg = BH.store.get("4-out").diagram;
    S.board = dg ? BH.clone({ court: dg.court || "half", frames: dg.frames }) : scratchBoard();
    S.segs = [{ id: BH.uid("g"), itemId: id, start: 0, base: true }];
    S.step = 0;
    S.editing = id;
    S.editOrig = JSON.stringify(S.board.frames);
  }
  const editChanged = () => !!S.editing && JSON.stringify(S.board.frames) !== S.editOrig;
  function endEdit() {
    S.editing = null;
    S.editOrig = null;
  }

  function startCall(id) {
    endEdit();
    const it = BH.store.get(id);
    if (!it) return;
    S.board = scratchBoard();
    S.segs = [];
    S.step = 0;
    S.note = null;
    S.hl = null;
    const job = BH.defense && BH.defense.termRole(it);
    if (job) {
      // A defensive job (Gap, Deny...): Lock Left on 4-Out with that X lit up.
      defenseOn({ silent: true });
      S.hl = job;
      S.note = id;
      S.step = 0;
      return;
    }
    if (BH.isAuto(it) && BH.store.get("4-out")) addToCall("4-out", { silent: true });
    if (!addToCall(id, { silent: true }) && !BH.hasDiagram(it)) S.note = id;
    S.step = 0;
  }

  /* ---------- court drawing ---------- */
  function drawBoard() {
    if (!svg) return;
    const mode = S.board.court || "half";
    svg.setAttribute("viewBox", BH.court.viewBox(mode));
    svg.setAttribute("class", `court board-svg ${S.style} tool-${S.tool}`);
    const courtG = svg.querySelector(".court-host");
    if (courtG.dataset.mode !== mode) {
      courtG.innerHTML = BH.court.markup(mode);
      courtG.dataset.mode = mode;
    }
    svg.querySelector(".diagram-layer").innerHTML = D().frameMarkup(shownFrame(), { interactive: true, hl: S.hl, stance: S.stance, selX: S.selX, order: true });
    svg.querySelector(".handle-layer").innerHTML = handlesMarkup();
    if (S.sel) {
      const el = svg.querySelector(`.diagram-layer [data-stroke="${CSS.escape(S.sel)}"]`);
      if (el) el.classList.add("sel");
    }
    const stage = BH.$(".board-stage", root);
    if (stage) stage.dataset.mode = mode;
  }

  function svgPoint(evt) {
    const pt = svg.createSVGPoint();
    pt.x = evt.clientX;
    pt.y = evt.clientY;
    const m = svg.getScreenCTM();
    if (!m) return [0, 0];
    const p = pt.matrixTransform(m.inverse());
    const h = BH.court.height(S.board.court);
    // Anywhere on the floor, or out of bounds (an inbounder), up to the edge of the apron.
    const e = BH.court.PAD - 8;
    return [Math.max(-e, Math.min(BH.court.W + e, p.x)), Math.max(-e, Math.min(h + e, p.y))];
  }

  /* Snap a point to a player, or to the end of a line already drawn this step,
     so a pass can start where a dribble ends and finish where a cut ends. */
  function snapPoint(p, exceptTok) {
    const f = frame();
    let best = null,
      bd = 24;
    (f.tokens || []).forEach((t) => {
      if (t.id === exceptTok || t.t === "cone") return;
      const dd = D().dist(p, [t.x, t.y]);
      if (dd < bd) (bd = dd), (best = { pt: [t.x, t.y], tok: t.id });
    });
    (f.strokes || []).forEach((st) => {
      if (st.t === "pen" || st.t === "shot" || !st.pts || st.pts.length < 2) return;
      const e = st.pts[st.pts.length - 1];
      const dd = D().dist(p, e);
      if (dd < bd) (bd = dd), (best = { pt: e.slice(), tok: null });
    });
    return best;
  }
  const STRAIGHT = ["pass", "handoff"]; // these stay straight; the other lines can be bent

  /* Handles on the selected line: drag an end to move it, drag the middle dot to bend it. */
  /* The dot that turns a picked defender: out in front of him, the way he faces. */
  function rotateMarkup() {
    const f = shownFrame();
    const x = S.selX && (f.tokens || []).find((t) => t.id === S.selX && t.t === "x");
    if (!x || !BH.defense) return "";
    const a = ((BH.defense.facing(f, S.stance)[x.id] || 0) * Math.PI) / 180;
    const k = [x.x + Math.cos(a) * 30, x.y + Math.sin(a) * 30];
    return `<g class="handles"><line class="rot-arm" x1="${x.x}" y1="${x.y}" x2="${k[0].toFixed(1)}" y2="${k[1].toFixed(1)}" /><circle class="hd hd-rot" data-h="rot" cx="${k[0].toFixed(1)}" cy="${k[1].toFixed(1)}" r="8"><title>Drag to turn him</title></circle></g>`;
  }
  function handlesMarkup() {
    if (S.selX) return rotateMarkup();
    const st = S.sel && (frame().strokes || []).find((x) => x.id === S.sel);
    if (!st || st.t === "pen" || st.t === "shot" || !st.pts || st.pts.length < 2) return "";
    const a = st.pts[0],
      b = st.pts[st.pts.length - 1];
    let m = null;
    if (!STRAIGHT.includes(st.t)) {
      if (st.pts.length === 2) m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      else if (st.pts.length === 3) m = st.pts[1];
      else {
        const poly = D().sampleSmooth(st.pts);
        m = poly[Math.floor(poly.length / 2)];
      }
    }
    const c = (q, h, cls, title) => `<circle class="hd ${cls}" data-h="${h}" cx="${q[0].toFixed(1)}" cy="${q[1].toFixed(1)}" r="8"><title>${title}</title></circle>`;
    return `<g class="handles">${c(a, "start", "hd-end", "Drag to move the start")}${c(b, "end", "hd-end", "Drag to move the end")}${m ? c(m, "mid", "hd-mid", "Drag to bend the line") : ""}</g>`;
  }
  const pathD = (pts) => pts.map((q, i) => (i ? "L" : "M") + q[0].toFixed(1) + "," + q[1].toFixed(1)).join(" ");

  /* The ball this player has in his hand, if any. */
  function heldBall(tk) {
    const ball = frame().tokens.find((x) => x.t === "ball");
    if (!ball) return null;
    if (ball.h) return ball.h === tk.id ? ball : null;
    const d = D().dist([ball.x, ball.y], [tk.x, tk.y]);
    const closest = frame()
      .tokens.filter((o) => o.t === "o" || o.t === "x")
      .every((o) => o.id === tk.id || D().dist([ball.x, ball.y], [o.x, o.y]) >= d);
    return d < 30 && closest ? ball : null;
  }

  /* ---------- pointer handling on the court ---------- */
  let gesture = null;
  function onDown(evt) {
    if (evt.button && evt.button !== 0) return;
    stopPlay();
    const p = svgPoint(evt);
    const tokEl = evt.target.closest && evt.target.closest(".tok");
    const hd = evt.target.closest && evt.target.closest(".hd");
    if (hd && hd.dataset.h === "rot" && S.selX) {
      snapshot();
      gesture = { type: "rot", id: S.selX, moved: false };
    } else if (hd && S.sel) {
      snapshot();
      gesture = { type: "handle", which: hd.dataset.h, sid: S.sel, moved: false };
    } else if (S.tool === "move") {
      if (!tokEl) {
        const stEl = evt.target.closest && evt.target.closest("[data-stroke]");
        S.sel = stEl ? stEl.dataset.stroke : null;
        S.selX = null;
        drawBoard();
        renderInfo();
        return;
      }
      const id = tokEl.dataset.tok;
      const shown = (shownFrame().tokens || []).find((x) => x.id === id);
      // Waiting to switch: this X is the one he switches with.
      if (S.switching && shown && shown.t === "x" && shown.n && shown.n !== S.switching) {
        doSwitch(S.switching, shown.n);
        S.selX = id;
        return;
      }
      S.switching = null;
      // Tapping a defender picks him: drag the dot that shows to turn him.
      S.selX = shown && shown.t === "x" ? id : null;
      if (S.selX) S.sel = null;
      const tk = frame().tokens.find((x) => x.id === id);
      if (!tk) {
        // One of Lock Left's X's: turn him or switch him; he goes where the defense puts him.
        drawBoard();
        renderInfo();
        return;
      }
      snapshot();
      gesture = { type: "drag", id, el: tokEl, dx: tk.x - p[0], dy: tk.y - p[1], moved: false };
      // The ball goes where the player who has it goes.
      const ball = tk.t !== "ball" && heldBall(tk);
      if (ball) {
        gesture.ball = { id: ball.id, ox: ball.x - tk.x, oy: ball.y - tk.y, el: svg.querySelector(`.diagram-layer [data-tok="${CSS.escape(ball.id)}"]`) };
      }
      tokEl.classList.add("dragging");
    } else if (S.tool === "erase") {
      snapshot();
      gesture = { type: "erase", any: false };
      eraseAt(evt);
    } else {
      let start = p;
      let fromTok = null;
      const tk = tokEl && frame().tokens.find((x) => x.id === tokEl.dataset.tok);
      if (tk) {
        start = [tk.x, tk.y];
        fromTok = tk.id;
      } else if (S.tool !== "pen") {
        const snap = snapPoint(p);
        if (snap) {
          start = snap.pt;
          fromTok = snap.tok;
        }
      }
      gesture = { type: "draw", pts: [start], fromTok, snapped: start !== p };
      const draft = svg.querySelector(".draft-layer");
      const cls = S.tool === "pass" ? " dashed" : S.tool === "shot" ? " dotted" : "";
      draft.innerHTML = `<path class="draft-line${cls}" d="" style="${S.color ? "--ink:" + S.color : ""}" />`;
      if (S.tool === "shot") svg.querySelector(".draft-line").setAttribute("d", pathD(D().shotCurve(start, D().nearestRim(start, S.board.court))));
    }
    try {
      svg.setPointerCapture(evt.pointerId);
    } catch (e) {}
    evt.preventDefault();
  }
  function onMove(evt) {
    if (!gesture) return;
    const p = svgPoint(evt);
    if (gesture.type === "drag") {
      const x = p[0] + gesture.dx,
        y = p[1] + gesture.dy;
      gesture.el.setAttribute("transform", `translate(${x.toFixed(1)},${y.toFixed(1)})`);
      const gb = gesture.ball;
      if (gb && gb.el) gb.el.setAttribute("transform", `translate(${(x + gb.ox).toFixed(1)},${(y + gb.oy).toFixed(1)})`);
      gesture.x = x;
      gesture.y = y;
      gesture.moved = true;
    } else if (gesture.type === "draw") {
      const last = gesture.pts[gesture.pts.length - 1];
      if (D().dist(last, p) < 3) return;
      gesture.pts.push(p);
      let pts = gesture.pts;
      if (S.tool !== "pen") pts = [gesture.pts[0], p];
      if (S.tool === "shot") pts = D().shotCurve(gesture.pts[0], D().nearestRim(p, S.board.court));
      svg.querySelector(".draft-line").setAttribute("d", pathD(pts));
    } else if (gesture.type === "erase") {
      eraseAt(evt);
    } else if (gesture.type === "rot") {
      const f = shownFrame();
      const x = (f.tokens || []).find((t) => t.id === gesture.id);
      if (!x) return;
      const deg = (Math.atan2(p[1] - x.y, p[0] - x.x) * 180) / Math.PI;
      gesture.moved = true;
      const tk = frame().tokens.find((t) => t.id === gesture.id);
      if (tk) tk.f = Math.round(deg);
      else {
        // One of Lock Left's X's: this sets the stance for his job, on every step.
        const r = BH.defense.stanceFor(f, gesture.id, deg);
        if (!r) return;
        S.stance = { ...S.stance, [r.job]: r.deg };
      }
      drawBoard();
    } else if (gesture.type === "handle") {
      const st = frame().strokes.find((x) => x.id === gesture.sid);
      if (!st) return;
      gesture.moved = true;
      const last = st.pts.length - 1;
      if (gesture.which === "start") st.pts[0] = p;
      else if (gesture.which === "end") st.pts[last] = p;
      else st.pts = [st.pts[0], p, st.pts[last]];
      drawBoard();
    }
  }
  function onUp() {
    if (!gesture) return;
    const g = gesture;
    gesture = null;
    if (g.type === "drag") {
      g.el.classList.remove("dragging");
      if (g.moved) {
        const tk = frame().tokens.find((x) => x.id === g.id);
        const from = tk ? [tk.x, tk.y] : null;
        if (tk) {
          if (tk.t === "o" || tk.t === "x") {
            // Where he ended up last step moves too, and the steps after follow him.
            const prev = S.board.frames[S.step - 1];
            if (prev)
              (prev.strokes || []).forEach((st) => {
                if (["cut", "dribble", "screen"].includes(st.t) && st.pts && st.pts.length > 1 && D().dist(st.pts[st.pts.length - 1], from) < 20) st.pts[st.pts.length - 1] = [Math.round(g.x), Math.round(g.y)];
              });
            ripple(S.step, tk.id, [g.x, g.y]);
          }
          tk.x = Math.round(g.x);
          tk.y = Math.round(g.y);
          if (tk.t === "ball") {
            // Dropped on a player: it's in his hand.
            const near = frame()
              .tokens.filter((o) => o.t === "o" || o.t === "x")
              .reduce((b, o) => {
                const d = D().dist([o.x, o.y], [tk.x, tk.y]);
                return d < 30 && (!b || d < b.d) ? { o, d } : b;
              }, null);
            if (near) {
              tk.x = near.o.x + 13;
              tk.y = near.o.y - 12;
              tk.h = near.o.id;
            } else delete tk.h;
          } else if (g.ball) {
            const b = frame().tokens.find((x) => x.id === g.ball.id);
            if (b) {
              b.x = tk.x + g.ball.ox;
              b.y = tk.y + g.ball.oy;
              b.h = tk.id;
            }
          }
        }
        changed();
      } else {
        S.history.pop();
        drawBoard();
        renderInfo();
      }
    } else if (g.type === "draw") {
      svg.querySelector(".draft-layer").innerHTML = "";
      const pts = D().simplify(g.pts, S.tool === "pen" ? 1.2 : 2.5);
      const len = g.pts.reduce((a, q, i) => (i ? a + D().dist(g.pts[i - 1], q) : 0), 0);
      const last = g.pts[g.pts.length - 1];
      let stroke;
      if (S.tool === "shot") {
        // A tap on the shooter is enough: the shot always goes to the nearest rim.
        if (len < 14 && !g.snapped) return;
        stroke = { id: BH.uid("s"), t: "shot", pts: [g.pts[0], D().nearestRim(len < 14 ? g.pts[0] : last, S.board.court)] };
      } else {
        if (S.tool === "pen") {
          if (len < 14) return;
          stroke = { id: BH.uid("s"), t: "pen", pts };
        } else {
          // Every other line is drawn straight; bend it afterwards with the middle dot.
          if (D().dist(g.pts[0], last) < 14) return;
          let end = [Math.round(last[0] * 10) / 10, Math.round(last[1] * 10) / 10];
          if (STRAIGHT.includes(S.tool)) {
            const snap = snapPoint(last, g.fromTok);
            if (snap && D().dist(snap.pt, g.pts[0]) > 10) end = snap.pt;
          }
          stroke = { id: BH.uid("s"), t: S.tool, pts: [g.pts[0], end] };
        }
      }
      snapshot();
      if (S.color) stroke.c = S.color;
      // Lines play in the order they're drawn: a new one goes after the rest of this step.
      const moves = (frame().strokes || []).filter(D().isMove);
      if (D().isMove(stroke) && moves.length) stroke.seq = Math.max(...moves.map(D().seqOf)) + 1;
      frame().strokes.push(stroke);
      S.sel = stroke.t === "pen" || stroke.t === "shot" ? null : stroke.id;
      changed();
    } else if (g.type === "erase") {
      if (!g.any) S.history.pop();
      else changed();
    } else if (g.type === "rot") {
      if (!g.moved) return void S.history.pop();
      changed();
    } else if (g.type === "handle") {
      const st = frame().strokes.find((x) => x.id === g.sid);
      if (!g.moved || !st) return void S.history.pop();
      if (g.which !== "mid") {
        // Ends snap to a player or a line end, like when drawing.
        const i = g.which === "start" ? 0 : st.pts.length - 1;
        const snap = snapPoint(st.pts[i], null);
        if (snap && (g.which === "start" || STRAIGHT.includes(st.t))) st.pts[i] = snap.pt;
      }
      st.pts = st.pts.map((q) => [Math.round(q[0] * 10) / 10, Math.round(q[1] * 10) / 10]);
      // He ends up somewhere else: the steps after start him there.
      if (g.which === "end" && ["cut", "dribble", "screen"].includes(st.t)) {
        const owner = (frame().tokens || []).find((t) => (t.t === "o" || t.t === "x") && D().dist([t.x, t.y], st.pts[0]) < 20);
        if (owner) ripple(S.step + 1, owner.id, st.pts[st.pts.length - 1]);
      }
      changed();
    }
  }
  function eraseAt(evt) {
    const el = document.elementFromPoint(evt.clientX, evt.clientY);
    if (!el || !svg.contains(el)) return;
    const s = el.closest("[data-stroke]");
    const tk = el.closest(".tok");
    const f = frame();
    if (s) {
      if (S.sel === s.dataset.stroke) S.sel = null;
      f.strokes = f.strokes.filter((x) => x.id !== s.dataset.stroke);
      s.remove();
      gesture.any = true;
    } else if (tk) {
      f.tokens = f.tokens.filter((x) => x.id !== tk.dataset.tok);
      tk.remove();
      gesture.any = true;
    }
  }

  /* ---------- floating drag (tray players, library items) ---------- */
  function startFloatDrag(evt, kind, payload, ghostHtml) {
    const startX = evt.clientX,
      startY = evt.clientY;
    const src = evt.currentTarget;
    let ghost = null;
    try {
      src.setPointerCapture(evt.pointerId);
    } catch (e) {}
    const move = (e) => {
      if (!ghost && Math.hypot(e.clientX - startX, e.clientY - startY) > 6) {
        ghost = BH.h(`<div class="drag-ghost">${ghostHtml}</div>`);
        document.body.appendChild(ghost);
        document.body.classList.add("is-dragging");
      }
      if (ghost) {
        ghost.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
        const over = document.elementFromPoint(e.clientX, e.clientY);
        BH.$$(".drop-hot").forEach((x) => x.classList.remove("drop-hot"));
        const zone = over && (over.closest("#call-bar") || over.closest(".board-stage"));
        if (zone) zone.classList.add("drop-hot");
      }
    };
    const up = (e) => {
      src.removeEventListener("pointermove", move);
      src.removeEventListener("pointerup", up);
      src.removeEventListener("pointercancel", up);
      BH.$$(".drop-hot").forEach((x) => x.classList.remove("drop-hot"));
      document.body.classList.remove("is-dragging");
      if (!ghost) {
        if (e.type === "pointerup") onFloatClick(kind, payload);
        return;
      }
      ghost.remove();
      if (e.type !== "pointerup") return;
      const over = document.elementFromPoint(e.clientX, e.clientY);
      if (!over) return;
      if (kind === "tray" && over.closest("#board-svg")) placeToken(payload, svgPoint(e));
      if (kind === "item") {
        if (over.closest("#call-bar") || over.closest(".board-stage")) addToCall(payload);
      }
    };
    src.addEventListener("pointermove", move);
    src.addEventListener("pointerup", up);
    src.addEventListener("pointercancel", up);
  }
  function onFloatClick(kind, payload) {
    if (kind === "tray") {
      const spot = BH.court.SPOTS[payload.t === "cone" ? "cone" : payload.id] || [250, 300];
      placeToken(payload, spot, true);
    } else if (kind === "item") {
      addToCall(payload);
      if (S.sheetOpen) toggleSheet(false);
    }
  }
  function placeToken(def, p, fromClick) {
    stopPlay();
    const f = frame();
    snapshot();
    if (def.t === "cone") {
      f.tokens.push({ id: BH.uid("cone"), t: "cone", n: "", x: Math.round(p[0]), y: Math.round(p[1]) });
    } else {
      const ex = f.tokens.find((x) => x.id === def.id);
      if (ex) {
        if (fromClick) {
          S.history.pop();
          BH.toast(`${def.label} is already on the court. Drag it to move it.`);
          return;
        }
        ex.x = Math.round(p[0]);
        ex.y = Math.round(p[1]);
      } else f.tokens.push({ id: def.id, t: def.t, n: def.n, x: Math.round(p[0]), y: Math.round(p[1]) });
    }
    changed();
  }

  /* ---------- steps + playback ---------- */
  function addStep() {
    stopPlay();
    snapshot();
    const next = D().advanceFrame(frame());
    S.board.frames.splice(S.step + 1, 0, next);
    S.step += 1;
    changed();
    BH.toast(`Step ${S.step + 1}: everyone moved to the end of their line. Draw what happens next.`);
  }
  function deleteStep() {
    if (S.board.frames.length < 2) return;
    stopPlay();
    snapshot();
    S.board.frames.splice(S.step, 1);
    S.step = Math.max(0, S.step - 1);
    changed();
  }
  function goStep(i) {
    stopPlay();
    S.sel = null;
    S.switching = null;
    S.step = Math.max(0, Math.min(S.board.frames.length - 1, i));
    changed();
  }
  async function play() {
    const b = S.board;
    if (b.frames.length < 2) return BH.toast("Add a second step to run this.");
    // From the top, unless it was paused: then pick up where it stopped.
    if (!S.paused || S.step >= b.frames.length - 1) S.step = 0;
    S.paused = false;
    drawBoard();
    playToken = { cancelled: false };
    const tok = playToken;
    renderSteps();
    await new Promise((r) => setTimeout(r, 200));
    while (!tok.cancelled && S.board === b && (S.step < b.frames.length - 1 || keepGoing())) {
      // Run it is the whole point, so it always animates (even with the device's "reduce motion" on).
      if (!(await D().animateStep(svg, viewBoard(b), S.step, tok, { hl: S.hl, stance: S.stance }))) break;
      if (tok.cancelled) break;
      S.step += 1;
      drawBoard();
      renderSteps();
      renderInfo();
      renderCallBar();
      await new Promise((r) => setTimeout(r, 600));
    }
    if (tok === playToken) {
      playToken = { cancelled: true };
      renderSteps();
      persist();
    }
  }
  function stopPlay() {
    if (!playToken.cancelled) {
      playToken.cancelled = true;
      drawBoard();
      renderSteps();
    }
  }

  /* ---------- UI pieces ---------- */
  function renderToolbar() {
    const bar = BH.$(".board-toolbar", root);
    if (!bar) return;
    const mode = S.board.court || "half";
    bar.innerHTML = `
      <div class="tool-group" role="radiogroup" aria-label="Drawing tool">
        ${TOOLS.map((t) => `<button class="tool${S.tool === t.id ? " on" : ""}" role="radio" aria-checked="${S.tool === t.id}" data-tool="${t.id}" title="${t.label} (${t.key.toUpperCase()})">${icons[t.icon]}<span>${t.label}</span></button>`).join("")}
      </div>
      <div class="tool-group colors" aria-label="Line color">
        ${COLORS.map((c) => `<button class="swatch${S.color === c.id ? " on" : ""}" data-color="${c.id}" title="${c.label}" aria-label="${c.label} lines" style="--sw:${c.id || "var(--ink-strong)"}"></button>`).join("")}
      </div>
      <div class="tool-group">
        <button class="tool" data-act="undo" title="Undo (Ctrl+Z)">${icons.undo}<span>Undo</span></button>
        <button class="tool" data-act="clear" title="Clear this step">${icons.trash}<span>Clear</span></button>
      </div>
      <div class="tool-group seg" aria-label="Court">
        <button class="${mode === "half" ? "on" : ""}" data-court="half">Half</button>
        <button class="${mode === "full" ? "on" : ""}" data-court="full">Full</button>
      </div>
      <div class="tool-group seg" aria-label="Look">
        <button class="${S.style === "floor" ? "on" : ""}" data-style="floor">Floor</button>
        <button class="${S.style === "board" ? "on" : ""}" data-style="board">Board</button>
      </div>`;
    BH.$$("[data-tool]", bar).forEach((b) => b.addEventListener("click", () => setTool(b.dataset.tool)));
    BH.$$("[data-color]", bar).forEach((b) =>
      b.addEventListener("click", () => {
        S.color = b.dataset.color;
        if (S.tool === "move" || S.tool === "erase") S.tool = "pen";
        renderToolbar();
        drawBoard();
      })
    );
    BH.$('[data-act="undo"]', bar).addEventListener("click", undo);
    const clr = BH.$('[data-act="clear"]', bar);
    clr.addEventListener("click", () => {
      if (clr.dataset.armed) {
        snapshot();
        const f = frame();
        f.strokes = [];
        f.tokens = [];
        changed();
        renderToolbar();
        return;
      }
      clr.dataset.armed = "1";
      clr.querySelector("span").textContent = "Tap again";
      clr.classList.add("armed");
      setTimeout(() => {
        if (!clr.isConnected) return;
        delete clr.dataset.armed;
        clr.querySelector("span").textContent = "Clear";
        clr.classList.remove("armed");
      }, 2500);
    });
    BH.$$("[data-court]", bar).forEach((b) =>
      b.addEventListener("click", () => {
        snapshot();
        S.board.court = b.dataset.court;
        changedAll();
      })
    );
    BH.$$("[data-style]", bar).forEach((b) =>
      b.addEventListener("click", () => {
        S.style = b.dataset.style;
        BH.local.set(STYLE_KEY, S.style);
        renderToolbar();
        drawBoard();
      })
    );
  }
  function setTool(id) {
    S.tool = id;
    persist();
    renderToolbar();
    drawBoard();
  }

  function trayChip(d) {
    const mini = `<svg viewBox="-16 -16 32 32" width="30" height="30" aria-hidden="true">${D().tokenMarkup({ id: d.id, t: d.t, n: d.n, x: 0, y: 0 })}</svg>`;
    return `<button class="tray-chip" data-tray="${d.id}" title="${esc(d.label)}" aria-label="Add ${esc(d.label)}">${mini}</button>`;
  }
  function renderTray() {
    const tray = BH.$(".token-tray", root);
    tray.innerHTML = `<span class="tray-label">Players</span>${TRAY.map(trayChip).join("")}<span class="tray-hint">Tap to add · drag to place</span>`;
    BH.$$("[data-tray]", tray).forEach((b) => {
      const def = TRAY.find((x) => x.id === b.dataset.tray);
      b.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        startFloatDrag(e, "tray", def, b.innerHTML);
      });
      b.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onFloatClick("tray", def);
        }
      });
    });
  }

  function renderSteps() {
    const el = BH.$(".step-bar", root);
    if (!el) return;
    const n = S.board.frames.length;
    const playing = !playToken.cancelled;
    const here = itemAt(S.step);
    el.innerHTML = `
      <div class="steps">
        <button class="btn icon" data-act="prev" aria-label="Previous step" ${S.step === 0 ? "disabled" : ""}>${icons.prev}</button>
        <span class="step-label" aria-live="polite">Step <b>${S.step + 1}</b> of ${n}${here ? ` <em>· ${esc(here.name)}</em>` : ""}</span>
        <button class="btn icon" data-act="next" aria-label="Next step" ${S.step >= n - 1 ? "disabled" : ""}>${icons.next}</button>
      </div>
      <button class="btn play" data-act="play" ${n < 2 ? "disabled" : ""}>${playing ? icons.pause + "<span>Pause</span>" : icons.play + "<span>Run it</span>"}</button>
      <a class="btn live-btn" href="#live" title="Full-screen court for film: drag the offense and Lock Left reacts live">${icons.board}<span>Live</span></a>
      <button class="btn" data-act="add" title="Copy this step, with everyone moved to the end of their line">${icons.plus}<span>Next step</span></button>
      ${n > 1 ? `<button class="btn ghost" data-act="del">${icons.trash}<span>Delete step</span></button>` : ""}`;
    BH.$('[data-act="prev"]', el).addEventListener("click", () => goStep(S.step - 1));
    BH.$('[data-act="next"]', el).addEventListener("click", () => goStep(S.step + 1));
    BH.$('[data-act="play"]', el).addEventListener("click", () => {
      if (playToken.cancelled) return play();
      stopPlay();
      S.paused = true;
    });
    BH.$('[data-act="add"]', el).addEventListener("click", addStep);
    const del = BH.$('[data-act="del"]', el);
    if (del) del.addEventListener("click", deleteStep);
  }

  function renderCallBar() {
    const bar = BH.$("#call-bar", root);
    if (!bar) return;
    if (S.editing) return renderEditBar(bar);
    bar.classList.remove("editing");
    const cur = segAt(S.step);
    bar.innerHTML = `
      <span class="bar-label">The call</span>
      <div class="call-chips">
        ${
          S.segs.length
            ? S.segs
                .map((g, i) => {
                  const it = segItem(g);
                  const name = (it ? it.name : "Removed item") + (g.to === "open" ? " → weak slot/wing" : g.to === "corner" ? " → corner" : "") + (READS[g.read] ? ` · ${READS[g.read]}` : "");
                  return `${i ? '<span class="call-sep" aria-hidden="true">›</span>' : ""}<div class="call-chip${g === cur ? " on" : ""} k-${esc(it ? it.kind : "scratch")}">
                    <button class="chip-main" data-jump="${i}" aria-pressed="${g === cur}" title="Go to ${esc(name)}"><i class="dot"></i>${esc(name)}${g.cycles > 1 ? ` <small>×${g.cycles}</small>` : ""}</button>
                    <button class="chip-x" data-remove="${i}" aria-label="Take ${esc(name)} out of the call">${icons.x}</button>
                  </div>`;
                })
                .join("")
            : `<span class="call-empty">Tap a play to start the call, then tap actions to keep it going.</span>`
        }
        ${
          S.defense
            ? `<span class="call-vs" aria-hidden="true">vs</span><div class="call-chip def k-defense">
            <button class="chip-main" data-def="info" title="Lock Left: our defense"><i class="dot"></i>${esc((defItem() || {}).name || "Lock Left")}</button>
            <button class="chip-x" data-def="off" aria-label="Take the defense off">${icons.x}</button>
          </div>`
            : ""
        }
      </div>
      ${S.segs.length ? `<button class="btn ghost new-call" data-act="new" title="Start a new call">${icons.plus}<span>New</span></button>` : ""}
      <button class="btn lib-toggle" data-act="lib">${icons.library}<span>Library</span></button>`;
    BH.$$("[data-jump]", bar).forEach((b) => b.addEventListener("click", () => goStep(S.segs[+b.dataset.jump].start)));
    BH.$$("[data-remove]", bar).forEach((b) => b.addEventListener("click", () => removeSeg(+b.dataset.remove)));
    const dOff = BH.$('[data-def="off"]', bar);
    if (dOff) dOff.addEventListener("click", defenseOff);
    const dInfo = BH.$('[data-def="info"]', bar);
    if (dInfo)
      dInfo.addEventListener("click", () => {
        const box = BH.$("#board-info .def-box", root);
        if (box) box.scrollIntoView({ block: "nearest", behavior: "smooth" });
        const first = box && BH.$("[data-job]", box);
        if (first) first.focus();
      });
    const nw = BH.$('[data-act="new"]', bar);
    if (nw) nw.addEventListener("click", newCall);
    BH.$('[data-act="lib"]', bar).addEventListener("click", () => toggleSheet());
    const chips = BH.$(".call-chips", bar);
    const on = BH.$(".call-chip.on", bar);
    if (on && chips.scrollWidth > chips.clientWidth) chips.scrollLeft = on.offsetLeft - chips.offsetLeft - 40;
  }

  /* Editing an item's diagram: what it is, Save, and Done (back to Install). */
  function renderEditBar(bar) {
    const it = BH.store.get(S.editing);
    if (!it) {
      endEdit();
      return renderCallBar();
    }
    const dirty = editChanged();
    const auto = BH.isAuto(it);
    bar.classList.add("editing");
    bar.innerHTML = `
      <div class="edit-what">
        <span class="bar-label">Editing</span>
        <b>${esc(it.name)}</b>
        <small>${auto ? `the example in the playbook (on the whiteboard ${esc(it.name)} still runs from wherever the ball is)` : "move players or the ends of their lines; the steps after follow"}</small>
      </div>
      <button class="btn primary" data-act="edit-save" ${dirty ? "" : "disabled"}>${icons.save}<span>Save</span></button>
      <button class="btn ghost" data-act="edit-done">${dirty ? "Leave" : "Done"}</button>`;
    BH.$('[data-act="edit-save"]', bar).addEventListener("click", async () => {
      const target = BH.store.get(S.editing);
      if (!target) return;
      const btn = BH.$('[data-act="edit-save"]', bar);
      btn.disabled = true;
      // Only the offense, as drawn: Lock Left's X's are never baked in.
      const ok = await BH.store.saveItem({ ...target, diagram: BH.clone({ court: S.board.court || "half", frames: S.board.frames }) }, `Saved the diagram for ${target.name}.`);
      if (ok) S.editOrig = JSON.stringify(S.board.frames);
      changedAll();
    });
    const done = BH.$('[data-act="edit-done"]', bar);
    done.addEventListener("click", () => {
      if (editChanged() && !done.dataset.armed) {
        done.dataset.armed = "1";
        done.textContent = "Tap again to leave without saving";
        setTimeout(() => done.isConnected && renderCallBar(), 3500);
        return;
      }
      const id = S.editing;
      endEdit();
      if (BH.install && BH.install.queueEdit) BH.install.queueEdit(id);
      location.hash = "#install";
    });
  }

  /* A player's spot changed at the start of step k (he was moved, or the end of his line
     was): carry it through the steps after until his next move starts there. The ball in
     his hand goes with him, and a pass from his hand starts there. */
  function ripple(k, id, P) {
    const fr = S.board.frames;
    for (let i = k; i < fr.length; i++) {
      const f = fr[i];
      const tk = (f.tokens || []).find((t) => t.id === id);
      if (!tk) break;
      const old = [tk.x, tk.y];
      if (D().dist(old, P) < 0.5 && i > k) break;
      tk.x = Math.round(P[0]);
      tk.y = Math.round(P[1]);
      const ball = (f.tokens || []).find((t) => t.t === "ball");
      if (ball && (ball.h === id || D().dist([ball.x, ball.y], [old[0] + 13, old[1] - 12]) < 8)) {
        const ob = [ball.x, ball.y];
        ball.x = tk.x + 13;
        ball.y = tk.y - 12;
        (f.strokes || []).forEach((st) => {
          if ((st.t === "pass" || st.t === "handoff" || st.t === "shot") && st.pts && D().dist(st.pts[0], ob) < 12) st.pts[0] = [ball.x, ball.y];
        });
      }
      const own = (f.strokes || []).filter((st) => ["cut", "dribble", "screen"].includes(st.t) && st.pts && st.pts.length && D().dist(st.pts[0], old) < 20);
      if (own.length) {
        own.forEach((st) => (st.pts[0] = [tk.x, tk.y]));
        break;
      }
    }
  }

  /* ---------- scenarios: full calls with Lock Left on, built live by the engine ---------- */
  const SCENARIOS = [
    { group: "Triggers", id: "sc-5thru", name: "5 Thru into Rub", call: ["denied-backdoor", "rub", "twirl", "swing", "continuity"], about: "The 5 Thru trigger, a Rub, a Twirl and Swing, then Continuity side to side" },
    { group: "Triggers", id: "sc-1thru", name: "1 Thru into Twist", call: ["baseline-drive-lift", "twist", "get", "swing", "continuity"], about: "The 1 Thru trigger, a Twist, a Get and Swing, then Continuity" },
    { group: "Triggers", id: "sc-pitch", name: "Pitch", call: ["4-out", "pitch", "twirl", "swing", "continuity"], about: "Pitch at the top into a Twirl and Swing, then Continuity" },
    { group: "Triggers", id: "sc-switch", name: "Switch", call: ["4-out", "switch", "rub", "get", "swing", "continuity"], about: "Swing Pitch into a Rub, a Get and Swing, then Continuity" },
    { group: "Drive & X-out", id: "sc-slot", terms: ["wall", "bear", "gap"], name: "Slot drive", call: ["4-out", "drive", "kick-out"], about: "Watch the Wall help, the low man (X2, two passes away) help the helper by taking the Wall's man, and the Wall and Bear X-out; the Gap and the Deny snipe and grab" },
    { group: "Drive & X-out", id: "sc-top", terms: ["wall", "bear", "gap"], name: "Top drive", call: [["5-out", "power"], "drive", "kick-out"], about: "Watch the Gap and the corner (the Wall) snipe and grab, the weak wing drop to the corner's man, and the weak wing and corner X-out" },
    { group: "Drive & X-out", id: "sc-wing", terms: ["wall", "bear"], name: "Wing drive", call: ["baseline-drive-lift", "drive", "kick-out"], about: "1 Thru leaves 5 on the wing; watch the rotation and the X-out on his drive" },
    { group: "Drive & X-out", id: "sc-corner", terms: ["wall", "bear"], name: "Corner drive", call: ["4-out", "swing", "kick-out", "drive", "kick-out"], about: "Swing it across, Kick it to the corner, he drives baseline and kicks it back out; watch the rotation and the X-out" },
    { group: "Drive & Skip: Scramble", id: "sc-skip-slot", terms: ["skip", "wall", "bear"], name: "Slot → corner (open man)", call: ["4-out", "drive", { id: "skip", to: "corner" }], about: "Slot drive: the low man in the weak corner helps the helper, so the corner is open; he skips it there and the Wall sprints all the way out to close out (the X-out)" },
    { group: "Drive & Skip: Scramble", id: "sc-skip-slot-open", terms: ["skip", "wall", "bear"], name: "Slot → weak slot", call: ["4-out", "drive", { id: "skip", to: "open" }], about: "Slot drive; he skips it to the weak slot: the Deny sank in the lane and closes out, everyone scrambles" },
    { group: "Drive & Skip: Scramble", id: "sc-skip-top", terms: ["skip", "wall", "bear"], name: "Top → corner", call: [["5-out", "power"], "drive", { id: "skip", to: "corner" }], about: "Top drive; he skips it to the weak corner, where the weak wing dropped, and everyone scrambles" },
    { group: "Drive & Skip: Scramble", id: "sc-skip-top-open", terms: ["skip", "wall", "bear"], name: "Top → weak wing (open man)", call: [["5-out", "power"], "drive", { id: "skip", to: "open" }], about: "Top drive; he skips it to the weak wing, and the corner's man recovers out to him (the X-out)" },
    { group: "Drive & Skip: Scramble", id: "sc-skip-wing", terms: ["skip", "wall", "bear"], name: "Wing → corner (open man)", call: ["baseline-drive-lift", "drive", { id: "skip", to: "corner" }], about: "Wing drive out of 1 Thru: the low man in the weak corner helps the helper; he skips it there and the Wall recovers out to him" },
    { group: "Drive & Skip: Scramble", id: "sc-skip-wing-open", terms: ["skip", "wall", "bear"], name: "Wing → weak slot", call: ["baseline-drive-lift", "drive", { id: "skip", to: "open" }], about: "Wing drive; he skips it to the weak slot: the Deny closes out, everyone scrambles" },
    { group: "Drive & Skip: Scramble", id: "sc-skip-corner", terms: ["skip", "wall", "bear"], name: "Corner → far corner (open man)", call: ["4-out", "swing", "kick-out", "drive", { id: "skip", to: "corner" }], about: "Baseline drive from the corner: the low man in the far corner helps the helper; he skips it there and the Wall sprints out" },
    { group: "Drive & Skip: Scramble", id: "sc-skip-corner-open", terms: ["skip", "wall", "bear"], name: "Corner → weak slot", call: ["4-out", "swing", "kick-out", "drive", { id: "skip", to: "open" }], about: "Baseline drive from the corner; he skips it to the weak slot and his man closes out from the help, everyone scrambles" },
    { group: "Handoffs (like ball screens)", id: "sc-ho-rub-right", name: "Rub going right: hedge", call: ["4-out", "rub", "swing"], terms: ["hedge"], about: "The Rub handoff goes right: the giver's man HEDGES into the receiver's path and the receiver's man fights OVER the top, then the hedger recovers" },
    { group: "Handoffs (like ball screens)", id: "sc-ho-rub-left", name: "Rub going left: drop", call: ["4-out", "swing", "rub", "swing"], terms: ["contain"], about: "The Rub handoff goes left: the receiver's man FORCES him into it and chases over the top, the giver's man DROPS" },
    { group: "Handoffs (like ball screens)", id: "sc-ho-get-right", name: "Get going right: hedge", call: ["4-out", "get"], terms: ["hedge"], about: "The Rabbit's handoff (Get) goes right: X4 HEDGES, the on-ball fights OVER, then the Rabbit rolls" },
    { group: "Handoffs (like ball screens)", id: "sc-ho-get-left", name: "Get going left: drop", call: ["4-out", "swing", "get"], terms: ["contain"], about: "The Rabbit's handoff (Get) goes left: the on-ball FORCES him into it, X4 DROPS" },
    { group: "Off-ball screens: shoot the gap", id: "sc-off-rub", name: "Rub's down screen", call: ["4-out", "rub"], terms: [], about: "The Rub's backside down screen: the cutter's man is already in the middle, so he shoots the gap (under, between the screener and the rim). No switch" },
    { group: "Off-ball screens: shoot the gap", id: "sc-off-twist", name: "Twist's down screen", call: ["4-out", "twist"], terms: [], about: "The Twist's backside down screen: the cutter's man shoots the gap. No switch" },
    { group: "Post", id: "sc-post-slot", name: "Post entry from the slot", call: ["4-out", "post-entry", "kick-out"], terms: ["wall"], about: "The ball goes into the Rabbit on the block: X4 plays halfway over his left shoulder, forcing him left; then he kicks it back out" },
    { group: "Post", id: "sc-post-corner", name: "Post entry from the corner", call: ["4-out", "kick-out", "post-entry", "kick-out"], terms: ["wall"], about: "Kick to the corner, then into the post: X4 on his left shoulder; then he kicks it out and we scramble" },
    { group: "Post", id: "sc-post-wing", name: "Post entry from the wing", call: ["baseline-drive-lift", "post-entry", "kick-out"], terms: ["wall"], about: "1 Thru leaves 5 on the wing: the Rabbit posts up on the ball-side block and X4 shades him so he has to go left; then he kicks it out" },
    { group: "Post", id: "sc-post-dig", name: "Dig (slot entry)", call: ["4-out", { id: "post-entry", dig: true }, "kick-out"], terms: ["gap", "wall"], about: "The Dig is called: on the entry, the Gap digs at the post, hands active; he kicks it out to the digger's man and the digger recovers (the scramble)" },
    { group: "Post", id: "sc-post-dig-wing", name: "Dig (wing entry)", call: ["baseline-drive-lift", { id: "post-entry", dig: true }, "kick-out"], terms: ["gap", "wall"], about: "Entry from the wing with the Dig called: the Gap digs, then recovers on the kick out" },
    { group: "Beat: Scram", id: "sc-beat", terms: ["scram"], name: "Slot drive", call: ["4-out", { id: "drive", beat: true }, "kick-out"], about: "He gets beat on a slot drive: the Gap picks up the ball, the on-ball sprints to the Gap's man (Scram)" },
    { group: "Beat: Scram", id: "sc-beat-top", terms: ["scram"], name: "Top drive", call: [["5-out", "power"], { id: "drive", beat: true }, "kick-out"], about: "He gets beat at the top: the drive-side wing picks up the ball, the on-ball sprints to his man, the corner stays home (Scram)" },
    { group: "Beat: Scram", id: "sc-beat-wing", terms: ["scram"], name: "Wing drive", call: ["baseline-drive-lift", { id: "drive", beat: true }, "kick-out"], about: "He gets beat on a wing drive: the Gap picks up the ball, the on-ball sprints to the Gap's man (Scram)" },
    { group: "Ball screen going right: Hard Hedge", id: "sc-hedge", name: "Hedge: back left", call: ["4-out", "twirl", "kick-out"], terms: ["hedge"], about: "Twirl going right: the big HARD HEDGES and forces him back LEFT, the on-ball fights OVER, the roll-side corner tags the roller until the big recovers; then the kick and the scramble" },
    { group: "Ball screen going right: Hard Hedge", id: "sc-hedge-roll", name: "Hedge: hit the roller", call: ["4-out", "twirl", "post-entry"], terms: ["hedge"], about: "The hedge forces him back left and he throws it to the roller; the big has recovered to him and the tag goes back home" },
    { group: "Ball screen going right: Hard Hedge", id: "sc-hedge-beat", name: "Beat the hedge", call: ["4-out", { id: "twirl", read: "beat" }, "kick-out"], terms: ["hedge"], about: "He keeps going right and turns the corner: the on-ball and the big have to recover, the roll-side corner tags the roller; then the kick and the scramble" },
    { group: "Ball screen going right: Hard Hedge", id: "sc-hedge-beat-skip", name: "Beat the hedge: skip", call: ["4-out", { id: "twirl", read: "beat" }, { id: "skip", to: "corner" }], terms: ["hedge", "skip"], about: "He beats the hedge and skips it to the roll-side corner, the man the tagger left: the tagger recovers and closes out" },
    { group: "Ball screen going right: Hard Hedge", id: "sc-hedge-reject", name: "Reject: drives left", call: ["4-out", { id: "twirl", read: "reject" }, "kick-out"], terms: ["hedge", "wall", "bear"], about: "He turns down the screen and drives left, where Lock Left wants him: the drive rotation (Wall helps, Bear helps the helper) and the X-out" },
    { group: "Ball screen going left: Drop", id: "sc-drop", name: "Drop: swing out", call: ["4-out", "swing", "twirl", "swing"], terms: ["contain"], about: "Twirl going left: the on-ball FORCES him into the screen and chases over the top, the big DROPS and contains; he swings it out and we scramble" },
    { group: "Ball screen going left: Drop", id: "sc-drop-pocket", name: "Drop: pocket pass", call: ["4-out", "swing", "twirl", "post-entry"], terms: ["contain"], about: "He comes off the screen and hits the roller with a pocket pass: the big in the drop is right there to close out on him" },
    { group: "Ball screen going left: Drop", id: "sc-drop-attack", name: "Drop: attack the big", call: ["4-out", "swing", { id: "twirl", read: "attack" }, "kick-out"], terms: ["contain"], about: "He turns the corner and attacks the drop: the big contains between him and the rim, the on-ball chases; then the kick and the scramble" },
    { group: "Ball screen going left: Drop", id: "sc-drop-skip", name: "Drop: skip", call: ["4-out", "swing", "twirl", { id: "skip", to: "corner" }], terms: ["contain", "skip"], about: "He comes off the drop and skips it to the far corner: everyone scrambles" },
  ];
  /* What a step's read adds to its chip. */
  const READS = { beat: "beat the hedge", reject: "reject", attack: "attack the drop" };
  /* The program's item for a scenario step (the first that exists when there's a choice). */
  const scenarioItem = (step) => [].concat(step && step.id ? step.id : step).find((id) => BH.store.get(id));
  const scenarioReady = (sc) => sc.call.every((step) => scenarioItem(step));
  /* Load a scenario: a fresh call with Lock Left on, each piece added in order. */
  function startScenario(sc) {
    endEdit();
    const failed = buildScenario(sc);
    if (S.sheetOpen) toggleSheet(false);
    changedAll();
    BH.toast(failed.length ? `Loaded ${sc.name}, but ${failed.map((id) => (BH.store.get(id) || {}).name).join(", ")} couldn't run from there.` : `Loaded ${sc.name}. Hit Run it.`);
  }
  /* A fresh call with Lock Left on, each piece of the scenario added in order. Returns what couldn't run. */
  function buildScenario(sc) {
    stopPlay();
    snapshot();
    S.board = scratchBoard();
    S.segs = [];
    S.step = 0;
    S.note = null;
    S.hl = null;
    S.sel = null;
    S.selX = null;
    S.switching = null;
    S.defense = "lock-left";
    const failed = [];
    sc.call.forEach((step) => {
      const id = scenarioItem(step);
      const n = S.segs.length;
      if (!addToCall(id, { silent: true, to: step && step.to, read: step && step.read })) return void failed.push(id);
      // A drive he gets beat on (the Scram scenario).
      const seg = S.segs[n] || S.segs[S.segs.length - 1];
      if (step && step.beat && seg && S.board.frames[seg.start]) S.board.frames[seg.start].beat = true;
      // A called Dig: on the entry pass (this piece's last step with moves).
      if (step && step.dig) {
        const fr = S.board.frames;
        for (let k = fr.length - 1; k >= (seg ? seg.start : 0); k--)
          if ((fr[k].strokes || []).some((x) => x.t === "pass")) {
            fr[k].dig = true;
            break;
          }
      }
    });
    S.step = 0;
    return failed;
  }

  function renderLibrary() {
    const lib = BH.$("#lib-drawer", root);
    if (!lib) return;
    // Grouped the way you build a call: where you start, how you get into it, what you run.
    const groups = [
      { kind: "formation", title: "Formations" },
      { kind: "trigger", title: "Triggers" },
      { kind: "set", title: "Sets" },
      { kind: "action", title: "Actions" },
      { kind: "oob", title: "Out of Bounds" },
      { kind: "defense", title: "Defense" },
    ];
    const items = BH.store.items();
    const q = S.libQ.trim().toLowerCase();
    const match = (i) => !q || (i.name + " " + i.call).toLowerCase().includes(q);
    // Continuity goes last in Actions: it repeats what comes before it.
    const last = (i) => (i.rule === "continuity" ? 1 : 0);
    const shown = groups
      .map((g) => ({ ...g, list: items.filter((i) => i.kind === g.kind && match(i)).sort((a, b) => last(a) - last(b) || a.name.localeCompare(b.name)) }))
      .filter((g) => g.list.length);
    const runs = (it) => BH.isAuto(it) || BH.hasDiagram(it) || it.rule === "lock-left";
    lib.innerHTML = `
      <header class="lib-head">
        <h2>Library</h2>
        <button class="btn icon sheet-close" data-act="close" aria-label="Close library">${icons.x}</button>
      </header>
      <label class="search small">${icons.search}<input id="lib-search" type="search" placeholder="Find a play or action" value="${esc(S.libQ)}" autocomplete="off" /></label>
      <div class="lib-list">
        ${
          shown.length
            ? shown
                .map(
                  (g) => `<section class="lib-group k-${g.kind}">
                <h3><i class="dot"></i>${esc(g.title)}</h3>
                <div class="lib-chips">${g.list
                  .map(
                    (it) => `<button class="lib-item k-${esc(it.kind)}${runs(it) ? "" : " notes-only"}" data-lib="${esc(it.id)}" title="${esc(it.call || it.name)}${runs(it) ? "" : " · notes only, no diagram yet"}">${esc(it.name)}</button>`
                  )
                  .join("")}</div>
              </section>`
                )
                .join("")
            : `<p class="lib-empty">${items.length ? "No matches." : "Nothing installed yet."}</p>`
        }
        ${(() => {
          const scs = SCENARIOS.filter((sc) => scenarioReady(sc) && (!q || (sc.name + " " + sc.group + " " + sc.about).toLowerCase().includes(q)));
          if (!scs.length) return "";
          const groupsSc = [...new Set(scs.map((sc) => sc.group))];
          return `<section class="lib-group k-scenario">
                <h3><i class="dot"></i>Scenarios <small>vs Lock Left</small></h3>
                ${groupsSc
                  .map(
                    (gn) => `<p class="lib-sub">${esc(gn)}</p><div class="lib-chips">${scs
                      .filter((sc) => sc.group === gn)
                      .map((sc) => `<button class="lib-item k-scenario" data-scenario="${esc(sc.id)}" title="${esc(sc.about)}">${esc(sc.name)}</button>`)
                      .join("")}</div>`
                  )
                  .join("")}
              </section>`;
        })()}
      </div>
      <p class="lib-hint">Tap or drag onto the call. Actions pick up wherever the ball is. Scenarios load a whole call with Lock Left on.</p>`;
    const input = BH.$("#lib-search", lib);
    input.addEventListener("input", () => {
      S.libQ = input.value;
      const pos = input.selectionStart;
      renderLibrary();
      const again = BH.$("#lib-search", root);
      again.focus();
      try {
        again.setSelectionRange(pos, pos);
      } catch (e) {}
    });
    BH.$('[data-act="close"]', lib).addEventListener("click", () => toggleSheet(false));
    BH.$$("[data-scenario]", lib).forEach((b) =>
      b.addEventListener("click", () => {
        const sc = SCENARIOS.find((x) => x.id === b.dataset.scenario);
        if (sc) startScenario(sc);
      })
    );
    BH.$$("[data-lib]", lib).forEach((b) => {
      const it = BH.store.get(b.dataset.lib);
      b.addEventListener("pointerdown", (e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        startFloatDrag(e, "item", it.id, `<span class="ghost-chip k-${esc(it.kind)}"><i class="dot"></i>${esc(it.name)}</span>`);
      });
      b.addEventListener("click", (e) => {
        // Keyboard activation (pointer clicks are handled by the drag helper).
        if (e.detail === 0) onFloatClick("item", it.id);
      });
    });
  }

  const defItem = () => BH.store.items().find((x) => x.rule === "lock-left");
  /* Switch (Scram) defenders a and b (numbers) from this step on: each takes the other's man. */
  function doSwitch(a, b) {
    snapshot();
    S.switching = null;
    if (S.defense) {
      // Lock Left's X's: the switch is marked on this step and lasts the rest of the possession.
      const f = frame();
      f.sw = [...(f.sw || []), [String(a), String(b)]];
    } else {
      // X's you placed: each guards the other's man from here on.
      S.board.frames.forEach((f, k) => {
        if (k < S.step) return;
        const xa = (f.tokens || []).find((t) => t.t === "x" && t.n === String(a)),
          xb = (f.tokens || []).find((t) => t.t === "x" && t.n === String(b));
        if (!xa || !xb) return;
        const ma = xa.m || xa.n,
          mb = xb.m || xb.n;
        xa.m = mb;
        xb.m = ma;
        if (xa.m === xa.n) delete xa.m;
        if (xb.m === xb.n) delete xb.m;
        delete xa.sc;
        delete xb.sc;
        if (k === S.step) xa.sc = xb.sc = true;
      });
    }
    changed();
    BH.toast(`Switch: X${a} and X${b} swap men from here on.`);
  }
  /* The defense box on the right: tap a job to light up the X doing it. */
  /* ---------- order of actions in this step ---------- */
  // The step's player and ball lines in play order, with "tied" = same time as the one above.
  /* "This step": the terms the play reader finds in the step on screen. */
  function stepReadMarkup() {
    if (!BH.reader || !(frame().strokes || []).length) return "";
    let terms = [];
    try {
      terms = BH.reader.readStep(S.board.frames, S.step);
    } catch (e) {
      return "";
    }
    return terms.length ? `<div class="step-read"><p class="eyebrow">This step</p><div class="related">${BH.reader.chips(terms)}</div></div>` : "";
  }
  function orderRows() {
    const moves = (frame().strokes || []).filter(D().isMove);
    const idx = new Map(moves.map((s, i) => [s.id, i]));
    const sorted = moves.slice().sort((a, b) => D().seqOf(a) - D().seqOf(b) || idx.get(a.id) - idx.get(b.id));
    return sorted.map((s, i) => ({ s, tied: i > 0 && D().seqOf(s) === D().seqOf(sorted[i - 1]) }));
  }
  function describeLine(s) {
    const f = frame();
    const toks = (f.tokens || []).filter((t) => t.t === "o" || t.t === "x");
    const paths = D().assignPaths(f);
    const name = (t) => (t ? (t.t === "x" ? "X" : "") + (t.n || "?") : "?");
    const endOf = (t) => (paths[t.id] ? paths[t.id][paths[t.id].length - 1] : [t.x, t.y]);
    const near = (pt, useEnd) => {
      let best = null,
        bd = 45;
      toks.forEach((t) => {
        const q = useEnd ? endOf(t) : [t.x, t.y];
        const dd = D().dist(q, pt);
        if (dd < bd) (bd = dd), (best = t);
      });
      return best;
    };
    const owner = toks.find((t) => paths[t.id] && (paths[t.id].parts || []).some((x) => x.sid === s.id));
    const a = s.pts[0],
      b = s.pts[s.pts.length - 1];
    if (s.t === "cut") return `${name(owner)} cuts`;
    if (s.t === "screen") return `${name(owner)} screens`;
    if (s.t === "dribble") return `${name(owner)} dribbles`;
    if (s.t === "shot") return `${name(near(a, true) || near(a))} shoots`;
    const label = s.t === "handoff" ? "Handoff" : "Pass";
    const from = near(a, true) || near(a),
      to = near(b, true);
    return `${label} ${name(from)}${to && to !== from ? " → " + name(to) : ""}`;
  }
  function orderBoxMarkup() {
    const rows = orderRows();
    if (rows.length < 2) return "";
    const ordered = rows.some((r) => !r.tied && r !== rows[0]);
    // Why each line moves when it does (the order rules learned from the coach's Chin).
    let why = {};
    try {
      why = BH.reader ? BH.reader.orderWhy(S.board.frames, S.step) : {};
    } catch (e) {}
    let k = 0;
    const items = rows
      .map((r, i) => {
        if (!r.tied) k++;
        return `<li class="order-row${S.sel === r.s.id ? " on" : ""}${r.tied ? " tied" : ""}" data-sid="${esc(r.s.id)}">
          <button class="order-pick" data-act="pick">${r.tied ? '<span class="order-link" aria-label="Same time as the one above">🔗</span>' : ""}<span class="order-num">${ordered ? k : 1}</span><span class="order-what">${esc(describeLine(r.s))}${ordered && why[r.s.id] ? `<small class="order-why">${esc(why[r.s.id])}</small>` : ""}</span></button>
          <span class="order-tools">
            ${i > 0 ? `<label class="order-tie" title="This action moves at the same time as the one above"><input type="checkbox" data-act="tie" ${r.tied ? "checked" : ""}> Same time</label>` : ""}
            <button class="btn icon small" data-act="up" ${i ? "" : "disabled"} aria-label="Earlier">▲</button>
            <button class="btn icon small" data-act="down" ${i < rows.length - 1 ? "" : "disabled"} aria-label="Later">▼</button>
          </span></li>`;
      })
      .join("");
    return `<div class="order-box"><div class="order-head"><p class="eyebrow">Order of actions</p><span class="order-head-acts">${BH.reader ? '<button class="linkish" data-act="suggest" title="Put this step in order the way we run it: the easy basket first, pass and cut, get there before the catch">Suggest order</button>' : ""}${ordered ? '<button class="linkish" data-act="all-once">All at once</button>' : ""}</span></div>
      <ol class="order-list">${items}</ol>
      <p class="muted small">${ordered ? "Top to bottom. Check <b>Same time</b> to link an action to the one above it." : "Everything in this step moves at once. Use ▲ ▼ to put them in order."}</p></div>`;
  }
  function setOrder(rows) {
    let k = 0;
    rows.forEach((r, i) => {
      if (i === 0 || !r.tied) k++;
      r.s.seq = k;
    });
    if (k < 2) rows.forEach((r) => delete r.s.seq);
    const ids = new Set(rows.map((r) => r.s.id));
    const f = frame();
    f.strokes = (f.strokes || []).filter((s) => !ids.has(s.id)).concat(rows.map((r) => r.s));
  }
  function wireOrderBox(box) {
    const ob = BH.$(".order-box", box);
    if (!ob) return;
    ob.addEventListener("click", (e) => {
      const el = e.target.closest("[data-act]");
      if (!el || el.tagName === "INPUT") return;
      const act = el.dataset.act;
      if (act === "all-once") {
        snapshot();
        (frame().strokes || []).forEach((s) => delete s.seq);
        return changed();
      }
      if (act === "suggest") {
        const sug = BH.reader.suggestOrder(S.board.frames, S.step);
        if (!sug) return;
        snapshot();
        const rows = orderRows().map((r, n) => ({ ...r, n }));
        rows.sort((a, b) => (sug[a.s.id] || 1) - (sug[b.s.id] || 1) || a.n - b.n);
        rows.forEach((r, n) => (r.tied = n > 0 && (sug[r.s.id] || 1) === (sug[rows[n - 1].s.id] || 1)));
        setOrder(rows);
        BH.toast(rows.some((r, n) => n > 0 && !r.tied) ? "Ordered the way we run it. Check the reasons, then change anything with ▲ ▼." : "Everything in this step moves at once.");
        return changed();
      }
      const li = el.closest(".order-row");
      if (!li) return;
      const rows = orderRows();
      const i = rows.findIndex((r) => r.s.id === li.dataset.sid);
      if (i < 0) return;
      if (act === "pick") {
        S.sel = rows[i].s.id;
        S.selX = null;
        drawBoard();
        return renderInfo();
      }
      const j = act === "up" ? i - 1 : act === "down" ? i + 1 : -1;
      if (j < 0 || j >= rows.length) return;
      snapshot();
      // An untouched step: everything was at once, so give it the order on screen first.
      if (!rows.some((r, n) => n > 0 && !r.tied)) rows.forEach((r) => (r.tied = false));
      [rows[i], rows[j]] = [rows[j], rows[i]];
      rows[i].tied = false;
      rows[j].tied = false;
      rows[0].tied = false;
      setOrder(rows);
      S.sel = rows[j].s.id;
      changed();
    });
    ob.addEventListener("change", (e) => {
      const el = e.target.closest('[data-act="tie"]');
      if (!el) return;
      const rows = orderRows();
      const i = rows.findIndex((r) => r.s.id === el.closest(".order-row").dataset.sid);
      if (i <= 0) return;
      snapshot();
      rows[i].tied = el.checked;
      setOrder(rows);
      changed();
    });
  }

  function defBoxMarkup() {
    const f = shownFrame();
    if (!BH.defense || !(f.tokens || []).some((t) => t.t === "x")) return "";
    const jobs = BH.defense.jobsOf(f);
    const present = S.hl ? Object.values(jobs).some((js) => js.includes(S.hl)) : true;
    const d = S.defense && defItem();
    const saved = BH.defense.stance();
    const moved = Object.keys(S.stance || {}).filter((j) => BH.defense.role(j) && S.stance[j] !== saved[j]);
    const jobName = (j) => {
      const t = BH.defense.jobTerm(j);
      return t ? t.name : BH.defense.role(j).label;
    };
    const stanceRow = moved.length
      ? `<div class="stance-row">
          <p><b>Stance turned:</b> ${moved.map((j) => esc(jobName(j))).join(", ")}${BH.store.isCoach ? "" : ". It stays on this device."}</p>
          <div class="stance-actions">
            ${BH.store.isCoach && defItem() ? `<button class="btn primary small" data-act="stance-save">${icons.save} Save stance for everyone</button>` : ""}
            <button class="btn ghost small" data-act="stance-reset">${icons.undo} ${BH.store.isCoach ? "Reset" : "Back to the coach's stance"}</button>
          </div>
        </div>`
      : `<p class="muted small stance-tip">With Move, tap an X and drag his dot to turn him${S.defense ? " (On Ball Shade, Deny, Gap...)" : ""}.</p>`;
    // Switches (Scram): on this step, who's switched now, and the switch button.
    const xs = (f.tokens || []).filter((t) => t.t === "x");
    const sel = xs.find((x) => x.id === S.selX);
    const events = (f.scram || []).map(
      (e, i) =>
        `<li><b>${e.how === "natural" ? "X-out" : e.how === "scram" ? "SCRAM" : "Switch"}:</b> X${esc(e.a)} ↔ X${esc(e.b)} <span class="muted">${e.how === "natural" ? "(help the helper, off the ball)" : e.how === "scram" ? "(he got beat)" : "(marked)"}</span> <button class="linkish" data-unswitch="${i}">Undo</button></li>`
    );
    const mu = BH.defense.matchups(f);
    const numOf = (id) => ((f.tokens || []).find((t) => t.id === id) || {}).n;
    const switched = xs.filter((x) => mu[x.id] && numOf(mu[x.id]) && numOf(mu[x.id]) !== x.n).map((x) => `X${esc(x.n)} on ${esc(numOf(mu[x.id]))}`);
    // A drive on this step: if the on-ball got beat, the Gap and he Scram.
    const beatOn = !!(frame() && frame().beat);
    const beatRow = f.drive
      ? `<p class="small">${beatOn ? `<b>He got beat:</b> the Gap picks up the ball, the on-ball sprints to the Gap's man. <button class="linkish" data-act="beat">Undo</button>` : `<button class="btn ghost small" data-act="beat">He got beat → Scram</button>`}</p>`
      : "";
    // A ball screen on this step (set, or being used): how we're playing it.
    const cvs = xs.map((x) => x.cv).filter(Boolean);
    const cov = f.bs || f.cover || (cvs.includes("hedge") || cvs.includes("over") ? "hedge" : cvs.includes("drop") || cvs.includes("force") ? "drop" : null);
    const covRow =
      cov === "beat"
        ? `<p class="small"><b>Beat the hedge:</b> he kept going right. The on-ball chases on his hip and the big recovers between him and the roller; the roll-side corner defender tags the roller until the big gets back.</p>`
        : cov === "reject"
          ? `<p class="small"><b>Reject:</b> he turned down the screen going right and drove left, where Lock Left wants him. We rotate like any drive (Wall, Bear, Gap).</p>`
          : cov === "hedge"
        ? `<p class="small"><b>Hard Hedge</b> (screen going right): the screener's man jumps out hard and forces the ball back LEFT, the on-ball fights OVER the screen to get back to him, and the roll-side corner defender tags the roller until the big recovers.</p>`
        : cov === "drop"
          ? `<p class="small"><b>Drop</b> (screen going left): the on-ball FORCES him into the screen and chases over the top; the big DROPS and contains, between the ball and the rim.</p>`
          : cov === "contain"
            ? `<p class="small"><b>Contain:</b> the big stays between the ball and the rim.</p>`
            : "";
    // A handoff (played like a ball screen), the cut off an off-ball screen, the ball in the post.
    const hoRow = f.handoff
      ? `<p class="small"><b>Handoff going ${f.handoff.dir}:</b> ${f.handoff.dir === "right" ? "like a ball screen going right: the giver's man HEDGES into the receiver's path, the receiver's man fights OVER the top." : "like a ball screen going left: the receiver's man FORCES him into it and chases over the top, the giver's man DROPS."}</p>`
      : "";
    const gapRow = f.offGap ? `<p class="small"><b>Off-ball screen: shoot the gap.</b> X${esc(f.offGap.x)} is already in the middle, so he goes under, between the screener and the rim, and beats ${esc(f.offGap.cutter)} to his spot. The screener's man stays home. No switch.</p>` : "";
    const postRow = f.post ? `<p class="small"><b>Post:</b> X${esc(f.post.x)} shades ${esc(f.post.man)} so he always has to go left: between him and the rim, halfway over to his right hand (his left shoulder with his back to the basket).</p>` : "";
    // An entry pass into the post: call the Dig (the Gap digs).
    const digOn = !!(frame() && frame().dig);
    const digRow = f.postCatch
      ? `<p class="small">${
          digOn && f.dig
            ? `<b>Dig:</b> X${esc(f.dig.x)} (the Gap) digs at ${esc(f.dig.man)} on the catch, hands active, then recovers to his man on the kick out. <button class="linkish" data-act="dig">Undo</button>`
            : `<button class="btn ghost small" data-act="dig">Dig (the Gap digs)</button>`
        }</p>`
      : "";
    // Passed out of a rotation: the scramble.
    const scr = f.scramble;
    const scrRow = scr
      ? `<p class="small"><b>Scramble:</b> ${scr.closer ? `X${esc(scr.closer)} sprints and closes out on ${esc(scr.catcher)}, hands high; ` : ""}everyone else recovers to his spot for where the ball went${events.length || switched.length ? " (the X-out stays)" : ""}.</p>`
      : "";
    const switchRow = `<div class="switch-row">
        ${beatRow}
        ${covRow}
        ${hoRow}
        ${gapRow}
        ${postRow}
        ${digRow}
        ${scrRow}
        ${events.length ? `<ul class="switch-list">${events.join("")}</ul>` : ""}
        ${switched.length ? `<p class="small"><b>Switched:</b> ${switched.join(" · ")}</p>` : ""}
        ${
          S.switching
            ? `<p class="small"><b>Tap the X to switch with X${esc(S.switching)}.</b> <button class="linkish" data-act="switch-cancel">Cancel</button></p>`
            : sel && sel.n
              ? `<button class="btn ghost small" data-act="switch-start">${icons.swap || "⇄"} Switch X${esc(sel.n)} with…</button>`
              : ""
        }
      </div>`;
    return `<div class="def-box k-defense">
        <p class="eyebrow">Defense${d ? " · " + esc(d.name) : ""}</p>
        ${BH.defense.jobsMarkup(S.hl, present)}
        ${switchRow}
        ${stanceRow}
      </div>`;
  }
  function wireDefBox(box) {
    const dig = BH.$('[data-act="dig"]', box);
    if (dig)
      dig.addEventListener("click", () => {
        snapshot();
        const f = frame();
        if (f.dig) delete f.dig;
        else f.dig = true;
        changed();
      });
    const beat = BH.$('[data-act="beat"]', box);
    if (beat)
      beat.addEventListener("click", () => {
        snapshot();
        const f = frame();
        if (f.beat) delete f.beat;
        else f.beat = true;
        changed();
      });
    const start = BH.$('[data-act="switch-start"]', box);
    if (start)
      start.addEventListener("click", () => {
        const x = (shownFrame().tokens || []).find((t) => t.id === S.selX);
        if (!x) return;
        S.switching = x.n;
        renderInfo();
      });
    const cancel = BH.$('[data-act="switch-cancel"]', box);
    if (cancel)
      cancel.addEventListener("click", () => {
        S.switching = null;
        renderInfo();
      });
    BH.$$("[data-unswitch]", box).forEach((b) =>
      b.addEventListener("click", () => {
        const e = (shownFrame().scram || [])[+b.dataset.unswitch];
        if (!e) return;
        snapshot();
        const f = frame();
        const same = (q) => (String(q[0]) === e.a && String(q[1]) === e.b) || (String(q[0]) === e.b && String(q[1]) === e.a);
        if (e.how === "coach") f.sw = (f.sw || []).filter((q) => !same(q));
        else if (e.how === "scram") {
          const d = S.board.frames[S.step - 1]; // the drive he got beat on
          if (d) delete d.beat;
        } else f.nosw = [...(f.nosw || []), [e.a, e.b]]; // the coach says this one doesn't switch
        changed();
      })
    );
    const save = BH.$('[data-act="stance-save"]', box);
    if (save)
      save.addEventListener("click", async () => {
        const it = defItem();
        if (!it) return;
        const stance = { ...(it.stance || {}), ...S.stance };
        save.disabled = true;
        // Clear this device's draft first: once saved, the coach's stance is the stance.
        const draft = S.stance;
        S.stance = {};
        BH.local.set(SAVE_KEY, { board: S.board, step: S.step, segs: S.segs, tool: S.tool, defense: S.defense, stance: {} });
        const ok = await BH.store.saveItem({ ...it, stance }, `Saved the ${it.name} stance. Everyone sees it now.`);
        if (!ok) S.stance = draft;
        changedAll();
      });
    const reset = BH.$('[data-act="stance-reset"]', box);
    if (reset)
      reset.addEventListener("click", () => {
        snapshot();
        S.stance = {};
        changedAll();
      });
    BH.$$("[data-job]", box).forEach((b) =>
      b.addEventListener("click", () => {
        S.hl = S.hl === b.dataset.job ? null : b.dataset.job;
        drawBoard();
        renderInfo();
        const again = BH.$(`#board-info [data-job="${b.dataset.job}"]`, root);
        if (again) again.focus();
      })
    );
  }
  function renderInfo() {
    const box = BH.$("#board-info", root);
    if (!box) return;
    const coach = BH.store.isCoach;
    const seg = segAt(S.step);
    const it = S.note ? BH.store.get(S.note) : itemAt(S.step);
    const modified = isModified();
    const names = S.segs.map((g) => (segItem(g) || {}).name).filter(Boolean);
    const coachBox = coach
      ? `<div class="coach-box"><p class="eyebrow">Coach</p>
          ${
            S.segs.length === 1 && S.segs[0].base && it && !BH.isAuto(it)
              ? `<button class="btn primary" data-act="save-to" ${modified ? "" : "disabled"}>${icons.save} Save diagram to “${esc(it.name)}”</button>`
              : ""
          }
          <button class="btn ${S.segs.length > 1 ? "primary" : "ghost"}" data-act="save-new">${icons.plus} Save ${S.segs.length > 1 ? "this call" : ""} as a new item</button></div>`
      : "";
    const defBox = defBoxMarkup() + orderBoxMarkup() + stepReadMarkup();
    if (!it) {
      box.innerHTML = `${defBox}
        <div class="info-card">
          <p class="eyebrow">On the court</p>
          <h2>${seg ? "Removed from the playbook" : "Scratch board"}</h2>
          <p>Draw anything here, or build a call. Lines that start on a player move that player when you hit <b>Run it</b>.</p>
          <ol class="howto">
            <li><b>Build the call:</b> tap a play from the Library, like 5 Thru, then tap actions like Rub, Twirl and Swing. Each one picks up where the last one ended.</li>
            <li><b>Continuity</b> keeps running your actions, or the play you drew, side to side.</li>
            <li><b>Defense:</b> tap Lock Left in the Library to put our X's on the offense. They move with the ball and rotate on a drive (Wall, Bear, the Gap and Deny snipe and grab); tap a job like Gap or Deny to light up who's doing it.</li>
            <li><b>Stance:</b> with Move, tap an X and drag his dot to turn him.</li>
            <li><b>Players:</b> tap one in the tray, then drag it where it goes.</li>
            <li><b>Lines:</b> drag from where it starts to where it ends for a straight line. Drag the dot in the middle to bend it, or the end dots to move it. Tap a line with Move to edit it later; Delete or Erase removes it.</li>
            <li>Start a pass at the end of a dribble and the ball follows both.</li>
            <li><b>Order:</b> lines play in the order you draw them. Use <b>Order of actions</b> on the right to move one earlier or later, or check <b>Same time</b> to link it to the one above. <b>Suggest order</b> puts a step in order the way we run it, with the reason under each line.</li>
            <li><b>Next step</b> moves everyone to the end of their line so you can draw the next part.</li>
          </ol>
          ${coachBox}
        </div>`;
    } else {
      const k = BH.kind(it.kind);
      const inContinuity = seg && seg.parts && !S.note;
      const isDefTerm = S.note && BH.defense && BH.defense.termRole(it);
      box.innerHTML = `${defBox}
        <div class="info-card">
          <div class="card-meta"><span class="kind-chip k-${esc(it.kind)}">${esc(k.one)}</span>${inContinuity ? '<span class="kind-chip k-scratch">Continuity</span>' : ""}${it.example ? '<span class="ex-chip">Example</span>' : ""}</div>
          <h2>${esc(it.name)}</h2>
          ${it.call ? `<p class="call"><span>Call</span> ${esc(it.call)}</p>` : ""}
          ${it.summary ? `<p>${esc(it.summary)}</p>` : ""}
          ${it.keys.length ? `<h3>Keys</h3><ul class="keys">${it.keys.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
          ${it.reads.length ? `<h3>Reads</h3><ul class="reads">${it.reads.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
          ${S.note && !isDefTerm ? `<p class="muted">No diagram yet${coach ? ". Draw it on the court and save it as a new item, or add it in Install." : "."}</p>` : ""}
          ${names.length > 1 ? `<p class="muted small">The call: ${names.map(esc).join(" › ")}</p>` : ""}
          <div class="info-actions">
            <a class="btn ghost" href="#item-${esc(it.id)}">${icons.book} Open in playbook</a>
            ${modified ? `<button class="btn ghost" data-act="reset">${icons.undo} Reset to coach's version</button>` : ""}
          </div>
          ${modified && !coach ? `<p class="muted small">Your drawing stays on this device.</p>` : ""}
          ${coachBox}
        </div>`;
    }
    wireDefBox(box);
    wireOrderBox(box);
    const reset = BH.$('[data-act="reset"]', box);
    if (reset)
      reset.addEventListener("click", () => {
        snapshot();
        S.board = BH.clone(segItem(S.segs[0]).diagram);
        S.step = 0;
        changedAll();
      });
    const saveTo = BH.$('[data-act="save-to"]', box);
    if (saveTo)
      saveTo.addEventListener("click", async () => {
        const target = segItem(S.segs[0]);
        if (!saveTo.dataset.armed) {
          saveTo.dataset.armed = "1";
          saveTo.innerHTML = `${icons.save} Tap again to replace the diagram`;
          setTimeout(() => {
            if (saveTo.isConnected) renderInfo();
          }, 3000);
          return;
        }
        saveTo.disabled = true;
        // Only the offense, as drawn: Lock Left's X's are never baked in.
        const ok = await BH.store.saveItem({ ...target, diagram: BH.clone({ court: S.board.court || "half", frames: S.board.frames }) }, `Saved the diagram for ${target.name}.`);
        if (ok) changedAll();
        else renderInfo();
      });
    const saveNew = BH.$('[data-act="save-new"]', box);
    if (saveNew)
      saveNew.addEventListener("click", () => {
        const over = { diagram: BH.clone({ court: S.board.court || "half", frames: S.board.frames }), kind: "set" };
        if (names.length > 1) {
          over.name = names.join(" + ");
          over.summary = names.join(", then ") + ".";
        } else if (it && !BH.isAuto(it)) over.kind = it.kind;
        if (BH.install) BH.install.queueNew(over);
        location.hash = "#install";
      });
  }

  function toggleSheet(force) {
    S.sheetOpen = force == null ? !S.sheetOpen : force;
    const v = BH.$(".view-board", root);
    if (v) v.classList.toggle("sheet-open", S.sheetOpen);
  }

  /* ---------- keyboard ---------- */
  function onKey(e) {
    if (!root || !root.isConnected || !BH.$(".view-board", root)) return;
    const tag = (e.target && e.target.tagName) || "";
    if (/INPUT|TEXTAREA|SELECT/.test(tag)) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      return undo();
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if ((e.key === "Delete" || e.key === "Backspace") && S.sel) {
      e.preventDefault();
      snapshot();
      frame().strokes = frame().strokes.filter((x) => x.id !== S.sel);
      S.sel = null;
      return changed();
    }
    if (e.key === "Escape" && (S.sel || S.selX || S.switching)) {
      S.sel = null;
      S.selX = null;
      S.switching = null;
      drawBoard();
      return renderInfo();
    }
    const t = TOOLS.find((x) => x.key === e.key.toLowerCase());
    if (t) return setTool(t.id);
    if (e.key === "ArrowRight") goStep(S.step + 1);
    if (e.key === "ArrowLeft") goStep(S.step - 1);
    if (e.key === "Escape" && S.sheetOpen) toggleSheet(false);
  }
  document.addEventListener("keydown", onKey);

  /* ---------- view ---------- */
  function render(host) {
    root = host;
    if (!S.board) load();
    const pendingSc = S.pendingScenario && SCENARIOS.find((x) => x.id === S.pendingScenario);
    S.pendingScenario = null;
    if (pendingSc) {
      S.pendingOpen = null;
      buildScenario(pendingSc);
    }
    if (S.pendingOpen) {
      const id = S.pendingOpen;
      S.pendingOpen = null;
      if (BH.store.get(id)) {
        snapshot();
        startCall(id);
      }
    }
    if (S.pendingEdit) {
      const id = S.pendingEdit;
      S.pendingEdit = null;
      if (BH.store.get(id)) beginEdit(id);
    }
    host.innerHTML = `
      <section class="view-board${S.sheetOpen ? " sheet-open" : ""}">
        <aside class="lib-drawer" id="lib-drawer" aria-label="Library"></aside>
        <div class="board-main">
          <div class="board-toolbar"></div>
          <div class="token-tray"></div>
          <div class="call-bar" id="call-bar"></div>
          <div class="board-stage">
            <svg id="board-svg" class="court board-svg" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Basketball court whiteboard">
              <g class="court-host"></g>
              <g class="diagram-layer"></g>
              <g class="handle-layer"></g>
              <g class="draft-layer"></g>
            </svg>
          </div>
          <div class="step-bar"></div>
        </div>
        <aside class="board-info" id="board-info"></aside>
        <div class="sheet-scrim" data-act="scrim"></div>
      </section>`;
    svg = BH.$("#board-svg", host);
    svg.addEventListener("pointerdown", onDown);
    svg.addEventListener("pointermove", onMove);
    svg.addEventListener("pointerup", onUp);
    svg.addEventListener("pointercancel", onUp);
    BH.$('[data-act="scrim"]', host).addEventListener("click", () => toggleSheet(false));
    renderTray();
    renderLibrary();
    changedAll();
  }

  BH.on("program", () => {
    if (root && root.isConnected && BH.$(".view-board", root)) {
      renderLibrary();
      renderCallBar();
      renderInfo();
    }
  });
  BH.on("role", () => {
    if (root && root.isConnected && BH.$(".view-board", root)) renderInfo();
  });

  BH.board = {
    render,
    leave() {
      stopPlay();
      S.sheetOpen = false;
    },
    queueOpen(id) {
      S.pendingOpen = id;
    },
    /* Live mode starts from the step on screen: the offense, who has the ball, and the
       matchups at that step. With nobody on the floor, 4-Out. */
    liveStart() {
      if (!S.board) load();
      let f = viewBoard(S.board).frames[S.step] || S.board.frames[0];
      if (!(f.tokens || []).some((t) => t.t === "o")) {
        const fo = BH.store.get("4-out");
        if (fo && BH.hasDiagram(fo)) f = fo.diagram.frames[0];
      }
      const h = BH.engine.holder(f);
      const guard = {};
      (f.tokens || []).filter((t) => t.t === "x" && t.m && String(t.m) !== String(t.n)).forEach((x) => (guard[x.n] = String(x.m)));
      return { court: S.board.court || "half", tokens: (f.tokens || []).filter((t) => t.t === "o" || t.t === "ball").map((t) => ({ ...t })), holder: h ? h.id : null, guard };
    },
    /* Load a scenario on the whiteboard (Lock Left on) and start Live from its first step. */
    liveFromScenario(id) {
      const sc = SCENARIOS.find((x) => x.id === id);
      if (!sc) return null;
      endEdit();
      buildScenario(sc);
      S.step = 0;
      persist();
      return BH.board.liveStart();
    },
    /* Edit an item's diagram next time the whiteboard shows (from Install or the playbook). */
    queueEdit(id) {
      S.pendingEdit = id;
    },
    /* Open a scenario next time the whiteboard shows (from the playbook). */
    queueScenario(id) {
      S.pendingScenario = id;
    },
    /* What's drawn, step by step (the defense included): for tests. */
    viewFrames: () => viewBoard(S.board).frames,
    SCENARIOS,
  };
})();

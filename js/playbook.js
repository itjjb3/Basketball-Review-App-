/* Playbook: browse everything installed, open an item to study it. */
(function () {
  const BH = window.BH;
  const { esc, icons } = BH;

  const state = { kind: "all", q: "", open: null };
  let player = null;

  function matches(it, q) {
    if (!q) return true;
    const hay = [it.name, it.call, it.summary, ...(it.keys || []), ...(it.reads || [])].join(" ").toLowerCase();
    return q
      .toLowerCase()
      .split(/\s+/)
      .every((w) => hay.includes(w));
  }

  function card(it) {
    const k = BH.kind(it.kind);
    const dg = BH.viewDiagram(it);
    const thumb = dg ? `<div class="card-thumb">${BH.diagram.thumbSVG(dg, { label: it.name + " diagram" })}</div>` : "";
    return `
      <a class="item-card${thumb ? " has-thumb" : ""}" href="#item-${esc(it.id)}" data-id="${esc(it.id)}">
        ${thumb}
        <div class="card-body">
          <div class="card-meta"><span class="kind-chip k-${esc(it.kind)}">${esc(k.one)}</span>${it.example ? '<span class="ex-chip">Example</span>' : ""}</div>
          <h3>${esc(it.name)}</h3>
          ${it.call ? `<p class="call"><span>Call</span> ${esc(it.call)}</p>` : ""}
          <p class="summary">${esc(it.summary)}</p>
        </div>
      </a>`;
  }

  function render(root) {
    const items = BH.store.items();
    const counts = { all: items.length };
    BH.KINDS.forEach((k) => (counts[k.id] = items.filter((i) => i.kind === k.id).length));
    const list = items.filter((i) => (state.kind === "all" || i.kind === state.kind) && matches(i, state.q));
    const groups = state.kind === "all" && !state.q ? BH.KINDS.map((k) => ({ k, items: list.filter((i) => i.kind === k.id) })).filter((g) => g.items.length) : [{ k: null, items: list }];
    const hasExamples = items.some((i) => i.example);

    root.innerHTML = `
      <section class="view-playbook">
        <header class="view-head">
          <div>
            <p class="eyebrow">${esc(BH.store.program.team.name)}${BH.store.program.team.season ? " · " + esc(BH.store.program.team.season) : ""}</p>
            <h1>Playbook</h1>
            <p class="lede">Everything we run, in our words. Open anything to see the diagram, the call and what to look for.</p>
          </div>
          <label class="search">
            ${icons.search}
            <input id="pb-search" type="search" placeholder="Search plays, calls, terms" value="${esc(state.q)}" autocomplete="off" />
          </label>
        </header>
        ${
          hasExamples
            ? `<div class="notice">${icons.info}<p><strong>Example content.</strong> The items marked “Example” are placeholders to show how the app works. ${
                BH.store.isCoach ? "Replace them with your program in <a href=\"#install\">Install</a>." : "Your coach will replace them with our program."
              }</p></div>`
            : ""
        }
        <nav class="kind-filter" aria-label="Filter by category">
          <button class="chip${state.kind === "all" ? " on" : ""}" data-kind="all">All <span>${counts.all}</span></button>
          ${BH.KINDS.map((k) => `<button class="chip${state.kind === k.id ? " on" : ""}" data-kind="${k.id}" ${counts[k.id] ? "" : "disabled"}>${esc(k.label)} <span>${counts[k.id]}</span></button>`).join("")}
        </nav>
        <div class="pb-groups">
          ${
            list.length
              ? groups
                  .map(
                    (g) => `
            <div class="pb-group">
              ${g.k ? `<h2 class="group-title">${esc(g.k.label)} <small>${esc(g.k.blurb)}</small></h2>` : ""}
              <div class="card-grid">${g.items.map(card).join("")}</div>
            </div>`
                  )
                  .join("")
              : items.length
                ? `<div class="empty"><h3>Nothing matches “${esc(state.q)}”</h3><p>Try a different word, or clear the search.</p></div>`
                : `<div class="empty"><h3>No program installed yet</h3><p>${BH.store.isCoach ? 'Head to <a href="#install">Install</a> to add your first set, term or defense.' : "Your coach hasn't added anything yet. Check back soon."}</p></div>`
          }
        </div>
      </section>`;

    const input = BH.$("#pb-search", root);
    input.addEventListener("input", () => {
      state.q = input.value.trim();
      const pos = input.selectionStart;
      render(root);
      const again = BH.$("#pb-search", root);
      again.focus();
      try {
        again.setSelectionRange(pos, pos);
      } catch (e) {}
    });
    BH.$$(".kind-filter .chip", root).forEach((b) =>
      b.addEventListener("click", () => {
        state.kind = b.dataset.kind;
        render(root);
      })
    );
  }

  /* ---- defense: tap a job (Gap, Deny...) to light up the X doing it ---- */
  const jobsMarkup = (sel) => BH.defense.jobsMarkup(sel);
  const jobText = (job) => BH.defense.jobText(job);
  function wireJobs(root) {
    BH.$$("[data-job]", root).forEach((b) =>
      b.addEventListener("click", () => {
        const job = player && player.hl === b.dataset.job ? null : b.dataset.job;
        if (player) player.highlight(job);
        BH.$$("[data-job]", root).forEach((x) => {
          x.classList.toggle("on", x.dataset.job === job);
          x.setAttribute("aria-pressed", String(x.dataset.job === job));
        });
        const d = BH.$(".job-def", root);
        if (d) d.innerHTML = jobText(job);
      })
    );
  }

  /* ---- item detail ---- */
  function renderItem(root, id) {
    if (player) player.destroy();
    player = null;
    const it = BH.store.get(id);
    if (!it) {
      root.innerHTML = `<section class="view-item"><div class="empty"><h3>That item isn't in the playbook anymore</h3><p><a href="#playbook">Back to the playbook</a></p></div></section>`;
      return;
    }
    const k = BH.kind(it.kind);
    const dg = BH.viewDiagram(it);
    const auto = BH.isAuto(it);
    const related = BH.store.items().filter((o) => o.id !== it.id && o.kind === it.kind);
    // Lock Left and its words: the X's can be lit up by job.
    const DF = BH.defense;
    const job = DF ? DF.termRole(it) : null;
    const isDefense = it.rule === "lock-left";
    const showJobs = !!(dg && DF && (isDefense || job) && dg.frames.some((f) => (f.tokens || []).some((t) => t.t === "x")));
    const defWords = isDefense && DF ? DF.terms() : [];
    // Situations on the whiteboard: every scenario on the Lock Left page, the ones that show this word elsewhere.
    const allSc = (BH.board && BH.board.SCENARIOS) || [];
    const scs = isDefense ? allSc : allSc.filter((sc) => (sc.terms || []).includes(it.id));
    const groups = [...new Set(scs.map((sc) => sc.group))];
    const sitMarkup = scs.length
      ? `<h2>See it on the whiteboard</h2>${groups
          .map(
            (g) =>
              `${groups.length > 1 || isDefense ? `<p class="sit-group">${esc(g)}</p>` : ""}<div class="related">${scs
                .filter((sc) => sc.group === g)
                .map((sc) => `<a class="chip" href="#board" data-sc-open="${esc(sc.id)}" title="${esc(sc.about)}">${esc(sc.name)}</a>`)
                .join("")}</div>`
          )
          .join("")}`
      : "";
    // What's in this play: our terms the reader finds in each step of a drawn play.
    const readSteps = BH.reader && BH.hasDiagram(it) && !["defense", "formation", "term"].includes(it.kind) ? BH.reader.read(it.diagram) : [];
    const readMarkup = readSteps.some((st) => st.length)
      ? `<h2>What's in this play</h2><ol class="play-read">${readSteps
          .map((st, i) => (st.length ? `<li><span class="step-n">Step ${i + 1}</span><span class="related">${BH.reader.chips(st)}</span></li>` : ""))
          .join("")}</ol>`
      : "";
    root.innerHTML = `
      <section class="view-item">
        <a class="back" href="#playbook">${icons.prev} Playbook</a>
        <div class="item-layout${dg ? "" : " no-diagram"}">
          ${
            dg
              ? `<div class="item-diagram"><div id="item-player"></div>${
                  auto && !BH.hasDiagram(it) && it.kind !== "term" ? `<p class="auto-note">${icons.info} A small example. On the whiteboard, ${esc(it.name)} runs from wherever the ball is: add it after any play to keep the possession going.</p>` : ""
                }${showJobs ? jobsMarkup(job) : ""}</div>`
              : ""
          }
          <article class="item-text">
            <div class="card-meta"><span class="kind-chip k-${esc(it.kind)}">${esc(k.one)}</span>${it.example ? '<span class="ex-chip">Example</span>' : ""}</div>
            <h1>${esc(it.name)}</h1>
            ${it.call ? `<p class="call big"><span>Call</span> ${esc(it.call)}</p>` : ""}
            ${it.summary ? `<p class="item-summary">${esc(it.summary)}</p>` : ""}
            ${auto && !dg ? `<p class="auto-note">${icons.info} On the whiteboard, add ${esc(it.name)} after your actions${it.rule === "continuity" ? " or a play you drew" : ""} and it runs them again from the other side.</p>` : ""}
            ${it.keys.length ? `<h2>Keys</h2><ul class="keys">${it.keys.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
            ${it.reads.length ? `<h2>Reads</h2><ul class="reads">${it.reads.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
            ${readMarkup}
            <div class="item-actions">
              <a class="btn primary" href="#board" data-open-board="${esc(it.id)}">${icons.board} Open on whiteboard</a>
              <a class="btn" href="#study" data-study-kind="${esc(it.kind)}">${icons.cards} Study ${esc(k.label.toLowerCase())}</a>
              ${BH.store.isCoach ? `<a class="btn ghost" href="#install" data-edit="${esc(it.id)}">${icons.edit} Edit</a>` : ""}
              ${BH.store.isCoach && it.rule !== "lock-left" && (dg || BH.isAuto(it)) ? `<a class="btn ghost" href="#board" data-edit-diagram="${esc(it.id)}">${icons.board} Edit diagram</a>` : ""}
            </div>
            ${sitMarkup}
            ${
              defWords.length
                ? `<h2>${esc(it.name)} words</h2><div class="related">${defWords.map((r) => `<a class="chip" href="#item-${esc(r.id)}">${esc(r.name)}</a>`).join("")}</div>`
                : ""
            }
            ${
              related.length
                ? `<h2>More ${esc(k.label.toLowerCase())}</h2><div class="related">${related
                    .slice(0, 8)
                    .map((r) => `<a class="chip" href="#item-${esc(r.id)}">${esc(r.name)}</a>`)
                    .join("")}</div>`
                : ""
            }
          </article>
        </div>
      </section>`;
    if (dg) player = new BH.diagram.Player(BH.$("#item-player", root), dg, { label: it.name + " diagram", hl: job });
    if (showJobs) wireJobs(root);
    const ob = BH.$("[data-open-board]", root);
    ob.addEventListener("click", () => BH.board && BH.board.queueOpen(it.id));
    BH.$$("[data-sc-open]", root).forEach((a) => a.addEventListener("click", () => BH.board && BH.board.queueScenario(a.dataset.scOpen)));
    const sk = BH.$("[data-study-kind]", root);
    sk.addEventListener("click", () => BH.study && BH.study.preset(it.kind));
    const edd = BH.$("[data-edit-diagram]", root);
    if (edd) edd.addEventListener("click", () => BH.board && BH.board.queueEdit(it.id));
    const ed = BH.$("[data-edit]", root);
    if (ed) ed.addEventListener("click", () => BH.install && BH.install.queueEdit(it.id));
  }

  BH.playbook = {
    render,
    renderItem,
    leave() {
      if (player) player.destroy();
      player = null;
    },
  };
})();

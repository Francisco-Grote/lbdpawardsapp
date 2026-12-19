// ---------------------------------------------------------------------------
// ENTREGA DE PREMIOS para proyectar (index.html?pantalla=premios). Solo presentadores.
// Portada → por cada premio: "El Rata es para…" → foto gigante y nombre → resumen final.
// Espacio / → avanza, ← vuelve (también sirve un pasador de diapositivas).
// ---------------------------------------------------------------------------
export function createAwards({ h, sb, S, toast, catsForYear, catIcon, catKey, member, mName, joinNames, initials, petardo, walker, confetti, votingOpen }) {
  const KEY = "lbdp-entrega";
  let step = -1, shown = false;      // -1 = portada; cats.length = resumen final
  let results = null, root = null, lastKey = "", busy = false, wake = null;
  try { step = Number(sessionStorage.getItem(KEY) ?? -1); } catch { /* sin storage */ }

  const year = () => S.resYear;
  const cats = () => catsForYear(year());
  const title = (c) => { const k = catKey(c.name); return (k === "evda" ? "" : ["decepcion", "revelacion", "copa"].includes(k) ? "La " : "El ") + c.name; };

  function outcome(c) {
    if (!c.votable) return { ids: S.winners.filter((w) => w.year === year() && w.category_id === c.id).map((w) => w.member_id) };
    const rows = (results?.counts || []).filter((x) => x.category_id === c.id);
    const max = Math.max(0, ...rows.map((x) => x.votes));
    return { ids: max ? rows.filter((x) => x.votes === max).map((x) => x.member_id).sort((p, q) => mName(p).localeCompare(mName(q), "es")) : [], max, total: rows.reduce((t, x) => t + x.votes, 0) };
  }
  async function refresh() {
    const { data, error } = await sb.rpc("get_results", { p_year: year() });
    if (error) { console.error(error); toast("No pude traer los votos. Revisá la conexión", true); return false; }
    results = data;
    return true;
  }
  async function next() {
    if (busy || step >= cats().length) return;
    const c = cats()[step];
    if (c && !shown) {
      busy = true;
      const ok = !c.votable || await refresh(); // siempre con el último conteo
      busy = false;
      if (!ok && !results) return;
      shown = true; paint();
      if (outcome(c).ids.length) confetti();
      return;
    }
    go(step + 1);
  }
  function go(n) {
    if (busy) return;
    step = Math.max(-1, Math.min(cats().length, n)); shown = false;
    try { sessionStorage.setItem(KEY, step); } catch { /* sin storage */ }
    paint();
  }
  const back = () => shown ? (shown = false, paint()) : go(step - 1);

  const face = (id) => { const m = member(id);
    return h("div", { class: "aw-face" }, m?.avatar_url ? h("img", { src: m.avatar_url, alt: "" }) : h("span", null, initials(m?.name))); };

  function body() {
    const list = cats();
    if (step < 0) return h("div", { class: "aw-cover" }, walker(), h("h1", null, "LBDP Awards"), h("p", null, year()),
      votingOpen(year()) ? h("p", { class: "aw-warn" }, "Ojo: la votación sigue abierta. Cerrala antes de empezar.") : null);
    if (step >= list.length) return h("div", { class: "aw-end" }, h("h1", null, `Ganadores ${year()}`),
      h("div", { class: "aw-all" }, list.map((c) => { const { ids } = outcome(c);
        return h("div", null, h("span", { class: "aw-ico" }, catIcon(c.name, 30)), h("div", null, h("small", null, c.name), h("b", null, ids.length ? joinNames(ids.map(mName)) : "Sin definir"))); })));
    const c = list[step], o = shown ? outcome(c) : { ids: [] };
    const names = joinNames(o.ids.map(mName));
    return h("div", { class: `aw-stage n${Math.min(o.ids.length, 4)}` + (shown ? " on" : "") },
      h("div", { class: "aw-faces" }, o.ids.length ? o.ids.map(face) : h("div", { class: "aw-face aw-q" }, shown ? catIcon(c.name, 200) : h("span", null, "?"))),
      h("div", { class: "aw-text" },
        h("div", { class: "aw-cat" }, h("span", { class: "aw-ico" }, catIcon(c.name, 44)), c.description ? h("span", null, c.description) : null),
        h("h2", null, title(c)), h("p", null, "es para…"),
        !shown ? null : o.ids.length
          ? [h("h1", { class: names.length > 22 ? "xs" : names.length > 10 ? "sm" : "" }, names),
             c.votable ? h("p", { class: "aw-votes" }, (o.ids.length > 1 ? "Empate con " : "Con ") + `${o.max} de ${o.total} votos`) : null]
          : h("p", { class: "aw-votes" }, c.votable ? "Nadie votó este premio" : "Elegí al ganador desde el celu: Resultados → Premios a mano")));
  }
  function paint() {
    if (!root) return;
    const list = cats(), c = list[step];
    const key = JSON.stringify([step, shown, list.map((x) => x.id), step < 0 ? votingOpen(year()) : 0,
      c && shown ? [outcome(c), outcome(c).ids.map((id) => member(id)?.avatar_url)] : step >= list.length ? list.map(outcome) : 0]);
    if (key === lastKey) return;
    lastKey = key;
    root.replaceChildren(h("div", { class: "aw-main" }, body()),
      h("footer", { class: "qtv-foot" },
        h("div", { class: "qtv-brand" }, petardo(), "LBDP AWARDS"),
        h("div", { class: "qtv-join" }, c ? `Premio ${step + 1} de ${list.length}` : ""),
        h("div", { class: "qtv-ctl" },
          document.fullscreenEnabled ? h("button", { class: "btn ghost", onclick: () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen() }, "Pantalla completa") : null,
          step >= 0 ? h("button", { class: "btn ghost", onclick: back }, "Atrás") : null,
          step < list.length ? h("button", { class: "btn", onclick: next }, step < 0 ? "Empezar" : !shown ? "Revelar" : step === list.length - 1 ? "Ver todos" : "Siguiente premio") : null)));
  }
  async function awake() {
    if (wake || !navigator.wakeLock) return;
    try { wake = await navigator.wakeLock.request("screen"); wake.addEventListener("release", () => { wake = null; }); } catch { /* el sistema puede negarlo */ }
  }
  function screen() {
    if (!root) {
      root = h("div", { class: "qtv aw" });
      S.members.forEach((m) => { if (m.avatar_url) new Image().src = m.avatar_url; }); // precarga de fotos
      refresh().then(paint); awake();
      document.addEventListener("visibilitychange", () => { if (!document.hidden) awake(); });
      document.addEventListener("keydown", (e) => {
        if ([" ", "ArrowRight", "PageDown"].includes(e.key)) { e.preventDefault(); if (!e.repeat) next(); }
        else if (["ArrowLeft", "PageUp"].includes(e.key)) { e.preventDefault(); if (!e.repeat) back(); }
      });
    }
    paint();
    return root;
  }
  return { screen, open: () => window.open(location.pathname + "?pantalla=premios", "_blank") };
}

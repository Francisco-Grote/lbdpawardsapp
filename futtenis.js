// ---------------------------------------------------------------------------
// FÚTBOL TENIS: torneo por parejas del LBDP Day (LBDP Day → Fútbol tenis)
// Grupos → el comodín elige compañero entre los eliminados → repechaje → semis → final.
// La llave se arma sola; cargan los mismos anotadores que en el beer pong.
// ---------------------------------------------------------------------------
export function createFutTenis({ h, sb, S, toast, fail, confirmModal, icon, avatar, mName, joinNames, confetti, render, edition, byName, canScore, editTeams, cols, year }) {
  let matches = [], cfg = {}, sec = "vivo", viewId = null;
  const inflight = new Set();
  const isAdmin = () => !!S.me?.is_admin;
  const open = () => !!edition(year)?.ft_open;
  const visible = () => matches.length > 0 && (open() || isAdmin());
  const isGroup = (m) => m.stage.startsWith("Grupo");
  const name = (ids, label) => ids.length ? ids.map(mName).join(" / ") : (label || "A definir");
  const ready = (r) => r.a.length > 0 && r.b.length > 0;
  const points = (n) => `${n} ${n === 1 ? "punto" : "puntos"}`;

  async function load() {
    const [m, c] = await Promise.all([
      sb.from("ft_matches").select("*").eq("year", year).order("sort_order"),
      sb.from("ft_config").select("*").eq("year", year).maybeSingle(),
    ]);
    if (m.error || c.error) { console.error(m.error || c.error); return; }
    matches = m.data; cfg = c.data || {};
  }
  async function save(q, msg) {
    const { error } = await q;
    if (error) { fail(error, "No se pudo guardar"); return false; }
    await load(); render();
    if (msg) toast(msg);
    return true;
  }
  const updateMatch = (m, patch) => save(sb.from("ft_matches").update(patch).eq("id", m.id));

  // ---------- Tablas y cruces ----------
  function bracket() {
    const gms = matches.filter(isGroup), groups = new Map();
    for (const m of gms) {
      if (!groups.has(m.stage)) groups.set(m.stage, new Map());
      const g = groups.get(m.stage);
      for (const [label, ids] of [[m.label_a, m.team_a], [m.label_b, m.team_b]])
        if (!g.has(label)) g.set(label, { label, ids, pj: 0, pg: 0, pf: 0, pc: 0 });
      if (!m.winner) continue;
      const A = g.get(m.label_a), B = g.get(m.label_b);
      A.pj++; B.pj++; A.pf += m.score_a; A.pc += m.score_b; B.pf += m.score_b; B.pc += m.score_a;
      (m.winner === "a" ? A : B).pg++;
    }
    const cmp = (p, q) => q.pg - p.pg || (q.pf - q.pc) - (p.pf - p.pc) || q.pf - p.pf || p.label.localeCompare(q.label);
    const tables = [...groups.keys()].sort().map((n) => ({ name: n, rows: [...groups.get(n).values()].sort(cmp) }));
    const done = gms.length > 0 && gms.every((m) => m.winner);
    const nth = (i) => tables.map((t) => t.rows[i]).filter(Boolean).sort(cmp);
    const resolved = new Map();
    const from = (label) => {
      const g = /^Gan\. (.+)$/.exec(label || "");
      if (g) { const m = matches.find((x) => x.stage === g[1]); return m?.winner ? resolved.get(m.id)?.[m.winner] ?? [] : []; }
      if (!done) return [];
      if (label.startsWith("Comodín")) return cfg.comodin_id && cfg.partner_id ? [cfg.comodin_id, cfg.partner_id] : [];
      return ({ "Mejor 1°": nth(0)[0], "Otro 1°": nth(0)[1], "Mejor 2°": nth(1)[0], "Peor 2°": nth(1)[1] })[label]?.ids ?? [];
    };
    for (const m of matches) resolved.set(m.id, {
      a: m.team_a.length || isGroup(m) ? m.team_a : from(m.label_a),
      b: m.team_b.length || isGroup(m) ? m.team_b : from(m.label_b) });
    return { tables, done, resolved, out: done ? nth(2).flatMap((t) => t.ids) : [] };
  }
  const nextMatch = (B) => matches.find((m) => !m.winner && ready(B.resolved.get(m.id)));
  function liveTitle() {
    const B = bracket(), m = nextMatch(B);
    if (!open() || !m) return null;
    const r = B.resolved.get(m.id);
    return name(r.a) + " vs " + name(r.b);
  }

  // Las dos fotos juntas, apenas superpuestas
  const duo = (ids, size, label) => h("span", { class: "duo", style: `--s:${size}px`, role: "img", "aria-label": name(ids, label) },
    ids.length ? ids.map((id) => avatar(id, size)) : [0, 1].map(() => h("span", { class: "av", style: `width:${size}px;height:${size}px;font-size:${Math.round(size * .4)}px` }, "?")));

  // ---------- Pantallas ----------
  function view() {
    const B = bracket(), can = canScore(year);
    return [
      open() ? null : h("div", { class: "banner pub" }, "Solo lo ves vos. Habilitalo para todos en Admin → Ediciones."),
      can ? h("p", { class: "muted small", style: "margin:-4px 0 10px" }, "Sos anotador: podés cargar puntos y marcar ganadores.") : null,
      h("div", { class: "chips" }, [["vivo", "En vivo"], ["partidos", "Partidos"], ["grupos", "Parejas y grupos"]].map(([k, l]) =>
        h("button", { class: "chip" + (sec === k ? " on" : ""), onclick: () => { sec = k; render(); } }, l))),
      { vivo: vVivo, partidos: vPartidos, grupos: vGrupos }[sec](B, can),
    ];
  }

  function champions(B) {
    const f = matches.at(-1);
    if (!f?.winner) return null;
    const ids = B.resolved.get(f.id)[f.winner];
    return h("div", { class: "card hero" }, duo(ids, 104), h("div", { class: "muted small", style: "margin-top:12px" }, "Campeones de fútbol tenis"),
      h("div", { class: "hero-name" }, joinNames(ids.map(mName))));
  }

  function vVivo(B, can) {
    const pending = B.done && cfg.comodin_id && !cfg.partner_id;
    const m = matches.find((x) => x.id === viewId) || (pending ? matches.find((x) => x.stage === "Repechaje") : null) || nextMatch(B) || matches.at(-1);
    const r = B.resolved.get(m.id), i = matches.indexOf(m), ok = ready(r);
    const go = (d) => { viewId = matches[i + d].id; render(); };
    const team = (k, ids, label, n, other) => h("div", { class: "lv-team" + (m.winner === k ? " won" : "") + (!m.winner && n > other ? " lead" : "") },
      duo(ids, 66, label),
      h("div", { class: "lv-name" }, (m.winner === k ? "Ganó · " : "") + name(ids, label)),
      h("div", { class: "lv-score" }, String(n)),
      h("div", { class: "lv-unit" }, n === 1 ? "punto" : "puntos"),
      can && ok && !m.winner ? h("div", { class: "lv-players" },
        h("button", { class: "lv-plus", "aria-label": "Sumar punto a " + name(ids), onclick: () => point(m, k, 1) }, "+1 PUNTO"),
        h("button", { class: "btn ghost small", disabled: !n, "aria-label": "Restar punto a " + name(ids), onclick: () => point(m, k, -1) }, "−1")) : null);
    return [
      m.stage === "Final" ? champions(B) : null,
      h("div", { class: "lv-head" },
        h("button", { class: "icon-btn", "aria-label": "Partido anterior", disabled: i <= 0, onclick: () => go(-1) }, icon("back")),
        h("div", { class: "mid" },
          !m.winner && m.score_a + m.score_b > 0 ? h("span", { class: "pill red", style: "margin-bottom:8px" }, "EN VIVO") : null,
          h("b", null, m.stage), h("div", { class: "muted small", style: "margin-top:4px" }, `Partido ${i + 1} de ${matches.length}` + (m.starts_at ? " · " + m.starts_at : ""))),
        h("button", { class: "icon-btn", "aria-label": "Partido siguiente", disabled: i >= matches.length - 1, onclick: () => go(1) }, icon("chev"))),
      pending ? partnerCard(B, can) : !ok ? h("div", { class: "banner closed" }, "Este cruce se arma solo cuando terminan los partidos anteriores.") : null,
      h("div", { class: "lv-board" }, team("a", r.a, m.label_a, m.score_a, m.score_b), team("b", r.b, m.label_b, m.score_b, m.score_a)),
      h("p", { class: "muted small", style: "text-align:center" }, "A 11 puntos o 8 minutos."),
      can && ok && !m.winner ? h("div", { class: "finish" }, h("p", null, "Cuando termina"),
        h("div", { class: "actions" }, [["a", r.a, m.score_a > m.score_b], ["b", r.b, m.score_b > m.score_a]].map(([k, ids, win]) =>
          h("button", { class: "btn" + (win ? "" : " ghost"), onclick: () => finish(m, k, ids) }, "Ganó " + name(ids))))) : null,
      m.winner ? h("div", { class: "stack", style: "margin-top:12px" },
        can ? h("button", { class: "btn ghost block", onclick: () => reopen(m) }, "Reabrir partido") : null,
        nextMatch(B) || pending ? h("button", { class: "btn block", onclick: () => { viewId = null; render(); } }, "Ir al próximo partido") : null) : null,
    ];
  }
  async function point(m, side, d) {
    const key = m.id + side;
    if (inflight.has(key)) return;
    inflight.add(key);
    m["score_" + side] = Math.max(0, m["score_" + side] + d);
    navigator.vibrate?.(15);
    render();
    const { error } = await sb.rpc("ft_point", { p_match: m.id, p_side: side, p_delta: d });
    inflight.delete(key);
    if (error) { fail(error, "No se pudo guardar el punto"); await load(); render(); }
  }
  async function finish(m, side, ids) {
    const s = side === "a" ? [m.score_a, m.score_b] : [m.score_b, m.score_a];
    const odd = s[0] <= s[1] ? ` Ojo: el marcador está ${s[0]} a ${s[1]}.` : "";
    if (!(await confirmModal(`¿Ganó ${name(ids)}?`, "Se cierra el partido y la llave avanza sola." + odd, "Sí, ganó"))) return;
    viewId = m.stage === "Final" ? m.id : null;
    if (await updateMatch(m, { winner: side })) { confetti(); toast(`¡Ganó ${name(ids)}!`); }
  }
  async function reopen(m) {
    if (await confirmModal("Reabrir partido", "Se borra el ganador para poder corregir. Los puntos se mantienen. Si ya se jugaron cruces posteriores, revisalos.", "Reabrir")) { viewId = m.id; updateMatch(m, { winner: null }); }
  }

  function partnerCard(B, can) {
    if (!cfg.comodin_id) return null;
    const com = mName(cfg.comodin_id), rep = matches.find((m) => m.stage === "Repechaje");
    const started = rep && (rep.winner || rep.score_a + rep.score_b > 0);
    if (cfg.partner_id && B.done) return h("div", { class: "card" }, h("div", { class: "row" },
      h("div", { class: "ft-pair" }, duo([cfg.comodin_id, cfg.partner_id], 38), h("div", null, h("b", null, `${com} eligió a ${mName(cfg.partner_id)}`), h("div", { class: "muted small" }, "Juegan el repechaje"))),
      can && !started ? h("button", { class: "btn ghost small", onclick: () => setPartner(null) }, "Cambiar") : null));
    if (!B.done) return h("div", { class: "card" }, h("div", { class: "row" },
      h("div", { class: "ft-pair" }, avatar(cfg.comodin_id, 44), h("div", null, h("b", null, "Comodín: " + com),
        h("div", { class: "muted small" }, "Cuando terminen los grupos elige compañero entre los 4 eliminados y juega el repechaje.")))));
    return h("div", { class: "card changed" }, h("div", { class: "cat" }, h("b", null, com + " elige compañero"), h("small", null, "eliminados en grupos")),
      can ? h("div", { class: "ft-choose" }, B.out.map((id) => h("button", { onclick: () => setPartner(id) }, avatar(id, 52), h("span", null, mName(id)))))
        : h("p", { class: "muted small", style: "margin:0" }, "Esperando que elija: " + joinNames(B.out.map(mName))));
  }
  const setPartner = (id) => { viewId = null; return save(sb.from("ft_config").update({ partner_id: id }).eq("year", year), id ? `${mName(cfg.comodin_id)} juega con ${mName(id)}` : ""); };

  function vPartidos(B, can) {
    const row = (m) => {
      const r = B.resolved.get(m.id), ok = ready(r);
      const [st, cls] = m.winner ? ["Terminado", "done"] : !ok ? ["A definir", "tbd"] : m.score_a + m.score_b > 0 ? ["En juego", "live"] : ["Próximo", ""];
      const side = (k, ids, label, n) => h("div", { class: "mr-team" + (m.winner === k ? " won" : "") }, ids.length ? duo(ids, 32) : null,
        h("span", { class: "n" }, name(ids, label)), h("b", null, ok ? String(n) : ""));
      return h("button", { class: "match-row", onclick: () => { viewId = m.id; sec = "vivo"; render(); window.scrollTo(0, 0); } },
        h("div", { class: "mr-head" }, h("span", null, (m.starts_at || "") + " · " + m.stage), h("span", { class: "pill " + cls }, st)),
        side("a", r.a, m.label_a, m.score_a), side("b", r.b, m.label_b, m.score_b),
        isAdmin() && !isGroup(m) ? h("span", { class: "mr-edit", onclick: (e) => { e.stopPropagation(); editTeams(m, r, updateMatch); } }, "Editar equipos a mano") : null);
    };
    return [h("h3", null, "Fase de grupos"), cols(matches.filter(isGroup).map(row)), h("h3", null, "Eliminación"), partnerCard(B, can), cols(matches.filter((m) => !isGroup(m)).map(row))];
  }

  function vGrupos(B, can) {
    return [
      cols(B.tables.map((t) => h("div", null, h("h3", null, t.name), h("div", { class: "card" },
        h("div", { class: "gt gt-head" }, h("span", null, "Pareja"), h("span", null, "PJ"), h("span", null, "PG"), h("span", null, "Dif.")),
        t.rows.map((r) => { const d = r.pf - r.pc; return h("div", { class: "gt ft-gt" },
          h("span", null, duo(r.ids, 32), h("span", { class: "ft-nm" }, h("b", null, name(r.ids)),
            isAdmin() ? h("button", { class: "ft-link", onclick: () => editPair(r) }, "Cambiar pareja") : null)),
          h("span", null, String(r.pj)), h("span", null, String(r.pg)), h("span", null, d > 0 ? "+" + d : String(d))); }))))),
      partnerCard(B, can),
      h("p", { class: "muted small" }, "PJ jugados · PG ganados · Dif. diferencia de puntos. Los dos primeros y el mejor segundo van directo a semis. El peor segundo juega el repechaje contra el comodín y su elegido."),
    ];
  }
  // Por si el sábado falta alguno: cambia la pareja en todos sus partidos de grupo
  function editPair(r) {
    let ids = [...r.ids];
    const close = () => bg.remove();
    const list = h("div", { class: "pick" }, S.members.filter((x) => x.active).sort(byName).map((x) => h("button", { class: ids.includes(x.id) ? "on" : "", onclick: (e) => {
      ids = ids.includes(x.id) ? ids.filter((v) => v !== x.id) : [...ids, x.id]; e.currentTarget.classList.toggle("on"); } }, x.name)));
    const ok = async () => {
      if (ids.length !== 2) return toast("Elegí 2 jugadores", true);
      const taken = matches.filter(isGroup).flatMap((m) => [m.label_a === r.label ? [] : m.team_a, m.label_b === r.label ? [] : m.team_b]).flat();
      const dup = ids.find((id) => taken.includes(id) || id === cfg.comodin_id);
      if (dup) return toast(mName(dup) + (dup === cfg.comodin_id ? " es el comodín" : " ya está en otra pareja"), true);
      close();
      const res = await Promise.all(["a", "b"].map((k) => sb.from("ft_matches").update({ ["team_" + k]: ids }).eq("year", year).eq("label_" + k, r.label)));
      save(Promise.resolve({ error: res.find((x) => x.error)?.error }), "Pareja cambiada");
    };
    const bg = h("div", { class: "modal-bg", onclick: (e) => e.target === bg && close() }, h("div", { class: "modal" }, h("h4", null, "Pareja " + r.label),
      h("p", null, "Elegí a los 2. Cambia en todos sus partidos de grupo."), list,
      h("div", { class: "actions", style: "margin-top:16px" }, h("button", { class: "btn ghost", onclick: close }, "Cancelar"), h("button", { class: "btn", onclick: ok }, "Guardar"))));
    document.body.append(bg);
  }
  return { load, view, visible, open, liveTitle };
}

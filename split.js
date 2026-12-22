// ---------------------------------------------------------------------------
// GASTOS: cuentas compartidas tipo Splitwise, por viaje o grupo (pestaña Gastos).
// Cada grupo lo ven solo sus integrantes. Las cuentas están en split-math.js y la base las valida (supabase/split.sql).
// ---------------------------------------------------------------------------
import { CURRENCIES, parseMoney, fmtMoney, toInput, allocate, balances, transfers } from "./split-math.js?v=202612221200";

const MODES = [["equal", "Iguales"], ["exact", "Montos"], ["percent", "%"], ["shares", "Partes"]];

export function createSplit({ h, sb, S, toast, fail, confirmModal, icon, avatar, mName, byName, pageHead, dropdown, render, loader }) {
  let groups = [], expenses = [], loaded = false, failed = false, gid = null, sec = "gastos", showArchived = false;
  const me = () => S.me.member_id;
  const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Argentina/Buenos_Aires" });
  const you = (id, cap = false) => id === me() ? (cap ? "Vos" : "vos") : mName(id);
  // "Vos le debés a Juani" · "Juani te debe" · "Juani le debe a Fede"
  const phrase = (from, to, mineV, otherV) => from === me() ? `Vos le ${mineV} a ${mName(to)}` : to === me() ? `${mName(from)} te ${otherV}` : `${mName(from)} le ${otherV} a ${mName(to)}`;
  const dayOf = (d) => new Date(d + "T12:00:00").toLocaleDateString("es-AR", { day: "numeric", month: "short" });
  const monthOf = (d) => { const s = new Date(d + "T12:00:00").toLocaleDateString("es-AR", { month: "long", year: "numeric" }); return s[0].toUpperCase() + s.slice(1); };
  const expensesOf = (id) => expenses.filter((e) => e.group_id === id);
  const errMsg = (e) => /^P0001$|^42501$/.test(e?.code || "") ? e.message : "No se pudo guardar. Probá de nuevo.";

  async function load() {
    // De a 1000 filas (límite de la API), para que nunca falte un gasto en la cuenta
    const all = async (q) => { const rows = []; for (let i = 0; ; i += 1000) { const { data, error } = await q().range(i, i + 999); if (error) throw error; rows.push(...data); if (data.length < 1000) return rows; } };
    try {
      const [g, m, e] = await Promise.all([
        all(() => sb.from("split_groups").select("*").order("id")),
        all(() => sb.from("split_group_members").select("*").order("group_id").order("member_id")),
        all(() => sb.from("split_expenses").select("*, shares:split_shares(member_id, cents, weight)").is("deleted_at", null).order("spent_on", { ascending: false }).order("id", { ascending: false })),
      ]);
      groups = g.map((x) => ({ ...x, members: m.filter((r) => r.group_id === x.id).map((r) => r.member_id) }));
      expenses = e; failed = false;
    } catch (err) { console.error(err); failed = true; }
    loaded = true;
  }

  // Mi saldo en una lista de gastos: [[moneda, centavos], ...] sin los que están en cero
  const mine = (list) => Object.entries(balances(list)).map(([c, m]) => [c, m.get(me()) || 0]).filter(([, v]) => v);
  const balText = (v, c) => (v > 0 ? "Te deben " : "Debés ") + fmtMoney(v, c);
  const balEl = (list, none) => { const b = mine(list); return b.length ? b.map(([c, v]) => h("span", { class: v > 0 ? "sp-pos" : "sp-neg" }, balText(v, c))) : h("span", { class: "muted" }, none); };

  // ---------- Pantallas ----------
  function view() {
    if (!loaded) return loader("Cargando gastos…");
    if (failed) return [pageHead("Gastos"), h("div", { class: "empty" }, "No se pudieron cargar los gastos. ", h("button", { class: "btn ghost small", onclick: async () => { await load(); render(); } }, "Reintentar"))];
    const g = groups.find((x) => x.id === gid);
    return g ? viewGroup(g) : viewList();
  }

  function viewList() {
    const active = groups.filter((g) => !g.archived), old = groups.filter((g) => g.archived);
    const row = (g) => h("button", { class: "match-row sp-group", onclick: () => { gid = g.id; sec = "gastos"; render(); window.scrollTo(0, 0); } },
      h("span", { class: "sp-gi" }, icon("wallet", 22)),
      h("span", { class: "sp-gt" }, h("b", null, g.name), h("small", null, `${g.members.length} personas`), h("span", { class: "sp-bal" }, balEl(expensesOf(g.id), expensesOf(g.id).length ? "Estás al día" : "Sin gastos"))),
      icon("chev", 18));
    return [
      pageHead("Gastos", "Dividí los gastos de los viajes y las juntadas."),
      groups.length ? h("div", { class: "card sp-total" }, h("small", { class: "muted" }, "En total"), h("div", { class: "sp-bal big" }, balEl(expenses, "Estás al día con todos"))) : null,
      h("button", { class: "btn block", style: "margin-bottom:16px", onclick: () => groupForm() }, "Nuevo grupo o viaje"),
      active.length ? active.map(row) : h("div", { class: "empty" }, "Creá un grupo para el viaje, el asado o lo que sea, y cargá los gastos ahí."),
      old.length ? h("button", { class: "btn ghost block", onclick: () => { showArchived = !showArchived; render(); } }, `${showArchived ? "Ocultar" : "Ver"} archivados (${old.length})`) : null,
      showArchived ? h("div", { style: "margin-top:10px" }, old.map(row)) : null,
    ];
  }

  function viewGroup(g) {
    const list = expensesOf(g.id);
    return [
      h("div", { class: "row sp-head" },
        h("button", { class: "icon-btn", "aria-label": "Volver a los grupos", onclick: () => { gid = null; render(); window.scrollTo(0, 0); } }, icon("back")),
        h("h2", { class: "title" }, g.name),
        h("button", { class: "icon-btn", "aria-label": "Editar grupo", onclick: () => groupForm(g) }, icon("pencil", 18))),
      h("div", { class: "card sp-total" }, h("small", { class: "muted" }, g.archived ? "Archivado" : "Tu saldo"), h("div", { class: "sp-bal big" }, balEl(list, "Estás al día"))),
      h("div", { class: "sp-acts" },
        h("button", { class: "btn", onclick: () => expenseForm(g) }, "Agregar gasto"),
        h("button", { class: "btn ghost", onclick: () => payForm(g) }, "Registrar pago")),
      h("div", { class: "seg" }, [["gastos", "Gastos"], ["saldos", "Saldos"], ["totales", "Totales"]].map(([k, l]) =>
        h("button", { class: sec === k ? "on" : "", onclick: () => { sec = k; render(); } }, l))),
      { gastos: vExpenses, saldos: vBalances, totales: vTotals }[sec](g, list),
    ];
  }

  function vExpenses(g, list) {
    if (!list.length) return h("div", { class: "empty" }, "Todavía no hay gastos.");
    const months = [];
    for (const e of list) { const m = monthOf(e.spent_on); if (months.at(-1)?.m !== m) months.push({ m, list: [] }); months.at(-1).list.push(e); }
    return months.map(({ m, list }) => [h("h3", null, m), h("div", { class: "list" }, list.map((e) => {
      const share = e.shares.find((s) => s.member_id === me())?.cents || 0, net = (e.paid_by === me() ? e.cents : 0) - share;
      const pay = e.kind === "payment";
      return h("button", { class: "list-row sp-exp", onclick: () => pay ? payForm(g, e) : expenseForm(g, e) },
        h("span", { class: "sp-day" }, dayOf(e.spent_on)),
        h("span", { class: "lr-t" }, h("b", null, pay ? phrase(e.paid_by, e.shares[0]?.member_id, "pagaste", "pagó") : e.description),
          h("small", null, pay ? "Pago" : `${you(e.paid_by, true)} ${e.paid_by === me() ? "pagaste" : "pagó"} ${fmtMoney(e.cents, e.currency)}`)),
        h("span", { class: "sp-net " + (pay ? "" : net > 0 ? "sp-pos" : net < 0 ? "sp-neg" : "muted") },
          pay ? fmtMoney(e.cents, e.currency) : net ? [h("small", null, net > 0 ? "prestaste" : "te toca"), fmtMoney(net, e.currency)] : h("small", null, share ? "tu parte" : "no participás")));
    }))]);
  }

  function vBalances(g, list) {
    const byCur = Object.entries(balances(list));
    const all = byCur.flatMap(([c, net]) => transfers(net).map((t) => ({ ...t, c })));
    const text = `*${g.name}: cómo saldamos* 🧨\n\n` + all.map((t) => `${mName(t.from)} → ${mName(t.to)}: ${fmtMoney(t.cents, t.c)}`).join("\n");
    return [
      h("h3", null, "Para quedar a mano"),
      all.length ? h("div", { class: "list" }, all.map((t) => h("div", { class: "list-row sp-tr" }, avatar(t.from, 34),
        h("span", { class: "lr-t" }, h("b", null, phrase(t.from, t.to, "debés", "debe")), h("small", { class: "sp-amt" }, fmtMoney(t.cents, t.c))),
        h("button", { class: "btn small", onclick: () => payForm(g, null, t) }, "Saldar")))) : h("div", { class: "empty" }, "Están todos a mano."),
      all.length ? [h("p", { class: "muted small" }, h("b", null, "Simplificar gastos: siempre activado. "), "Junta las deudas para que haya pocas transferencias, así que te puede tocar pagarle a alguien que no te prestó directamente."),
        h("a", { class: "btn ghost block sp-wa", href: "https://wa.me/?text=" + encodeURIComponent(text), target: "_blank", rel: "noopener" }, "Mandar saldos por WhatsApp")] : null,
      byCur.map(([c, net]) => [h("h3", null, "Saldo de cada uno" + (byCur.length > 1 ? ` (${c})` : "")),
        h("div", { class: "card" }, g.members.map((id) => [id, net.get(id) || 0]).sort((a, b) => b[1] - a[1]).map(([id, v]) => h("div", { class: "row sp-r" },
          h("span", { class: "sp-who" }, avatar(id, 30), you(id, true)), h("span", { class: v > 0 ? "sp-pos" : v < 0 ? "sp-neg" : "muted" }, v ? (v > 0 ? "+" : "−") + fmtMoney(v, c) : "A mano"))))]),
    ];
  }

  function vTotals(g, list) {
    const real = list.filter((e) => e.kind === "expense");
    if (!real.length) return h("div", { class: "empty" }, "Todavía no hay gastos.");
    return [...new Set(real.map((e) => e.currency))].map((c) => {
      const es = real.filter((e) => e.currency === c), total = es.reduce((s, e) => s + e.cents, 0);
      const paid = (id) => es.reduce((s, e) => s + (e.paid_by === id ? e.cents : 0), 0);
      const used = (id) => es.reduce((s, e) => s + (e.shares.find((x) => x.member_id === id)?.cents || 0), 0);
      return [h("div", { class: "card hero" }, h("div", { class: "muted small" }, "Gastó el grupo"), h("div", { class: "hero-name" }, fmtMoney(total, c)), h("div", { class: "muted small" }, `Tu parte: ${fmtMoney(used(me()), c)}`)),
        h("div", { class: "card" }, h("div", { class: "sp-t3 muted small" }, h("span", null, "Quién"), h("span", null, "Pagó"), h("span", null, "Su parte")),
          g.members.slice().sort((a, b) => used(b) - used(a)).map((id) => h("div", { class: "sp-t3" }, h("b", null, you(id, true)), h("span", null, fmtMoney(paid(id), c)), h("span", null, fmtMoney(used(id), c)))))];
    });
  }

  // ---------- Formularios ----------
  // save() devuelve false si falta algo; mientras guarda no se puede tocar dos veces
  function sheet(title, kids, save, extra) {
    let busy = false;
    const close = () => { if (!busy) bg.remove(); };
    const run = async (fn, okMsg) => {
      if (busy) return;
      busy = true; bg.querySelectorAll("button").forEach((b) => (b.disabled = true));
      try {
        const r = await fn();
        if (r === false) return;
        busy = false; bg.remove();
        await load(); render(); toast(okMsg);
      } catch (e) { console.error(e); toast(errMsg(e), true); }
      finally { busy = false; bg.querySelectorAll("button").forEach((b) => (b.disabled = false)); }
    };
    const bg = h("div", { class: "modal-bg", onclick: (e) => e.target === bg && close() },
      h("div", { class: "modal sp-form" }, h("h4", null, title), kids,
        h("div", { class: "actions" }, h("button", { class: "btn ghost", onclick: close }, "Cancelar"), h("button", { class: "btn", onclick: () => run(save, "Guardado") }, "Guardar")),
        extra ? extra(run) : null));
    document.body.append(bg);
    return bg;
  }
  const rpc = async (name, args) => { const { data, error } = await sb.rpc(name, args); if (error) throw error; return data; };
  const field = (label, el) => h("label", { class: "sp-f" }, h("span", null, label), el);
  const select = (value, opts, onchange) => h("select", { class: "input", value: String(value), onchange }, opts.map(([v, l]) => h("option", { value: String(v) }, l)));
  const curSelect = (value, onchange) => select(value, Object.entries(CURRENCIES).map(([c, s]) => [c, c === s ? c : `${c} ${s}`]), onchange);
  const money = (value, ph = "0") => h("input", { class: "input", inputmode: "decimal", autocomplete: "off", placeholder: ph, value: value ?? "" });
  const people = (ids) => ids.slice().sort((a, b) => (b === me()) - (a === me()) || mName(a).localeCompare(mName(b), "es")).map((id) => [id, you(id, true)]);
  const del = (run, id, what) => h("button", { class: "btn ghost block sp-del", onclick: async () => {
    if (await confirmModal(`Borrar ${what}`, "Se saca de la cuenta y cambian los saldos de todos.", "Borrar", true)) run(() => rpc("split_delete_expense", { p_id: id }), "Borrado"); } }, icon("trash", 18), `Borrar ${what}`);

  function groupForm(g = null) {
    const name = h("input", { class: "input", maxlength: "60", placeholder: "Ej: Río 2027", value: g?.name ?? "" });
    const cur = curSelect(g?.currency ?? "ARS");
    const ids = new Set(g?.members ?? [me()]);
    const list = h("div", { class: "pick" }, S.members.filter((m) => m.active || ids.has(m.id)).sort(byName).map((m) => h("button", { type: "button", class: ids.has(m.id) ? "on" : "", "aria-pressed": String(ids.has(m.id)), onclick: (e) => {
      if (m.id === me() && !g) return toast("Vos tenés que estar", true);
      ids.has(m.id) ? ids.delete(m.id) : ids.add(m.id); e.currentTarget.classList.toggle("on", ids.has(m.id)); e.currentTarget.setAttribute("aria-pressed", String(ids.has(m.id))); } }, you(m.id, true))));
    const save = async (archived = g?.archived ?? false) => {
      if (!name.value.trim()) { toast("Ponele un nombre", true); return false; }
      if (ids.size < 2) { toast("Elegí al menos 2 personas", true); return false; }
      const id = await rpc("split_save_group", { p_id: g?.id ?? null, p_name: name.value, p_currency: cur.value, p_members: [...ids], p_archived: archived });
      gid = archived && !g?.archived ? null : ids.has(me()) ? id : null;
    };
    sheet(g ? "Editar grupo" : "Nuevo grupo o viaje", [field("Nombre", name), field("Moneda habitual", cur), h("div", { class: "sp-f" }, h("span", null, "Quiénes"), list)], () => save(),
      g ? (run) => h("button", { class: "btn ghost block", style: "margin-top:10px", onclick: () => run(() => save(!g.archived), g.archived ? "Grupo reactivado" : "Grupo archivado") }, g.archived ? "Volver a activar" : "Archivar grupo") : null);
  }

  function expenseForm(g, e = null) {
    let mode = e?.mode ?? "equal";
    const desc = h("input", { class: "input", maxlength: "80", placeholder: "Ej: Nafta", value: e?.description ?? "" });
    const amount = money(e ? toInput(e.cents) : ""); amount.addEventListener("input", () => summary());
    const cur = curSelect(e?.currency ?? g.currency, () => summary());
    const payer = select(e?.paid_by ?? me(), people(g.members));
    const date = h("input", { class: "input", type: "date", value: e?.spent_on ?? today() });
    const inGroup = people(g.members).map(([id]) => id);
    const on = new Set(e ? e.shares.map((s) => s.member_id) : g.members);
    const vals = { exact: {}, percent: {}, shares: {} };
    if (e && mode !== "equal") for (const s of e.shares) vals[mode][s.member_id] = mode === "exact" ? toInput(s.cents) : String(s.weight ?? "").replace(".", ",");
    const segEl = h("div", { class: "seg" }), listEl = h("div", { class: "sp-split" }), info = h("p", { class: "sp-info", role: "status" });
    const num = (t) => { const n = Number(String(t ?? "").trim().replace(",", ".") || 0); return Number.isFinite(n) && n >= 0 ? n : NaN; };

    function compute() {
      const total = parseMoney(amount.value), c = cur.value;
      if (!total) return { err: "Poné el monto" };
      if (mode === "equal") {
        const ids = inGroup.filter((id) => on.has(id));
        if (!ids.length) return { err: "Elegí entre quiénes se divide" };
        const a = allocate(total, ids.map(() => 1));
        return { total, shares: ids.map((m, i) => ({ m, c: a[i], w: null })), ok: `${fmtMoney(a.at(-1), c)} cada uno (${ids.length})` };
      }
      if (mode === "exact") {
        const s = inGroup.map((m) => ({ m, raw: vals.exact[m], c: parseMoney(vals.exact[m] || "0"), w: null }));
        if (s.some((x) => x.c == null)) return { err: "Hay un monto que no se entiende" };
        const left = total - s.reduce((a, x) => a + x.c, 0);
        if (left) return { err: left > 0 ? `Faltan ${fmtMoney(left, c)}` : `Te pasaste por ${fmtMoney(left, c)}` };
        return { total, shares: s.filter((x) => x.c).map(({ m, c }) => ({ m, c, w: null })), ok: "Suma justo" };
      }
      const ws = inGroup.map((m) => num(vals[mode][m]));
      if (ws.some(Number.isNaN)) return { err: "Hay un número que no se entiende" };
      const sum = ws.reduce((a, b) => a + b, 0);
      if (mode === "percent" && Math.abs(sum - 100) > 0.005) return { err: `Suma ${sum.toLocaleString("es-AR", { maximumFractionDigits: 2 })}%, tiene que dar 100%` };
      const a = allocate(total, ws);
      if (!a) return { err: "Poné cuántas partes le tocan a cada uno" };
      return { total, shares: inGroup.map((m, i) => ({ m, c: a[i], w: ws[i] })).filter((x) => x.w > 0), ok: mode === "percent" ? "Suma 100%" : `${sum.toLocaleString("es-AR")} partes` };
    }
    function summary() {
      const r = compute();
      info.textContent = r.err || r.ok; info.classList.toggle("bad", !!r.err);
      for (const el of listEl.querySelectorAll("[data-m]")) { const s = r.shares?.find((x) => x.m === Number(el.dataset.m)); el.textContent = s && mode !== "exact" ? fmtMoney(s.c, cur.value) : ""; }
    }
    function draw() {
      segEl.replaceChildren(...MODES.map(([k, l]) => h("button", { type: "button", class: mode === k ? "on" : "", onclick: () => { mode = k; draw(); } }, l)));
      listEl.replaceChildren(...inGroup.map((id) => h("label", { class: "sp-p" }, avatar(id, 32), h("span", { class: "sp-pn" }, you(id, true), h("small", { "data-m": id })),
        mode === "equal" ? h("input", { type: "checkbox", checked: on.has(id), onchange: (ev) => { ev.target.checked ? on.add(id) : on.delete(id); summary(); } })
          : h("input", { class: "input", inputmode: "decimal", autocomplete: "off", placeholder: "0", "aria-label": you(id, true), value: vals[mode][id] ?? "", oninput: (ev) => { vals[mode][id] = ev.target.value; summary(); } }))));
      summary();
    }
    draw();
    const bg = sheet(e ? "Editar gasto" : "Nuevo gasto", [field("Qué fue", desc),
      h("div", { class: "sp-2" }, field("Monto", amount), field("Moneda", cur)),
      h("div", { class: "sp-2 even" }, field("Pagó", payer), field("Fecha", date)),
      h("div", { class: "sp-f" }, h("span", null, "Cómo se divide"), segEl, listEl, info)],
    async () => {
      if (!desc.value.trim()) { toast("Poné qué fue el gasto", true); return false; }
      if (!date.value) { toast("Elegí la fecha", true); return false; }
      const r = compute();
      if (r.err) { toast(r.err, true); return false; }
      await rpc("split_save_expense", { p_id: e?.id ?? null, p_group: g.id, p_kind: "expense", p_description: desc.value, p_cents: r.total, p_currency: cur.value,
        p_paid_by: Number(payer.value), p_spent_on: date.value, p_mode: mode, p_shares: r.shares });
    }, e ? (run) => [h("p", { class: "muted small sp-by" }, `Lo cargó ${mName(e.created_by)}` + (e.updated_at !== e.created_at ? ` · último cambio: ${mName(e.updated_by)}` : "")), del(run, e.id, "gasto")] : null);
    if (!e) desc.focus();
    return bg;
  }

  function payForm(g, e = null, t = null) {
    // Sin datos: propone mi deuda más grande
    if (!e && !t) { const mineT = Object.entries(balances(expensesOf(g.id))).flatMap(([c, net]) => transfers(net).map((x) => ({ ...x, c }))).filter((x) => x.from === me() || x.to === me()); t = mineT.find((x) => x.from === me()) || mineT[0] || null; }
    const from = select(e?.paid_by ?? t?.from ?? me(), people(g.members));
    const to = select(e?.shares[0]?.member_id ?? t?.to ?? g.members.find((id) => id !== me()), people(g.members));
    const amount = money(e ? toInput(e.cents) : t ? toInput(t.cents) : ""), cur = curSelect(e?.currency ?? t?.c ?? g.currency);
    const date = h("input", { class: "input", type: "date", value: e?.spent_on ?? today() });
    sheet(e ? "Editar pago" : "Registrar pago", [h("p", null, "Anota que ya le pasó la plata. La app no mueve dinero."),
      h("div", { class: "sp-2 even" }, field("Pagó", from), field("A", to)), h("div", { class: "sp-2" }, field("Monto", amount), field("Moneda", cur)), field("Fecha", date)],
    async () => {
      const cents = parseMoney(amount.value);
      if (!cents) { toast("Poné el monto", true); return false; }
      if (from.value === to.value) { toast("Tienen que ser dos personas distintas", true); return false; }
      if (!date.value) { toast("Elegí la fecha", true); return false; }
      await rpc("split_save_expense", { p_id: e?.id ?? null, p_group: g.id, p_kind: "payment", p_description: "Pago", p_cents: cents, p_currency: cur.value,
        p_paid_by: Number(from.value), p_spent_on: date.value, p_mode: "exact", p_shares: [{ m: Number(to.value), c: cents, w: null }] });
    }, e ? (run) => del(run, e.id, "pago") : null);
  }

  const reset = () => { groups = []; expenses = []; loaded = false; gid = null; };
  return { load, view, reset };
}

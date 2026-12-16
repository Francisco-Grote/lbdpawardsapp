// ---------------------------------------------------------------------------
// LBDP QUIZ: preguntas en vivo por tiempo, con puntaje y tablero.
//  - view():   lo que ve cada uno en el celular (LBDP Day → Quiz)
//  - screen(): pantalla para proyectar (index.html?pantalla=quiz)
//  - admin():  desbloquear, cargar preguntas y reiniciar (Admin → Quiz)
// El estado sale siempre de quiz_state() en la base: si está oculto devuelve null
// y para el resto del grupo es como si no existiera.
// ---------------------------------------------------------------------------
export function createQuiz({ h, sb, S, toast, fail, confirmModal, icon, avatar, mName, petardo, walker, confetti, toggle, render, cols, year, isScreen }) {
  const APP_URL = "francisco-grote.github.io/lbdpawardsapp";
  const LETTERS = ["A", "B", "C", "D"];
  let Q = null;            // último estado del servidor
  let offset = 0, bestRtt = Infinity; // reloj del servidor - reloj local
  let root = null, rootKind = null, lastKey = "", timer = null, loopT = null, syncing = null, again = false;
  let pending = null;      // respuesta recién tocada { q, choice }
  let busy = false, wake = null, channel = null, partyFor = null, lostNet = false;
  let questions = [];
  let photo = { id: null, src: null }; // foto de la pregunta en juego (solo pantalla grande)

  const srvNow = () => Date.now() + offset;
  const isAdmin = () => !!S.me?.is_admin;
  const live = () => !!Q && Q.unlocked && Q.phase !== "final";
  const pre = () => Q?.phase === "question" && srvNow() < Q.q.starts;
  const left = () => Q?.q ? Math.max(0, Q.q.ends - srvNow()) : 0;
  const myChoice = () => Q?.mine ?? (pending && pending.q === Q?.q?.id ? pending.choice : null);
  const myRow = () => Q?.board.find((b) => b.id === S.me?.member_id);
  const pts = (n) => Number(n).toLocaleString("es-AR");
  const isLast = () => Q.pos >= Q.total;

  // ---------- Sincronización ----------
  async function sync() {
    if (syncing) { again = true; return syncing; }
    syncing = (async () => {
      const t0 = Date.now();
      const { data, error } = await sb.rpc("quiz_state", { p_year: year });
      const t1 = Date.now();
      if (error) { console.error(error); lostNet = true; return; }
      lostNet = false;
      if (data && t1 - t0 <= bestRtt * 1.5) { bestRtt = Math.min(bestRtt, t1 - t0); offset = data.now - (t0 + t1) / 2; }
      const sig = (s) => JSON.stringify([!!s, s?.unlocked, s?.phase === "final"]);
      const before = sig(Q);
      Q = data;
      if (pending && (Q?.mine != null || pending.q !== Q?.q?.id)) pending = null;
      if (before !== sig(Q) && S.me) { lastKey = ""; render(); }
      paint();
    })();
    try { await syncing; } catch (e) { console.error(e); lostNet = true; } finally { syncing = null; }
    if (again) { again = false; return sync(); }
  }
  function loop() {
    clearTimeout(loopT);
    const watching = root?.isConnected;
    loopT = setTimeout(async () => { if (S.me && !document.hidden) await sync(); loop(); }, isScreen ? 1000 : watching ? 1800 : 20000);
  }
  async function start() {
    if (channel) sb.removeChannel(channel);
    channel = sb.channel("lbdp-quiz").on("postgres_changes", { event: "*", schema: "public", table: "quiz_game" }, () => sync());
    channel.subscribe();
    await sync();
    loop();
    clearInterval(timer); timer = setInterval(paint, 100);
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden && S.me) { wake = null; sync(); loop(); } });
  async function keepAwake() {
    if (wake || !navigator.wakeLock) return;
    wake = true;
    try { wake = await navigator.wakeLock.request("screen"); } catch { /* el sistema puede negarlo */ }
  }

  // ---------- Acciones ----------
  async function call(fn, args, msg) {
    const { error } = await sb.rpc(fn, { p_year: year, ...args });
    if (error) { console.error(error); toast(error.message?.length < 60 ? error.message : msg, true); }
    await sync();
    return !error;
  }
  async function next() {
    if (busy || !Q || !isAdmin() || Q.phase === "final") return;
    busy = true;
    try { await call("quiz_host", { p_action: "next", p_phase: Q.phase, p_q: Q.q?.id ?? null }, "No se pudo avanzar"); }
    finally { busy = false; }
  }
  async function answer(i) {
    if (myChoice() != null || pre() || Q.phase !== "question") return;
    pending = { q: Q.q.id, choice: i };
    navigator.vibrate?.(30);
    paint();
    const ok = await call("quiz_answer", { p_question: Q.q.id, p_choice: i }, "No se pudo enviar, probá de nuevo");
    if (!ok) { pending = null; paint(); }
  }
  const join = () => call("quiz_join", {}, "No pude sumarte");
  async function setUnlocked(v) {
    const ok = v
      ? await confirmModal("Desbloquear el quiz", "Les aparece a todos en LBDP Day → Quiz. Arranca de cero: se borran los puntos del ensayo.", "Desbloquear")
      : await confirmModal("Ocultar el quiz", "Deja de verse para todos. Cuando lo desbloquees de nuevo, arranca de cero.", "Ocultar", true);
    if (ok && await call("quiz_host", { p_action: v ? "unlock" : "lock" }, "No se pudo cambiar")) toast(v ? "Quiz desbloqueado" : "Quiz oculto");
    render();
  }
  async function reset() {
    if (await confirmModal("Reiniciar el quiz", "Se borran jugadores y puntos. Las preguntas quedan.", "Reiniciar", true))
      if (await call("quiz_host", { p_action: "reset" }, "No se pudo reiniciar")) toast("Quiz reiniciado");
  }
  const openScreen = () => window.open(location.pathname + "?pantalla=quiz", "_blank");

  // ---------- Fotos ----------
  async function loadPhoto() {
    const id = rootKind === "screen" && Q?.q?.image ? Q.q.id : null;
    if (photo.id === id) return;
    const mine = photo = { id, src: null };
    if (id == null) return;
    const { data, error } = await sb.from("quiz_questions").select("image").eq("id", id).maybeSingle();
    if (photo !== mine) return;
    if (error || !data?.image) { console.error(error || "Pregunta sin foto"); setTimeout(() => { if (photo === mine) photo = { id: null, src: null }; }, 1500); return; }
    mine.src = data.image;
  }
  // El blur es proporcional al ancho de la foto: se ve igual en el editor y en el proyector
  function setBlur(img, level) {
    const w = Math.min(img.clientWidth, img.clientHeight * (img.naturalWidth / img.naturalHeight || 1)); // ancho visible con object-fit
    img.style.filter = level > 0 ? `blur(${(level / 100 * 0.11 * w).toFixed(1)}px)` : "none";
  }
  const blurNow = () => Q.phase !== "question" ? 0 : Q.q.fade ? Q.q.blur * Math.min(1, left() / (Q.q.seconds * 1000)) : Q.q.blur;
  async function shrink(file) {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const g = c.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.82);
  }

  // ---------- Pintado: solo se rehace cuando cambia algo que se ve ----------
  const viewKey = () => JSON.stringify([rootKind, Q && [Q.unlocked, Q.phase, Q.q?.id, Q.joined, Q.mine, Q.correct, Q.total,
    Q.phase === "question" ? [pre(), left() <= 0] : Q.board], pending, !!photo.src]);
  function paint() {
    if (!root?.isConnected) return;
    loadPhoto().catch((e) => { console.error(e); photo = { id: null, src: null }; });
    const k = viewKey();
    if (k !== lastKey) {
      lastKey = k;
      root.replaceChildren(...[rootKind === "screen" ? screenBody() : phoneBody()].flat(9).filter(Boolean));
      if (Q?.phase === "final" && Q.board.length && partyFor !== Q.phase) { partyFor = "final"; setTimeout(confetti, rootKind === "screen" ? 3600 : 4000); }
      if (Q?.phase !== "final") partyFor = null;
    }
    if (Q?.phase === "question") {
      const ms = left(), total = Q.q.seconds * 1000;
      const secs = pre() ? Math.ceil((Q.q.starts - srvNow()) / 1000) : Math.ceil(Math.min(ms, total) / 1000);
      root.querySelectorAll("[data-secs]").forEach((e) => { if (e.textContent !== String(secs)) e.textContent = secs; });
      root.querySelectorAll("[data-bar]").forEach((e) => { e.style.transform = `scaleX(${Math.min(1, ms / total)})`; });
      root.querySelectorAll("[data-answered]").forEach((e) => { e.textContent = `${Q.answered} / ${Q.board.length}`; });
      root.classList.toggle("qz-hurry", !pre() && ms < 5000);
    } else root.classList.remove("qz-hurry");
    root.querySelectorAll(".t-photo img:not(.walker)").forEach((e) => setBlur(e, blurNow()));
    root.classList.toggle("qz-offline", lostNet);
  }
  function mount(kind) {
    root = h("div", { class: kind === "screen" ? "qtv" : "qz" });
    rootKind = kind; lastKey = "";
    keepAwake();
    queueMicrotask(() => { paint(); loop(); }); // ya insertado en la página
    return root;
  }

  // ---------- Celular ----------
  const nextLabel = () => ({
    lobby: "Empezar", question: "Cortar el tiempo", reveal: isLast() ? "Ver podio" : "Ver tablero", board: "Siguiente pregunta",
  })[Q.phase];
  function hostCard() {
    if (!isAdmin()) return null;
    return h("div", { class: "card qz-host" },
      h("div", { class: "row" },
        h("b", null, Q.unlocked ? "Control del quiz" : "Ensayo (oculto para el resto)"),
        h("span", { class: "pill" }, Q.pos ? `${Q.pos} de ${Q.total}` : `${Q.total} preguntas`)),
      Q.phase === "final"
        ? h("button", { class: "btn ghost block", onclick: reset }, "Jugar de nuevo")
        : h("button", { class: "btn block", onclick: next, disabled: !Q.total }, nextLabel()),
      h("button", { class: "btn ghost small block", onclick: openScreen }, "Abrir pantalla para proyectar"));
  }
  const questionTop = () => h("div", { class: "qz-top" }, h("span", null, `Pregunta ${Q.pos} de ${Q.total}`), Q.q.points > 1000 ? h("span", { class: "pill live-pill" }, "VALE DOBLE") : null);
  const joinBtn = (label) => h("button", { class: "btn block", onclick: join }, label);

  function phoneBody() {
    if (!Q) return null;
    return [hostCard(), { lobby: pLobby, question: pQuestion, reveal: pReveal, board: pBoard, final: pFinal }[Q.phase]()];
  }
  function pLobby() {
    return h("div", { class: "card hero" },
      Q.joined ? walker() : null,
      h("div", { class: "hero-name" }, Q.joined ? "Estás adentro" : "LBDP Quiz"),
      h("p", { class: "muted" }, Q.joined ? "Mirá la pantalla grande: arranca en cualquier momento."
        : "Respondés desde acá. El primero que acierta se lleva 1.000 puntos, el segundo 950, el tercero 900 y así."),
      Q.joined ? null : joinBtn(isAdmin() ? "Jugar yo también" : "Entrar a jugar"),
      Q.board.length ? h("div", { class: "qz-players" }, Q.board.map((b) => h("div", null, avatar(b.id, 44), h("span", null, mName(b.id))))) : null);
  }
  function pQuestion() {
    const mine = myChoice(), soon = pre(), over = !soon && left() <= 0;
    if (soon) return h("div", { class: "card hero" }, questionTop(), h("div", { class: "qz-q" }, Q.q.text), h("div", { class: "qz-count", "data-secs": "" }, ""), h("p", { class: "muted" }, "Preparate"));
    return h("div", { class: "qz-play" },
      questionTop(),
      h("div", { class: "qz-bar" }, h("i", { "data-bar": "" })),
      h("div", { class: "qz-q" }, Q.q.text),
      Q.q.image ? h("p", { class: "qz-look" }, icon("image", 18), "La foto está en la pantalla grande") : null,
      !Q.joined && !isAdmin() ? h("p", { class: "muted small" }, "Al responder ya quedás sumado al juego.") : null,
      h("div", { class: "qz-opts" }, Q.q.options.map((o, i) =>
        h("button", { class: `qz-opt c${i}` + (mine === i ? " on" : mine != null || over ? " off" : ""), disabled: mine != null || over || (isAdmin() && !Q.joined), onclick: () => answer(i) },
          h("span", { class: "l" }, LETTERS[i]), h("span", null, o)))),
      h("p", { class: "qz-wait", "aria-live": "polite" }, mine != null ? [walker("mini"), "Respuesta enviada. Cuando termine el tiempo ves si acertaste."] : over ? "Se acabó el tiempo" : ""));
  }
  // El 1° que acierta se lleva todo y cada puesto resta un 5 % (50 puntos)
  const puesto = (p) => { const n = Math.round((Q.q.points - p) / (Q.q.points / 20)) + 1; return n === 1 ? "Fuiste el más rápido" : `Fuiste el ${n}° en acertar`; };
  function pReveal() {
    const me = myRow(), ok = Q.mine != null && Q.mine === Q.correct;
    const correct = h("p", { class: "muted" }, "Era ", h("b", { class: "qz-correct" }, `${LETTERS[Q.correct]}. ${Q.q.options[Q.correct]}`));
    if (!Q.joined) return h("div", { class: "card hero" }, questionTop(), correct, isAdmin() ? null : joinBtn("Sumarme para la próxima"));
    return h("div", { class: "card hero qz-res " + (ok ? "ok" : "bad") }, questionTop(),
      h("div", { class: "qz-mark" }, ok ? "¡Bien!" : Q.mine == null ? "No respondiste" : "Le erraste"),
      h("div", { class: "big-num" }, "+" + pts(me?.last ?? 0)),
      ok ? h("p", { class: "muted", style: "margin:0" }, puesto(me?.last ?? 0)) : correct,
      h("p", null, `Vas ${me.rank}° con ${pts(me.pts)} puntos`));
  }
  const rows = (list) => h("div", { class: "card" }, list.map((b) =>
    h("div", { class: "rank wav" + (b.rank === 1 && b.pts ? " top1" : "") + (b.id === S.me.member_id ? " qz-me" : "") },
      h("span", { class: "pos" }, b.rank), avatar(b.id, 36),
      h("div", null, h("div", { class: "name" }, mName(b.id)), h("div", { class: "det" }, `${b.ok} ${b.ok === 1 ? "acierto" : "aciertos"}`)),
      h("span", { class: "num" }, pts(b.pts)))));
  function pBoard() {
    const me = myRow(), top = Q.board.slice(0, 5);
    if (me && !top.includes(me)) top.push(me);
    return [h("h3", null, "Cómo vamos"), rows(top), Q.joined || isAdmin() ? null : joinBtn("Sumarme para la próxima")];
  }
  function pFinal() {
    const me = myRow();
    return h("div", { class: "qz-late" },
      me ? h("div", { class: "card hero" }, h("p", { class: "muted" }, "Terminaste"), h("div", { class: "hero-name" }, me.rank === 1 ? "¡Campeón!" : `${me.rank}° puesto`),
        h("p", null, `${pts(me.pts)} puntos · ${me.ok} ${me.ok === 1 ? "acierto" : "aciertos"}`)) : null,
      h("h3", null, "Tabla final"), Q.board.length ? rows(Q.board) : h("div", { class: "empty" }, "No jugó nadie."));
  }

  // ---------- Pantalla para proyectar ----------
  function tvFrame(cls, ...kids) {
    return [
      h("div", { class: "qtv-main " + cls }, kids),
      h("footer", { class: "qtv-foot" },
        h("div", { class: "qtv-brand" }, petardo(), "LBDP QUIZ", Q.unlocked ? null : h("span", { class: "pill" }, "Ensayo: oculto para el resto")),
        h("div", { class: "qtv-join" }, ["lobby", "final"].includes(Q.phase) || !Q.unlocked ? "" : `Respondé en ${APP_URL}`),
        h("div", { class: "qtv-ctl" },
          document.fullscreenEnabled ? h("button", { class: "btn ghost", onclick: fullscreen }, "Pantalla completa") : null,
          !isAdmin() ? null : Q.phase === "final"
            ? h("button", { class: "btn ghost", onclick: reset }, "Jugar de nuevo")
            : h("button", { class: "btn", onclick: next, disabled: !Q.total }, nextLabel()))),
    ];
  }
  const fullscreen = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
  function screenBody() {
    if (!Q) return h("div", { class: "qtv-main" }, h("p", { class: "muted" }, "No hay nada para mostrar."));
    return { lobby: tLobby, question: tQuestion, reveal: tQuestion, board: tBoard, final: tFinal }[Q.phase]();
  }
  function tLobby() {
    return tvFrame("t-lobby",
      h("div", { class: "t-in" },
        h("h1", null, "LBDP Quiz"),
        h("div", { class: "t-qr" }, h("img", { src: "quiz-qr.svg", alt: "QR para abrir la app" }),
          h("div", null, h("p", null, "Escaneá o entrá a"), h("b", null, APP_URL.split("/")[0], h("br"), "/" + APP_URL.split("/")[1]), h("p", null, "LBDP Day → Quiz → Entrar a jugar")))),
      h("div", { class: "t-who" },
        h("h2", null, Q.board.length ? `${Q.board.length} adentro` : "Esperando jugadores"),
        Q.board.length ? null : walker("t-walk"),
        h("div", { class: "t-players" }, Q.board.map((b) => h("div", null, avatar(b.id, 84), h("span", null, mName(b.id)))))));
  }
  const tSize = (t, big, mid, small) => t.length < 60 ? big : t.length < 120 ? mid : small;
  function tQuestion() {
    const meta = h("div", { class: "t-meta" }, h("span", null, `Pregunta ${Q.pos} de ${Q.total}`), Q.q.points > 1000 ? h("span", { class: "t-x2" }, "Vale doble") : null);
    const text = h("h1", { class: tSize(Q.q.text, "xl", "lg", "md") }, Q.q.text);
    if (pre()) return tvFrame("t-pre", meta, text, h("div", { class: "t-count", "data-secs": "" }));
    const shown = Q.phase === "reveal";
    const opts = h("div", { class: "t-opts" }, Q.q.options.map((o, i) =>
      h("div", { class: `t-opt c${i}` + (shown ? (i === Q.correct ? " right" : " wrong") : "") },
        h("span", { class: "l" }, LETTERS[i]), h("span", { class: "o" }, o),
        shown ? h("span", { class: "n" }, i === Q.correct ? icon("check", 44) : null, Q.dist[i]) : null)));
    return tvFrame("t-q" + (Q.q.image ? " t-img" : ""), meta,
      h("div", { class: "t-head" },
        h("div", { class: "t-side" }, shown ? null : [h("b", { "data-secs": "" }), h("span", null, "segundos")]),
        text,
        h("div", { class: "t-side" }, shown ? null : [h("b", { "data-answered": "" }), h("span", null, "respondieron")])),
      shown ? null : h("div", { class: "qz-bar" }, h("i", { "data-bar": "" })),
      Q.q.image ? h("div", { class: "t-media" },
        h("div", { class: "t-photo" }, photo.src ? h("img", { src: photo.src, alt: "", style: "filter:blur(90px)", onload: (e) => setBlur(e.target, blurNow()) }) : walker("t-walk")), opts) : opts);
  }
  function tBoard() {
    const top = Q.board.slice(0, 8), max = Math.max(1, top[0]?.pts ?? 1);
    return tvFrame("t-board", h("h1", null, "Tablero"),
      h("div", { class: "t-rows" }, top.map((b) => h("div", { class: "t-row" },
        h("span", { class: "pos" }, b.rank), avatar(b.id, 64), h("span", { class: "nm" }, mName(b.id)),
        h("div", { class: "t-track" }, h("i", { style: `width:${b.pts / max * 100}%` })),
        h("span", { class: "plus" }, b.last ? "+" + pts(b.last) : ""), h("span", { class: "num" }, pts(b.pts))))),
      Q.board.length ? null : h("p", { class: "muted" }, "Todavía no jugó nadie."));
  }
  function tFinal() {
    const b = Q.board, spot = (i) => b[i] ? h("div", { class: "t-spot s" + i }, avatar(b[i].id, 150), h("b", null, mName(b[i].id)), h("span", null, `${pts(b[i].pts)} puntos`), h("div", { class: "t-step" }, b[i].rank + "°")) : null;
    return tvFrame("t-final", h("h1", null, "Podio"),
      h("div", { class: "t-pod" }, h("div", { class: "t-steps" }, spot(1), spot(0), spot(2)),
        b.length > 3 ? h("div", { class: "t-rest" }, b.slice(3).map((x) => h("div", null, h("span", { class: "pos" }, x.rank), avatar(x.id, 40), h("span", { class: "nm" }, mName(x.id)), h("span", null, pts(x.pts))))) : null));
  }
  if (isScreen) document.addEventListener("keydown", (e) => {
    if ((e.key === " " || e.key === "ArrowRight" || e.key === "PageDown") && !document.querySelector(".modal-bg")) { e.preventDefault(); if (!e.repeat) next(); }
  });

  // ---------- Admin ----------
  async function loadAdmin() {
    const { data, error } = await sb.from("quiz_questions").select("id, year, sort_order, question, options, correct, seconds, points, blur, fade, has_image").eq("year", year).order("sort_order").order("id");
    if (error) return fail(error, "No pude cargar las preguntas");
    questions = data;
  }
  async function save(q, msg) {
    const { error } = await q;
    if (error) { fail(error, error.code === "23503" ? "Es la pregunta en juego: reiniciá el quiz para borrarla" : "No se pudo guardar"); return false; }
    await Promise.all([loadAdmin(), sync()]);
    if (msg) toast(msg);
    render();
    return true;
  }
  async function move(i, d) {
    const a = questions[i], b = questions[i + d];
    const set = (q, n) => sb.from("quiz_questions").update({ sort_order: n }).eq("id", q.id);
    const order = [...questions]; order[i] = b; order[i + d] = a;
    const res = await Promise.all(a.sort_order !== b.sort_order ? [set(a, b.sort_order), set(b, a.sort_order)] : order.map((q, n) => set(q, (n + 1) * 10)));
    const bad = res.find((r) => r.error);
    if (bad) fail(bad.error, "No se pudo reordenar");
    await loadAdmin(); render();
  }
  function editor(q) {
    const text = h("textarea", { class: "input", rows: 3, value: q?.question ?? "", placeholder: "¿Quién…?", "aria-label": "Pregunta" });
    const opts = LETTERS.map((l, i) => h("input", { class: "input", value: q?.options[i] ?? "", placeholder: i < 2 ? `Opción ${l}` : `Opción ${l} (opcional)`, "aria-label": `Opción ${l}` }));
    const radios = LETTERS.map((l, i) => h("input", { type: "radio", name: "qz-ok", checked: (q?.correct ?? 0) === i, "aria-label": `${l} es la correcta` }));
    const secs = h("select", { class: "input", value: q?.seconds ?? 20 }, [...new Set([10, 15, 20, 30, 45, 60, q?.seconds ?? 20])].sort((a, b) => a - b).map((s) => h("option", { value: s }, s + " segundos")));
    const points = h("select", { class: "input", value: q?.points ?? 1000 }, [...new Set([1000, 2000, q?.points ?? 1000])].map((p) => h("option", { value: p }, p === 1000 ? "Normal (1.000)" : p === 2000 ? "Doble (2.000)" : pts(p))));
    // Foto: undefined = todavía cargando la que ya tenía (no se toca al guardar)
    let image = q?.has_image ? undefined : null, shrinking = false;
    const prev = h("img", { alt: "Vista previa", onload: () => preview() });
    const level = h("input", { type: "range", min: 10, max: 100, step: 5, value: q?.blur || 60, "aria-label": "Cuánto blur", oninput: () => preview() });
    const mode = h("select", { class: "input", value: q?.has_image ? (!q.blur ? "none" : q.fade ? "fade" : "fixed") : "fade", "aria-label": "Efecto", onchange: () => preview() },
      h("option", { value: "fade" }, "Borrosa y se va aclarando"), h("option", { value: "fixed" }, "Borrosa todo el tiempo"), h("option", { value: "none" }, "Nítida"));
    const file = h("input", { type: "file", accept: "image/*", hidden: true, onchange: async (e) => {
      const f = e.target.files[0]; e.target.value = "";
      if (!f) return;
      shrinking = true;
      try { image = await shrink(f); prev.src = image; } catch (err) { console.error(err); toast("No pude leer esa imagen. Probá con una JPG o PNG", true); }
      shrinking = false; preview();
    } });
    const pickBtn = h("button", { class: "btn ghost block", type: "button", onclick: () => file.click() });
    const levelRow = h("label", { class: "fld" }, "Cuánto blur", level);
    const photoBox = h("div", { class: "stack" }, h("div", { class: "qz-prev" }, prev), mode, levelRow,
      h("button", { class: "btn danger small", type: "button", onclick: () => { image = null; prev.removeAttribute("src"); preview(); } }, "Sacar la foto"));
    const blurOf = () => mode.value === "none" ? 0 : +level.value;
    function preview() {
      photoBox.hidden = image === null;
      levelRow.hidden = mode.value === "none";
      pickBtn.replaceChildren(icon("image", 18), image === null ? "Agregar foto" : "Cambiar foto");
      setBlur(prev, blurOf());
    }
    if (q?.has_image) sb.from("quiz_questions").select("image").eq("id", q.id).maybeSingle().then(({ data, error }) => {
      if (error) return toast("No pude cargar la foto", true);
      if (image === undefined) { image = data?.image ?? null; if (image) prev.src = image; preview(); }
    });
    const close = () => bg.remove();
    const ok = async (e) => {
      const filled = opts.map((o, i) => ({ t: o.value.trim(), ok: radios[i].checked })).filter((o) => o.t);
      const correct = filled.findIndex((o) => o.ok);
      if (shrinking) return toast("Esperá, se está cargando la foto", true);
      if (!text.value.trim()) return toast("Falta la pregunta", true);
      if (filled.length < 2) return toast("Poné al menos 2 opciones", true);
      if (correct < 0) return toast("Marcá cuál es la correcta", true);
      const row = { year, question: text.value.trim(), options: filled.map((o) => o.t), correct, seconds: +secs.value, points: +points.value, blur: image === null ? 0 : blurOf(), fade: mode.value === "fade" };
      if (image !== undefined) row.image = image;
      const btn = e.currentTarget; btn.disabled = true;
      const done = await save(q ? sb.from("quiz_questions").update(row).eq("id", q.id)
        : sb.from("quiz_questions").insert({ ...row, sort_order: Math.max(0, ...questions.map((x) => x.sort_order)) + 10 }), "Pregunta guardada");
      if (done) close(); else btn.disabled = false;
    };
    const bg = h("div", { class: "modal-bg" }, h("div", { class: "modal stack" },
      h("h4", null, q ? "Editar pregunta" : "Pregunta nueva"), text, file, pickBtn, photoBox,
      h("div", { class: "muted small" }, "Marcá el círculo de la correcta."),
      opts.map((o, i) => h("div", { class: "qz-edit" }, radios[i], o)),
      h("div", { class: "qz-two" }, h("label", { class: "fld" }, "Tiempo", secs), h("label", { class: "fld" }, "Puntaje", points)),
      h("div", { class: "actions" }, h("button", { class: "btn ghost", onclick: close }, "Cancelar"), h("button", { class: "btn", onclick: ok }, "Guardar"))));
    document.body.append(bg);
    preview();
  }
  function admin() {
    const small = (ic, label, fn, off) => h("button", { class: "icon-btn", "aria-label": label, title: label, onclick: fn, disabled: off }, icon(ic, 17));
    return [
      h("div", { class: "card stack" },
        h("div", { class: "row" },
          h("div", null, h("b", null, Q?.unlocked ? "Visible para todos" : "Oculto"), h("div", { class: "muted small" }, Q?.unlocked ? "Lo ven en LBDP Day → Quiz." : "Solo lo ves vos. Podés ensayarlo igual.")),
          toggle(!!Q?.unlocked, setUnlocked)),
        h("button", { class: "btn block", onclick: openScreen }, "Abrir pantalla para proyectar"),
        h("button", { class: "btn ghost block", onclick: reset }, "Reiniciar puntos")),
      h("h3", null, `Preguntas (${questions.length})`),
      h("button", { class: "btn block", style: "margin-bottom:12px", onclick: () => editor(null) }, "Agregar pregunta"),
      questions.length ? null : h("div", { class: "empty" }, "Todavía no hay preguntas. Cargá todas las que quieras."),
      cols(questions.map((q, i) => h("div", { class: "card" },
        h("div", { class: "qz-aq" }, h("b", null, `${i + 1}. ${q.question}`),
          h("div", { class: "small" }, q.options.map((o, n) => h("div", { class: n === q.correct ? "qz-correct" : "muted" }, `${LETTERS[n]}. ${o}${n === q.correct ? " ✓" : ""}`)))),
        h("div", { class: "row", style: "margin-top:10px" },
          h("span", { class: "muted small" }, `${q.has_image ? "Con foto · " : ""}${q.seconds} s · ${pts(q.points)} puntos`),
          h("div", { class: "qz-acts" },
            small("up", "Subir", () => move(i, -1), i === 0), small("down", "Bajar", () => move(i, 1), i === questions.length - 1),
            small("pencil", "Editar", () => editor(q)),
            small("trash", "Borrar", async () => { if (await confirmModal("Borrar pregunta", q.question, "Borrar", true)) save(sb.from("quiz_questions").delete().eq("id", q.id), "Pregunta borrada"); })))))),
    ];
  }

  // Aviso arriba de las otras pestañas cuando el quiz está abierto
  const banner = (go) => live() ? h("button", { class: "qz-banner", onclick: go }, h("span", { class: "pill red" }, "EN VIVO"), h("b", null, "LBDP Quiz"), h("span", null, "Entrar →")) : null;

  return { start, loadAdmin, admin, banner, view: () => mount("phone"), screen: () => mount("screen"), visible: () => !!Q, unlocked: () => !!Q?.unlocked };
}
